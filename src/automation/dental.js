const {
  parseDateText,
  parseTimeText,
  parseAppointmentDateTime,
  slotsForDate,
  formatDateLabel,
  normalizeSlot,
  formatTimeDisplay
} = require('../utils/datetime');
const {
  normalizeText,
  parsePhoneText,
  cleanPhone,
  detectMedicalEmergency
} = require('../utils/text');
const db = require('../db/client');
const repo = require('../db/repositories');

const YES_WORDS = new Set([
  'yes', 'y', 'yeah', 'yep', 'haan', 'han', 'ha', 'ji', 'ji haan',
  'sahi', 'correct', 'right', 'theek', 'thik', 'theek hai', 'thik hai',
  'hya', 'hy', 'ekdom', 'confirm', 'confirmed', 'ok', 'okay', 'हाँ', 'हां', 'जी', 'ठीक है'
]);

const NO_WORDS = new Set([
  'no', 'n', 'nope', 'nahi', 'nahin', 'na', 'wrong', 'galat',
  'bhul', 'vul', 'not correct', 'cancel', 'नहीं', 'ना', 'गलत'
]);

const DENTAL_PROMPTS = {
  english: {
    askName: 'Please share the patient full name.',
    invalidName: 'Please enter a valid patient full name using letters only.',
    askPhone: 'Please share the WhatsApp or mobile number (with country code, e.g. 919876543210).',
    invalidPhone: 'Please enter a valid 10 to 15 digit mobile number (e.g. 919876543210).',
    askConcern: 'Please describe your dental problem or required service (e.g. tooth pain, cleaning, braces, checkup).',
    invalidConcern: 'Please describe your dental problem or service clearly (e.g. tooth pain, cavity, scaling).',
    askDate: 'What is your preferred appointment date? (e.g. Tomorrow, Monday, or 25/12/2026)',
    invalidDate: 'Please enter a valid future date, such as Tomorrow, Monday, or 25/12/2026.',
    askTime: 'What is your preferred appointment time?',
    clarifyPeriod: 'Please specify Morning or Evening for that time (e.g. 10:00 AM or 5:00 PM).',
    invalidSlot: 'Please choose an available slot number or valid time from the list:',
    noSlots: 'Sorry, no slots are available on that date. Please enter another date.',
    askPatientType: 'Are you a New patient or an Existing patient? (Reply NEW or EXISTING)',
    invalidPatientType: 'Please reply NEW or EXISTING.',
    confirmPrompt: 'Please review your appointment request details:\n\n{{summary}}\n\nReply YES to submit this request to our clinic staff, or NO to cancel.',
    pendingSaved: 'Thank you {{name}}. Your appointment request (Ref: {{ref}}) is submitted with status PENDING.\n\nOur clinic staff will verify doctor availability and send you a confirmation shortly. Please note this is NOT confirmed until staff approves.',
    cancelledDraft: 'Your appointment request draft was cancelled. Reply APPOINTMENT anytime to start again.',
    emergency: 'URGENT MEDICAL SAFETY ALERT: Your symptoms may need immediate medical attention. Please visit the nearest emergency hospital or call emergency services right away. Do NOT wait for a routine booking. Our clinic staff has been notified immediately.',
    noDiagnosisNote: 'Note: We cannot diagnose medical conditions or prescribe medicines on chat. Our dentist will examine you in person.'
  },
  hinglish: {
    askName: 'Kripya patient ka poora naam batayein.',
    invalidName: 'Kripya sahi naam likhein (sirf letters use karein).',
    askPhone: 'Kripya WhatsApp ya mobile number batayein (jaise 919876543210).',
    invalidPhone: 'Kripya valid mobile number bhejein (jaise 919876543210).',
    askConcern: 'Kripya apni dental problem ya service batayein (jaise daant dard, cleaning, checkup).',
    invalidConcern: 'Kripya apni dental problem thodi detail mein batayein (jaise daant mein dard, sujan, cleaning).',
    askDate: 'Aap kis date par appointment chahte hain? (jaise Kal, Parso, Monday, ya 25/12/2026)',
    invalidDate: 'Kripya valid aur aane wali date batayein, jaise Kal, Monday ya 25/12/2026.',
    askTime: 'Aapko kaunsa time slot theek rahega?',
    clarifyPeriod: 'Kripya Morning (subah) ya Evening (shaam) clear karein, jaise 10:00 AM ya 5:00 PM.',
    invalidSlot: 'Kripya neeche diye gaye available slots mein se number ya exact time chunein:',
    noSlots: 'Maaf kijiye, is date par koi slot available nahi hai. Kripya koi aur date batayein.',
    askPatientType: 'Kya aap New patient hain ya Existing patient? (NEW ya EXISTING likhein)',
    invalidPatientType: 'Kripya NEW ya EXISTING reply karein.',
    confirmPrompt: 'Kripya apni appointment details check karein:\n\n{{summary}}\n\nRequest submit karne ke liye YES likhein, ya cancel karne ke liye NO likhein.',
    pendingSaved: 'Dhanyavaad {{name}}. Aapki appointment request (Ref: {{ref}}) PENDING status mein save ho gayi hai.\n\nHamara clinic staff availability check karke aapko confirmation bhejega. Staff approval ke bina appointment confirm nahi maani jayegi.',
    cancelledDraft: 'Appointment request cancel kar di gayi hai. Dobara book karne ke liye APPOINTMENT likhein.',
    emergency: 'URGENT MEDICAL ALERT: Aapke symptoms ko turant medical care ki zaroorat ho sakti hai. Kripya nazdeeki emergency hospital jayein ya emergency number par call karein. Hamare clinic staff ko turant alert kar diya gaya hai.',
    noDiagnosisNote: 'Note: Chat par hum bimari diagnose ya dawai prescribe nahi karte. Doctor clinic mein checkup karenge.'
  },
  hindi: {
    askName: 'कृपया मरीज़ का पूरा नाम बताएं।',
    invalidName: 'कृपया केवल अक्षरों में सही नाम लिखें।',
    askPhone: 'कृपया व्हाट्सएप या मोबाइल नंबर बताएं (जैसे 919876543210)।',
    invalidPhone: 'कृपया सही मोबाइल नंबर दर्ज करें।',
    askConcern: 'कृपया अपनी दांतों की समस्या या सेवा बताएं (जैसे दांत दर्द, सफाई, चेकअप)।',
    invalidConcern: 'कृपया अपनी दांतों की समस्या स्पष्ट लिखें।',
    askDate: 'आप किस तारीख को अपॉइंटमेंट चाहते हैं? (जैसे कल, परसों, या 25/12/2026)',
    invalidDate: 'कृपया सही आगामी तारीख लिखें, जैसे कल या 25/12/2026।',
    askTime: 'आपका पसंदीदा समय क्या रहेगा?',
    clarifyPeriod: 'कृपया सुबह (AM) या शाम (PM) स्पष्ट करें, जैसे 10:00 AM या 5:00 PM।',
    invalidSlot: 'कृपया उपलब्ध स्लॉट में से नंबर या सही समय चुनें:',
    noSlots: 'क्षमा करें, इस तारीख को कोई स्लॉट उपलब्ध नहीं है। कृपया दूसरी तारीख बताएं।',
    askPatientType: 'क्या आप नए मरीज़ (NEW) हैं या पुराने मरीज़ (EXISTING)?',
    invalidPatientType: 'कृपया NEW या EXISTING लिखें।',
    confirmPrompt: 'कृपया अपनी अपॉइंटमेंट विवरण जांचें:\n\n{{summary}}\n\nरिक्वेस्ट भेजने के लिए YES लिखें, या रद्द करने के लिए NO लिखें।',
    pendingSaved: 'धन्यवाद {{name}}। आपकी अपॉइंटमेंट रिक्वेस्ट (Ref: {{ref}}) PENDING स्थिति में दर्ज हो गई है।\n\nहमारा क्लिनिक स्टाफ उपलब्धता जांचकर आपको पुष्टि संदेश भेजेगा। स्टाफ की मंजूरी के बिना अपॉइंटमेंट पक्की नहीं होगी।',
    cancelledDraft: 'अपॉइंटमेंट रिक्वेस्ट रद्द कर दी गई है। फिर से शुरू करने के लिए APPOINTMENT लिखें।',
    emergency: 'आपातकालीन चेतावनी: आपके लक्षणों को तुरंत चिकित्सा सहायता की आवश्यकता हो सकती है। कृपया तुरंत नजदीकी अस्पताल या आपातकालीन सेवा से संपर्क करें। क्लिनिक स्टाफ को सूचित कर दिया गया है।',
    noDiagnosisNote: 'नोट: चैट पर कोई निदान या दवा नहीं दी जाती है। डॉक्टर क्लिनिक में जांच करेंगे।'
  },
  benglish: {
    askName: 'Doya kore patient-er puro naam bolun.',
    invalidName: 'Doya kore shothik naam likhun (shudhu letters use korun).',
    askPhone: 'Doya kore WhatsApp ba mobile number din (jemon 919876543210).',
    invalidPhone: 'Doya kore valid mobile number din (jemon 919876543210).',
    askConcern: 'Apnar daant-er kon somossa ba service lagbe bolun (jemon daant betha, cleaning, checkup).',
    invalidConcern: 'Doya kore apnar dental problem-ta ektu clear kore bolun.',
    askDate: 'Apni kon date-e appointment chan? (jemon Kal, Porshu, Monday, ba 25/12/2026)',
    invalidDate: 'Doya kore valid future date bolun, jemon Kal, Monday ba 25/12/2026.',
    askTime: 'Apnar kon shomoy subidha hobe?',
    clarifyPeriod: 'Doya kore shokal (AM) ba sondhe (PM) clear korun, jemon 10:00 AM ba 5:00 PM.',
    invalidSlot: 'Doya kore ei available slot-gulor moddhe ekta number ba exact time din:',
    noSlots: 'Dukkhito, ei date-e kono slot khali nei. Doya kore onno date bolun.',
    askPatientType: 'Apni ki New patient naki Existing patient? (NEW ba EXISTING likhun)',
    invalidPatientType: 'Doya kore NEW ba EXISTING reply korun.',
    confirmPrompt: 'Doya kore apnar appointment details check korun:\n\n{{summary}}\n\nSubmit korte YES likhun, ba cancel korte NO likhun.',
    pendingSaved: 'Dhonnobad {{name}}. Apnar appointment request (Ref: {{ref}}) PENDING status-e save hoyeche.\n\nAmader clinic staff availability check kore apnake confirmation pathabe. Staff approval chara appointment confirm hoy na.',
    cancelledDraft: 'Appointment request cancel kora hoyeche. Abar shuru korte APPOINTMENT likhun.',
    emergency: 'URGENT MEDICAL ALERT: Apnar symptoms-er jonno ekhoni emergency doctor dekhano proyojon. Doya kore kacher hospital-e jan. Amader clinic staff-ke ekhoni alert kora hoyeche.',
    noDiagnosisNote: 'Note: Chat-e kono diagnosis ba medicine dewa hoy na. Doctor clinic-e check korben.'
  }
};

function t(lang, key, vars = {}) {
  const dict = DENTAL_PROMPTS[lang] || DENTAL_PROMPTS.english;
  let str = dict[key] || DENTAL_PROMPTS.english[key] || '';
  for (const [k, v] of Object.entries(vars)) {
    str = str.replaceAll(`{{${k}}}`, String(v ?? ''));
  }
  return str;
}

function buildDentalSummary(answers = {}, settings = {}) {
  const tz = settings?.timezone || 'Asia/Kolkata';
  const dateLabel = answers.date ? `${formatDateLabel(answers.date, tz)} (${answers.date})` : '';
  return [
    `• Patient Name: ${answers.name}`,
    `• Mobile/WhatsApp: ${answers.phone}`,
    `• Dental Problem / Service: ${answers.concern}`,
    `• Preferred Date: ${dateLabel}`,
    `• Preferred Time: ${answers.time}`,
    `• Patient Type: ${answers.patientType === 'existing' ? 'Existing Patient' : 'New Patient'}`
  ].join('\n');
}

function asksMedicalDiagnosisOrRx(text = '') {
  const lower = String(text || '').toLowerCase();
  return /\b(which medicine|what medicine|prescribe|antibiotic|painkiller|tablet|dawai|medicine batao|kya dawai|ki oshudh|diagnose|what disease)\b/.test(lower);
}

/**
 * Handles all steps of the Dental Clinic appointment workflow for one customer.
 * Returns { handled: boolean, reply: string, escalateEmergency?: boolean }.
 */
async function handleDentalStep({ businessId, jid, text, conv, contact, settings }) {
  const lang = contact?.preferred_language || 'english';
  const tz = settings?.timezone || 'Asia/Kolkata';
  const answers = { ...(conv.answers || {}) };
  const normalized = normalizeText(text);

  // Medical safety guard: immediate emergency escalation
  if (detectMedicalEmergency(text)) {
    await repo.upsertConversation(businessId, jid, {
      flowId: null,
      stepIndex: 0,
      answers: {},
      awaitingConfirmation: false,
      humanTakeover: true,
      botPaused: true,
      internalNotes: [
        ...(conv.internal_notes || []),
        { ts: new Date().toISOString(), author: 'SYSTEM_SAFETY', note: `Emergency symptom detected: "${text}"` }
      ]
    });
    await db.query(
      `INSERT INTO tasks (id, business_id, title, phone, due_at, done)
       VALUES ($1,$2,$3,$4,$5,FALSE)`,
      [`tsk_${Date.now()}`, businessId, `URGENT EMERGENCY CALL: ${cleanPhone(jid)}`, cleanPhone(jid), new Date().toISOString()]
    );
    return { handled: true, reply: t(lang, 'emergency'), escalateEmergency: true };
  }

  // Never diagnose or prescribe medicine
  if (asksMedicalDiagnosisOrRx(text) && conv.step_index !== 2) {
    return { handled: true, reply: t(lang, 'noDiagnosisNote') };
  }

  // Step 4/Final Confirmation: customer confirming the complete summary before saving PENDING
  if (conv.awaiting_confirmation) {
    if (YES_WORDS.has(normalized)) {
      const apt = await repo.createPendingAppointment(businessId, {
        jid,
        phone: cleanPhone(jid),
        patientName: answers.name,
        patientPhone: answers.phone,
        problemService: answers.concern,
        appointmentDate: answers.date,
        appointmentTime: answers.time,
        patientType: answers.patientType || 'new',
        details: answers
      });

      await repo.upsertContact(businessId, jid, {
        name: answers.name,
        status: 'qualified',
        tags: Array.from(new Set([...(contact?.tags || []), 'appointment', 'pending-approval'])),
        notes: `Dental Appointment Pending (${apt.id}): ${answers.concern} on ${answers.date} ${answers.time}`
      });

      // Notify clinic staff via task queue
      await db.query(
        `INSERT INTO tasks (id, business_id, title, phone, due_at, done)
         VALUES ($1,$2,$3,$4,$5,FALSE)`,
        [
          `tsk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          businessId,
          `Verify slot & confirm appointment for ${answers.name} (${answers.date} ${answers.time})`,
          answers.phone,
          `${answers.date} ${answers.time}`
        ]
      );

      await repo.upsertConversation(businessId, jid, {
        flowId: null,
        stepIndex: 0,
        answers: {},
        awaitingConfirmation: false
      });

      return {
        handled: true,
        reply: t(lang, 'pendingSaved', { name: answers.name, ref: apt.id.slice(-8).toUpperCase() })
      };
    }

    if (NO_WORDS.has(normalized)) {
      await repo.upsertConversation(businessId, jid, {
        flowId: null,
        stepIndex: 0,
        answers: {},
        awaitingConfirmation: false
      });
      return { handled: true, reply: t(lang, 'cancelledDraft') };
    }

    const summary = buildDentalSummary(answers, settings);
    return { handled: true, reply: t(lang, 'confirmPrompt', { summary }) };
  }

  const stepIdx = Number(conv.step_index || 0);

  // Step 0: Patient full name
  if (stepIdx === 0) {
    let candidate = String(text || '').trim().replace(/\s+/g, ' ');
    candidate = candidate
      .replace(/^(?:my\s+name\s+is|myself\s+is|myself|i\s+am|i'm)\s+/i, '')
      .replace(/^(?:mera\s+naam|mera\s+nam|mera\s+name|amar\s+naam|amar\s+nam|amar\s+name|ami)\s+/i, '')
      .replace(/\s+(?:hai|hain|hoon|hu|is|ache|achi|achhi|bolchi)$/i, '')
      .replace(/[.,!?]+$/g, '')
      .trim();

    const blocked = new Set(['yes', 'no', 'haan', 'ha', 'ji', 'ok', 'okay', 'appointment']);
    const letters = candidate.match(/[\p{L}]/gu) || [];
    const valid =
      candidate.length >= 2 &&
      candidate.length <= 60 &&
      letters.length >= 2 &&
      !/\d/.test(candidate) &&
      !blocked.has(normalizeText(candidate));

    if (!valid) {
      return { handled: true, reply: t(lang, 'invalidName') };
    }

    answers.name = candidate;
    await repo.upsertConversation(businessId, jid, {
      stepIndex: 1,
      answers
    });
    return { handled: true, reply: t(lang, 'askPhone') };
  }

  // Step 1: WhatsApp / Mobile number
  if (stepIdx === 1) {
    const rawNorm = normalizeText(text);
    let phone = null;
    if (['same', 'this number', 'same number', 'yahi', 'ye number', 'eta'].includes(rawNorm)) {
      phone = cleanPhone(jid);
    } else {
      phone = parsePhoneText(text);
    }
    if (!phone) {
      return { handled: true, reply: t(lang, 'invalidPhone') };
    }
    answers.phone = phone;
    await repo.upsertConversation(businessId, jid, {
      stepIndex: 2,
      answers
    });
    return { handled: true, reply: t(lang, 'askConcern') };
  }

  // Step 2: Dental problem or required service
  if (stepIdx === 2) {
    const concernText = String(text || '').trim();
    const compact = concernText.toLowerCase().replace(/[^a-z0-9\u0900-\u097F]/g, '');
    const vague = new Set(['ok', 'okay', 'nothing', 'none', 'yes', 'no', '123', '1234', 'test', 'testing']);
    const hasDevanagari = /[\u0900-\u097F]/.test(concernText);
    const invalid =
      compact.length < 3 ||
      vague.has(normalizeText(concernText)) ||
      (!hasDevanagari && (!/[a-z]/i.test(concernText) || !/[aeiou]/i.test(concernText)));

    if (invalid) {
      return { handled: true, reply: t(lang, 'invalidConcern') };
    }

    answers.concern = concernText;
    await repo.upsertConversation(businessId, jid, {
      stepIndex: 3,
      answers
    });
    return { handled: true, reply: t(lang, 'askDate') };
  }

  // Step 3: Preferred appointment date (also captures natural time if included!)
  if (stepIdx === 3) {
    const parsed = parseAppointmentDateTime(text, tz);
    if (!parsed.date) {
      return { handled: true, reply: t(lang, 'invalidDate') };
    }

    const booked = await repo.getBookedAppointmentSlots(businessId, parsed.date);
    const availableSlots = slotsForDate(settings, parsed.date, booked);

    if (!availableSlots.length) {
      return { handled: true, reply: t(lang, 'noSlots') };
    }

    answers.date = parsed.date;

    // If customer already specified an unambiguous valid time that matches available slots (e.g. "kal subah 11 baje")
    if (parsed.time && !parsed.ambiguousTime) {
      const wantedNorm = normalizeSlot(parsed.time);
      const matchedSlot = availableSlots.find(s => normalizeSlot(s) === wantedNorm);
      if (matchedSlot) {
        answers.time = matchedSlot;
        await repo.upsertConversation(businessId, jid, {
          stepIndex: 5,
          answers
        });
        return { handled: true, reply: t(lang, 'askPatientType') };
      }
    }

    await repo.upsertConversation(businessId, jid, {
      stepIndex: 4,
      answers
    });

    const numbered = availableSlots.map((s, i) => `${i + 1}) ${s}`).join(', ');
    const prefix = parsed.ambiguousTime ? `${t(lang, 'clarifyPeriod')}\n` : '';
    return {
      handled: true,
      reply: `${prefix}${t(lang, 'askTime')}\nAvailable slots for ${formatDateLabel(parsed.date, tz)}:\n${numbered}\nReply with slot number or exact time.`
    };
  }

  // Step 4: Preferred appointment time
  if (stepIdx === 4) {
    const booked = await repo.getBookedAppointmentSlots(businessId, answers.date);
    const availableSlots = slotsForDate(settings, answers.date, booked);

    if (!availableSlots.length) {
      await repo.upsertConversation(businessId, jid, { stepIndex: 3, answers });
      return { handled: true, reply: t(lang, 'noSlots') };
    }

    let chosen = null;
    if (/^\d+$/.test(normalized)) {
      const idx = parseInt(normalized, 10) - 1;
      if (idx >= 0 && idx < availableSlots.length) {
        chosen = availableSlots[idx];
      }
    }

    if (!chosen) {
      const parsedTime = parseTimeText(text);
      if (!parsedTime) {
        const hasBareHour = /\b\d{1,2}\s*(?:baje|o'clock)?\b/i.test(text);
        const numbered = availableSlots.map((s, i) => `${i + 1}) ${s}`).join(', ');
        if (hasBareHour) {
          return { handled: true, reply: `${t(lang, 'clarifyPeriod')}\n${numbered}` };
        }
        return { handled: true, reply: `${t(lang, 'invalidSlot')}\n${numbered}` };
      }

      if (settings?.slotsEnabled !== false) {
        chosen = availableSlots.find(s => normalizeSlot(s) === parsedTime) || null;
        if (!chosen) {
          const numbered = availableSlots.map((s, i) => `${i + 1}) ${s}`).join(', ');
          return { handled: true, reply: `${t(lang, 'invalidSlot')}\n${numbered}` };
        }
      } else {
        chosen = formatTimeDisplay(parsedTime);
      }
    }

    answers.time = chosen;
    await repo.upsertConversation(businessId, jid, {
      stepIndex: 5,
      answers
    });
    return { handled: true, reply: t(lang, 'askPatientType') };
  }

  // Step 5: New or Existing patient -> show COMPLETE SUMMARY & ask confirmation
  if (stepIdx === 5) {
    let pType = null;
    if (/\b(new|naya|nayi|notun|first|1)\b/i.test(normalized) || normalized === 'नया') {
      pType = 'new';
    } else if (/\b(existing|old|purana|purani|purono|regular|repeat|2)\b/i.test(normalized) || normalized === 'पुराना') {
      pType = 'existing';
    }

    if (!pType) {
      return { handled: true, reply: t(lang, 'invalidPatientType') };
    }

    answers.patientType = pType;
    await repo.upsertConversation(businessId, jid, {
      stepIndex: 6,
      answers,
      awaitingConfirmation: true
    });

    const summary = buildDentalSummary(answers, settings);
    return { handled: true, reply: t(lang, 'confirmPrompt', { summary }) };
  }

  return { handled: false };
}

module.exports = {
  handleDentalStep,
  buildDentalSummary,
  YES_WORDS,
  NO_WORDS
};
