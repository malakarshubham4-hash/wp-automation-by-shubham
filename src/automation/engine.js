const db = require('../db/client');
const repo = require('../db/repositories');
const { checkAutomationQuota, recordAutomatedConversation } = require('../services/usage');
const { CONVERSATION_FLOWS } = require('../config/presets');
const {
  normalizeText,
  renderTemplate,
  isGreeting,
  cleanPhone,
  parsePhoneText,
  detectMedicalEmergency
} = require('../utils/text');
const { parseDateText, parseTimeText, slotsForDate, normalizeSlot, formatTimeDisplay } = require('../utils/datetime');
const { generateOptionalAiReply } = require('../utils/ai');
const { handleDentalStep, YES_WORDS, NO_WORDS } = require('./dental');
const {
  RESTAURANT_STATES,
  RESTAURANT_INTENTS,
  getProductStock,
  isProductSellable,
  formatStockShortageReply,
  detectRestaurantIntent,
  isMenuQuery,
  formatRestaurantMenu,
  smartMatchMenuProduct,
  matchMenuProduct,
  formatAmbiguousItemList,
  formatAmbiguousPrompt,
  resolveAmbiguousChoice,
  addOrIncrementCartItem,
  extractInlineQtyAndItem,
  parseMultiItemOrderText,
  suggestAlternativesForMissingItem,
  buildAddMorePrompt,
  buildProductQueryReply,
  parseQuantityText,
  handleOrderStep,
  handleTableBookingStep
} = require('./restaurant');

function mainMenuText(businessType = 'freelancer') {
  if (businessType === 'doctor') {
    return ['Please choose an option:', '• APPOINTMENT', '• TIMING', '• FEES', '• ADDRESS', '', 'Reply any keyword above.'].join('\n');
  }
  if (businessType === 'restaurant') {
    return ['Please choose an option:', '• MENU', '• ORDER', '• BOOK (Table Reservation)', '• ADDRESS', '', 'Reply any keyword above.'].join('\n');
  }
  if (businessType === 'tutor') {
    return ['Please choose an option:', '• DEMO', '• FEES', '• BATCH', '• ADDRESS', '', 'Reply any keyword above.'].join('\n');
  }
  if (businessType === 'salon') {
    return ['Please choose an option:', '• BOOK', '• PRICE', '• BRIDAL', '• ADDRESS', '', 'Reply any keyword above.'].join('\n');
  }
  if (businessType === 'realestate') {
    return ['Please choose an option:', '• VISIT', '• BUY', '• RENT', '• ADDRESS', '', 'Reply any keyword above.'].join('\n');
  }
  if (businessType === 'ecommerce') {
    return ['Please choose an option:', '• CATALOG', '• ORDER', '• SUPPORT', '• PRICE', '', 'Reply any keyword above.'].join('\n');
  }
  return ['Please choose an option:', '• BOOK', '• APPOINTMENT', '• DEMO', '• ORDER', '• PRICE', '', 'Reply any keyword above.'].join('\n');
}

function detectFlow(text, businessType = 'freelancer', modules = {}) {
  const lower = normalizeText(text);
  if (!lower) return null;

  const allowedByType = {
    doctor: ['clinic_appointment'],
    restaurant: ['hotel_booking', 'product_order'],
    tutor: ['tutor_demo'],
    realestate: ['property_visit'],
    ecommerce: ['product_order'],
    salon: ['clinic_appointment', 'hotel_booking'],
    freelancer: ['hotel_booking', 'clinic_appointment', 'tutor_demo', 'property_visit', 'product_order']
  };
  const allowed = new Set(allowedByType[businessType] || allowedByType.freelancer);

  // Respect enabled modules if configured
  if (modules.appointments === false) allowed.delete('clinic_appointment');
  if (modules.bookings === false) {
    allowed.delete('hotel_booking');
    allowed.delete('tutor_demo');
    allowed.delete('property_visit');
  }
  if (modules.orders === false) allowed.delete('product_order');

  for (const [id, flow] of Object.entries(CONVERSATION_FLOWS)) {
    if (!allowed.has(id)) continue;
    if (flow.intents.some(intent => {
      const norm = normalizeText(intent);
      return lower === norm || lower.includes(norm);
    })) {
      return id;
    }
  }
  return null;
}

function isLocationQuery(text = '') {
  const clean = normalizeText(text);
  if (!clean) return false;
  if (/^(change|edit)\s+/i.test(clean)) return false;
  // Do not mistake a customer providing their own street/house address (with digits or long comma-separated words) for a store location question
  if (/\d/.test(clean) && !/\b(where|kahan|kaha|kidhar|batao|bhejo|link|maps?|directions?)\b/.test(clean)) {
    return false;
  }
  if (clean === 'address' || clean === 'location') return true;
  const kws = [
    'google maps', 'google map', 'maps link', 'map link',
    'directions', 'where are you', 'how to reach',
    'your address', 'your location', 'shop address', 'clinic address', 'restaurant address', 'office address',
    'aapka address', 'apka address', 'aapki location',
    'kahan', 'kaha', 'kidhar', 'address batao', 'address bhejo', 'location batao', 'location bhejo', 'rasta batao',
    'kothay', 'thikana', 'location pathan', 'map pathan', 'पता', 'लोकेशन', 'कहाँ'
  ];
  return kws.some(k => clean.includes(normalizeText(k)));
}

function formatLocationReply(settings = {}, lang = 'english') {
  const address = String(settings.businessAddress || '').trim();
  const mapsLink = String(settings.googleMapsLink || '').trim();
  const bizName = String(settings.businessName || 'Our Business').trim();

  if (!address && !mapsLink) {
    if (lang === 'benglish') return 'Dukkho, amader business-er thikana ekhono set kora hoyni.';
    if (lang === 'hinglish') return 'Sorry, business ka address abhi set nahi hai.';
    if (lang === 'hindi') return 'क्षमा करें, अभी पता सेट नहीं किया गया है।';
    return 'Sorry, the business address has not been configured yet.';
  }

  const lines = [];
  if (address) {
    const label = lang === 'benglish' ? `${bizName}-er thikana:` : lang === 'hinglish' ? `${bizName} ka address:` : `${bizName} Address:`;
    lines.push(`${label} ${address}`);
  }
  if (mapsLink) lines.push(`Google Maps: ${mapsLink}`);
  return lines.join('\n');
}

function matchBestFaq(text, faqs = [], lang = 'english') {
  const activeFaqs = (faqs || []).filter(f => f.active !== false);
  if (!activeFaqs.length) return null;

  const stopWords = new Set(['what', 'is', 'the', 'are', 'your', 'a', 'an', 'of', 'for', 'in', 'to', 'do', 'you', 'have', 'hai', 'kya', 'ka', 'ki', 'ke', 'ki', 'er']);
  const tokens = normalizeText(text).split(' ').filter(w => w.length >= 2 && !stopWords.has(w));
  if (!tokens.length) return null;

  let best = null;
  let bestScore = 0;

  for (const faq of activeFaqs) {
    const qNorm = normalizeText(faq.question);
    if (qNorm === normalizeText(text)) return faq;

    const qTokens = new Set(qNorm.split(' ').filter(w => w.length >= 2 && !stopWords.has(w)));
    let hits = 0;
    for (const tok of tokens) {
      if (qTokens.has(tok) || qNorm.includes(tok)) hits++;
    }
    if (hits === 0) continue;
    let score = hits / Math.max(tokens.length, 1);
    if (faq.language === lang) score += 0.15;
    if (hits >= 2 && score > bestScore) {
      bestScore = score;
      best = faq;
    } else if (hits === 1 && tokens.length === 1 && qTokens.has(tokens[0]) && score > bestScore) {
      bestScore = score;
      best = faq;
    }
  }
  return bestScore >= 0.4 ? best : null;
}

function formatRateList(rateLists = []) {
  const active = (rateLists || []).filter(r => r.available !== false);
  if (!active.length) return '';
  const lines = ['*Service & Rate List*'];
  for (const r of active) {
    lines.push(`• ${r.name}${r.price ? ` — ₹${r.price}` : ''}${r.category ? ` (${r.category})` : ''}${r.description ? `\n  ${r.description}` : ''}`);
  }
  return lines.join('\n');
}

function applyBotIntro(message, contact = {}, settings = {}, forceIntro = false) {
  const base = renderTemplate(message, contact, settings).trim();
  if (!base) return base;
  if (settings.botIntroEnabled === false) return base;

  const last = contact?.last_auto_reply_at ? new Date(contact.last_auto_reply_at).getTime() : 0;
  const shouldIntro = !last || (Date.now() - last > 12 * 60 * 60 * 1000);
  if (!forceIntro && !shouldIntro) return base;

  const custom = String(settings.introText || '').trim();
  if (custom) return `${renderTemplate(custom, contact, settings)} ${base}`.trim();

  const brand = settings.botName || settings.businessName || 'ReplySetu Assistant';
  const namePart = contact?.name ? ` ${contact.name}` : '';
  return `Hi${namePart}, welcome to ${brand}.\n\n${base}`;
}

async function handleGenericFlowStep({ businessId, jid, text, conv, contact, settings }) {
  const flow = CONVERSATION_FLOWS[conv.flow_id];
  if (!flow) return { handled: false };

  const answers = { ...(conv.answers || {}) };
  const normalized = normalizeText(text);
  const tz = settings?.timezone || 'Asia/Kolkata';

  if (conv.awaiting_confirmation) {
    if (YES_WORDS.has(normalized)) {
      const booking = await repo.createPendingBooking(businessId, {
        flowId: conv.flow_id,
        bookingType: flow.name,
        jid,
        phone: cleanPhone(jid),
        name: answers.name || contact?.name || '',
        bookingDate: answers.date || '',
        bookingTime: answers.time || '',
        guests: answers.people || '',
        details: answers
      });

      await repo.upsertContact(businessId, jid, {
        name: answers.name || contact?.name || '',
        status: 'qualified',
        tags: Array.from(new Set([...(contact?.tags || []), flow.tag, 'pending-approval'])),
        notes: `${flow.name} Pending (${booking.id}): ${JSON.stringify(answers)}`
      });

      await repo.upsertConversation(businessId, jid, {
        flowId: null,
        stepIndex: 0,
        answers: {},
        awaitingConfirmation: false
      });

      return {
        handled: true,
        reply: `Thank you ${answers.name || ''}! Your ${flow.name} request (Ref: ${booking.id.slice(-8).toUpperCase()}) is submitted with status PENDING. Our staff will confirm shortly.`
      };
    }

    if (NO_WORDS.has(normalized)) {
      await repo.upsertConversation(businessId, jid, {
        flowId: null,
        stepIndex: 0,
        answers: {},
        awaitingConfirmation: false
      });
      return { handled: true, reply: 'Request cancelled. Reply MENU anytime to start again.' };
    }

    const summary = Object.entries(answers).map(([k, v]) => `• ${k}: ${v}`).join('\n');
    return { handled: true, reply: `Please confirm your details:\n\n${summary}\n\nReply YES to submit or NO to cancel.` };
  }

  const stepIdx = Number(conv.step_index || 0);
  const step = flow.steps[stepIdx];
  if (!step) return { handled: false };

  if (step.key === 'date') {
    const d = parseDateText(text, tz);
    if (!d) return { handled: true, reply: 'Please enter a valid future date (e.g. Tomorrow or 25/12/2026).' };
    answers.date = d;
  } else if (step.key === 'time') {
    const availableSlots = slotsForDate(settings, answers.date || null, []);
    let matched = null;
    if (/^\d+$/.test(normalized)) {
      const idx = parseInt(normalized, 10) - 1;
      if (idx >= 0 && idx < availableSlots.length) matched = availableSlots[idx];
    }
    if (!matched) {
      const parsedTime = parseTimeText(text);
      if (parsedTime) {
        matched = settings?.slotsEnabled !== false
          ? availableSlots.find(s => normalizeSlot(s) === parsedTime) || null
          : formatTimeDisplay(parsedTime);
      }
    }
    if (!matched) {
      const numbered = availableSlots.map((s, i) => `${i + 1}) ${s}`).join(', ');
      return { handled: true, reply: `Please choose a valid time slot:\n${numbered}` };
    }
    answers.time = matched;
  } else if (step.key === 'phone') {
    const ph = parsePhoneText(text);
    if (!ph) return { handled: true, reply: 'Please enter a valid 10-15 digit phone number.' };
    answers.phone = ph;
  } else {
    if (text.trim().length < 2) return { handled: true, reply: `Please enter a valid ${step.key}.` };
    answers[step.key] = text.trim();
  }

  const nextIdx = stepIdx + 1;
  if (nextIdx < flow.steps.length) {
    await repo.upsertConversation(businessId, jid, { stepIndex: nextIdx, answers });
    const nextStep = flow.steps[nextIdx];
    let q = nextStep.question;
    if (nextStep.key === 'time' && settings?.slotsEnabled !== false) {
      const slots = slotsForDate(settings, answers.date || null, []);
      q += '\nAvailable slots: ' + slots.map((x, i) => `${i + 1}) ${x}`).join(', ');
    }
    return { handled: true, reply: q };
  }

  await repo.upsertConversation(businessId, jid, {
    stepIndex: nextIdx,
    answers,
    awaitingConfirmation: true
  });
  const summary = Object.entries(answers).map(([k, v]) => `• ${k}: ${v}`).join('\n');
  return {
    handled: true,
    reply: `Please review your details:\n\n${summary}\n\nReply YES to submit to our staff, or NO to cancel.`
  };
}

/**
 * Main Human-First Inbound Message Processor for a single business + customer.
 * Guaranteed ordered execution per customer via CustomerQueueManager.
 */
async function processCustomerMessage(businessId, jid, payload, sendFn) {
  const text = String(payload?.text || '').trim();
  if (!text) return { status: 'empty' };

  const business = await repo.getBusinessById(businessId);
  if (!business || business.status !== 'active') {
    return { status: 'business_inactive' };
  }

  const rawBizType = business.settings?.businessType || business.business_type || 'freelancer';
  const canonicalBizType = ['dental_clinic', 'medical_clinic', 'clinic', 'dental'].includes(rawBizType)
    ? 'doctor'
    : (rawBizType === 'coaching' ? 'tutor' : rawBizType);

  const settings = {
    ...(business.settings || {}),
    businessName: business.settings?.businessName || business.name,
    businessType: canonicalBizType
  };
  const modules = await repo.getBusinessModules(businessId);
  if (modules.whatsapp_automation === false) {
    return { status: 'whatsapp_automation_disabled' };
  }
  const contactRes = await db.query('SELECT * FROM contacts WHERE business_id = $1 AND jid = $2', [businessId, jid]);
  const contact = contactRes.rows[0] || {
    jid,
    phone: cleanPhone(jid),
    preferred_language: settings.businessType === 'restaurant' ? 'hinglish' : 'english'
  };
  const lang = contact.preferred_language || (settings.businessType === 'restaurant' ? 'hinglish' : 'english');
  const conv = (await repo.getConversation(businessId, jid)) || (await repo.upsertConversation(businessId, jid, { contactId: contact.id }));

  // 1. HUMAN TAKEOVER / BOT PAUSE CHECK (HIGHEST PRIORITY!)
  if (conv.bot_paused || conv.human_takeover) {
    return { status: 'bot_paused_for_human' };
  }

  // 1b. SUBSCRIPTION & 24-HOUR CONVERSATION QUOTA CHECK
  // Only enforces on automated outbound replies; inbound messages & human inbox stay open!
  const customerKey = cleanPhone(jid) || jid;
  const quota = await checkAutomationQuota(businessId, customerKey);
  if (!quota.allowed) {
    return {
      status: quota.reason === 'SUBSCRIPTION_INACTIVE' ? 'subscription_inactive_paused' : 'quota_exceeded_paused',
      quota
    };
  }

  // Wrap sendFn so automated replies record exactly 1 conversation per unique customer per 24h window
  const rawSendFn = sendFn;
  sendFn = async (bId, to, replyText, opts = {}) => {
    const out = await rawSendFn(bId, to, replyText, opts);
    if (opts?.senderType !== 'staff') {
      await recordAutomatedConversation({
        businessId: bId,
        customerKey: cleanPhone(to) || to,
        externalMessageId: payload?.externalId || null,
        channel: payload?.channel || 'baileys'
      }).catch(() => {});
    }
    return out;
  };

  const normalized = normalizeText(text);

  // 2. EMERGENCY SAFETY CHECK (for dental/clinic or severe symptoms)
  if (settings.businessType === 'doctor' && detectMedicalEmergency(text)) {
    const res = await handleDentalStep({ businessId, jid, text, conv, contact, settings });
    if (res.handled && res.reply) {
      await sendFn(businessId, jid, res.reply, { senderType: 'bot' });
      return { status: 'emergency_escalated' };
    }
  }

  // 3. CANCEL / RESET mid-flow
  if (conv.flow_id && ['cancel', 'stop', 'start over', 'restart', 'reset'].includes(normalized)) {
    await repo.upsertConversation(businessId, jid, {
      flowId: null,
      stepIndex: 0,
      answers: {},
      awaitingConfirmation: false
    });
    const resetMsg = settings.businessType === 'restaurant'
      ? 'Aapka current order/booking draft cancel kar diya gaya hai. Naye order ke liye *MENU* ya *ORDER* likhein. 😊'
      : applyBotIntro(mainMenuText(settings.businessType), contact, settings, true);
    await sendFn(businessId, jid, resetMsg, { senderType: 'bot' });
    await repo.upsertContact(businessId, jid, { lastAutoReplyAt: new Date().toISOString(), menuShownAt: new Date().toISOString() });
    return { status: 'flow_reset' };
  }

  // 3b. MAIN MENU mid-flow (for non-restaurant; restaurant handles menu inside handleOrderStep preserving order progress!)
  if (conv.flow_id && settings.businessType !== 'restaurant' && ['menu', 'main menu'].includes(normalized)) {
    await repo.upsertConversation(businessId, jid, {
      flowId: null,
      stepIndex: 0,
      answers: {},
      awaitingConfirmation: false
    });
    await sendFn(businessId, jid, applyBotIntro(mainMenuText(settings.businessType), contact, settings, true), { senderType: 'bot' });
    await repo.upsertContact(businessId, jid, { lastAutoReplyAt: new Date().toISOString(), menuShownAt: new Date().toISOString() });
    return { status: 'flow_reset' };
  }

  // 4. LOCATION QUERY mid-flow (preserve progress!)
  if ((conv.flow_id || isLocationQuery(text)) && isLocationQuery(text)) {
    const loc = formatLocationReply(settings, lang);
    const suffix = conv.flow_id && settings.businessType === 'restaurant' ? '\n\n(Aap apna order continue kar sakte hain)' : '';
    await sendFn(businessId, jid, settings.businessType === 'restaurant' ? `${loc}${suffix}` : applyBotIntro(loc, contact, settings), { senderType: 'bot' });
    await repo.upsertContact(businessId, jid, { lastAutoReplyAt: new Date().toISOString() });
    return { status: 'location_answered' };
  }

  // 5. CONTINUE ACTIVE CONVERSATION FLOW
  if (conv.flow_id) {
    let result = { handled: false };
    if (conv.flow_id === 'clinic_appointment') {
      result = await handleDentalStep({ businessId, jid, text, conv, contact, settings });
    } else if (conv.flow_id === 'product_order') {
      const prods = (await db.query('SELECT * FROM products WHERE business_id = $1 ORDER BY sort_order, name', [businessId])).rows;
      result = await handleOrderStep({ businessId, jid, text, conv, contact, settings, products: prods });
    } else if (conv.flow_id === 'hotel_booking' && settings.businessType === 'restaurant') {
      result = await handleTableBookingStep({ businessId, jid, text, conv, contact, settings });
    } else {
      result = await handleGenericFlowStep({ businessId, jid, text, conv, contact, settings });
    }

    if (result.handled && result.reply) {
      await sendFn(businessId, jid, result.reply, { senderType: 'bot' });
      await repo.upsertContact(businessId, jid, { lastAutoReplyAt: new Date().toISOString() });
      return { status: 'flow_step_handled', flowId: conv.flow_id };
    }
  }

  // 6. RESCHEDULE / CANCEL REQUEST BY CUSTOMER (for Dental / Bookings)
  if (/\b(reschedule|cancel appointment|cancel my appointment|cancel booking)\b/i.test(text)) {
    const aptRes = await db.query(
      `SELECT * FROM appointments WHERE business_id = $1 AND jid = $2 AND status IN ('pending','confirmed') ORDER BY created_at DESC LIMIT 1`,
      [businessId, jid]
    );
    if (aptRes.rows.length) {
      const apt = aptRes.rows[0];
      if (normalized.includes('reschedule')) {
        await db.query(`UPDATE appointments SET status = 'reschedule_requested', reschedule_note = $2, updated_at = NOW() WHERE id = $1`, [apt.id, text]);
        await sendFn(businessId, jid, `Your reschedule request for appointment on ${apt.appointment_date} ${apt.appointment_time} has been forwarded to our clinic staff. They will confirm a new slot shortly.`, { senderType: 'bot' });
        return { status: 'reschedule_requested' };
      }
      if (normalized.includes('cancel')) {
        await db.query(`UPDATE appointments SET status = 'cancelled', updated_at = NOW() WHERE id = $1`, [apt.id]);
        await sendFn(businessId, jid, `Your appointment on ${apt.appointment_date} at ${apt.appointment_time} has been cancelled. Reply APPOINTMENT anytime to request a new slot.`, { senderType: 'bot' });
        return { status: 'appointment_cancelled_by_customer' };
      }
    }
  }

  // 7. RESTAURANT HINGLISH GREETING, MENU & ITEM SELECTION
  const productsRes = await db.query('SELECT * FROM products WHERE business_id = $1 ORDER BY sort_order, name', [businessId]);
  const products = productsRes.rows;
  if (settings.businessType === 'restaurant') {
    // 7a. Hinglish Greeting (new customer vs returning customer; NEVER treats Hello as name or starts order!)
    if (isGreeting(text)) {
      const isReturning = !!contact.welcomed_at;
      const bizLabel = settings.businessName && settings.businessName !== 'Demo Business'
        ? settings.businessName
        : 'ReplySetu Restaurant';
      const greetingMsg = isReturning
        ? `Namaste${contact.name ? ' ' + contact.name : ''}! 🙏 ${bizLabel} mein wapas aane par swagat hai. Aaj aap kya order karna chahenge? Menu dekhne ke liye *MENU* likhein. 😊`
        : `Namaste! 🙏 ${bizLabel} mein aapka swagat hai.\n\nAap kya order karna chahenge?\n\nMain aapko menu, prices aur available items batane mein help kar sakta hoon. 😊`;
      await sendFn(businessId, jid, greetingMsg, { senderType: 'bot' });
      await repo.upsertContact(businessId, jid, {
        welcomedAt: contact.welcomed_at || new Date().toISOString(),
        lastAutoReplyAt: new Date().toISOString(),
        preferredLanguage: contact.preferred_language || 'hinglish'
      });
      return { status: isReturning ? 'restaurant_returning_greeting' : 'restaurant_welcome_greeting' };
    }

    // 7a-bis. Pending ambiguous item disambiguation (customer replies "1", "150", "150 wala", "parcel", etc.)
    const pendingAmb = conv.answers?.pendingAmbiguous;
    if (pendingAmb?.candidates?.length) {
      if (NO_WORDS.has(normalized) || ['cancel', 'stop', 'leave it'].includes(normalized)) {
        const nextAnswers = { ...(conv.answers || {}) };
        delete nextAnswers.pendingAmbiguous;
        await repo.upsertConversation(businessId, jid, { answers: nextAnswers });
        await sendFn(businessId, jid, 'Theek hai! 😊 Koi aur item dekhne ke liye *MENU* ya item ka naam likhein.', { senderType: 'bot' });
        return { status: 'ambiguous_cancelled' };
      }

      const resolved = resolveAmbiguousChoice(text, pendingAmb.candidates, products);
      if (resolved.matched && resolved.item) {
        const item = resolved.item;
        const nextAnswers = { ...(conv.answers || {}) };
        delete nextAnswers.pendingAmbiguous;

        if (resolved.unavailable) {
          await repo.upsertConversation(businessId, jid, { answers: nextAnswers });
          await sendFn(businessId, jid, `Maaf kijiye, *${item.name}* abhi available nahi hai. Kripya menu mein se koi aur item chunein.`, { senderType: 'bot' });
          return { status: 'item_unavailable' };
        }

        if (pendingAmb.mode === 'query') {
          const qRes = buildProductQueryReply({
            intent: pendingAmb.intent || RESTAURANT_INTENTS.ITEM_PRICE_QUERY,
            subject: item.name,
            usesContextRef: false,
            products,
            conv,
            overrideItem: item
          });
          nextAnswers.lastQueriedItem = { id: item.id, name: item.name, unitPrice: Number(item.price || 0) || 0 };
          await repo.upsertConversation(businessId, jid, { answers: nextAnswers });
          await sendFn(businessId, jid, qRes.reply, { senderType: 'bot' });
          await repo.upsertContact(businessId, jid, { lastAutoReplyAt: new Date().toISOString() });
          return { status: 'ambiguous_query_resolved', item: item.name };
        }

        // Default: mode === 'order' -> start ordering selected variant immediately!
        const pendingItem = { id: item.id, name: item.name, unitPrice: Number(item.price || 0) || 0 };
        await repo.upsertConversation(businessId, jid, {
          flowId: 'product_order',
          stepIndex: 0,
          answers: {
            state: RESTAURANT_STATES.QUANTITY,
            items: [],
            pendingItem
          },
          awaitingConfirmation: false
        });
        const priceLabel = item.price ? ` (₹${item.price})` : '';
        await sendFn(businessId, jid, `Zaroor! Aap kitne *${item.name}*${priceLabel} order karna chahenge?`, { senderType: 'bot' });
        await repo.upsertContact(businessId, jid, { lastAutoReplyAt: new Date().toISOString() });
        return { status: 'ambiguous_order_resolved', item: item.name };
      }

      // If input looks like a numeric/price/option retry ("3", "200 wala", "option 4") that didn't match, re-prompt clearly!
      const looksLikeOptionRetry = /\d|\b(wala|wali|option|first|second|third|pahla|doosra|number)\b/.test(normalized);
      if (looksLikeOptionRetry && !detectRestaurantIntent(text)) {
        await sendFn(
          businessId,
          jid,
          formatAmbiguousPrompt(resolved.candidates, 'Maaf kijiye, mujhe option samajh nahi aaya. 😊 Batayiye inmein se kaunsa chahiye?'),
          { senderType: 'bot' }
        );
        return { status: 'ambiguous_reprompted' };
      }

      // Customer switched topic (e.g. "Menu batao", "Hi", "Butter paneer"): clear pendingAmbiguous and fall through cleanly
      const cleared = { ...(conv.answers || {}) };
      delete cleared.pendingAmbiguous;
      conv.answers = cleared;
      await repo.upsertConversation(businessId, jid, { answers: cleared });
    }

    // 7b. Priority Intent Detection:
    // 1) ITEM_PRICE_QUERY -> 2) ITEM_AVAILABILITY_QUERY -> 3) ITEM_INFORMATION_QUERY -> 4) GENERAL_MENU_QUERY
    const rIntent = detectRestaurantIntent(text);
    if (rIntent) {
      const qRes = buildProductQueryReply({ ...rIntent, products, conv });
      const nextAnswers = { ...(conv.answers || {}) };
      delete nextAnswers.pendingAmbiguous;

      if (qRes.ambiguous && qRes.candidates?.length) {
        nextAnswers.pendingAmbiguous = {
          mode: 'query',
          intent: rIntent.intent,
          candidates: qRes.candidates.slice(0, 8).map(c => ({
            id: c.id,
            name: c.name,
            price: c.price || '',
            description: c.description || ''
          }))
        };
        await repo.upsertConversation(businessId, jid, { answers: nextAnswers });
      } else if (qRes.matchedItem && qRes.matchedItem.available !== false) {
        nextAnswers.lastQueriedItem = { id: qRes.matchedItem.id, name: qRes.matchedItem.name, unitPrice: Number(qRes.matchedItem.price || 0) || 0 };
        await repo.upsertConversation(businessId, jid, { answers: nextAnswers });
      } else if (qRes.missingPrice) {
        await db.query(
          `INSERT INTO tasks (id, business_id, title, phone, due_at, done)
           VALUES ($1,$2,$3,$4,$5,FALSE)`,
          [
            `tsk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            businessId,
            `Confirm price for "${qRes.matchedItem?.name || rIntent.subject}" asked by ${cleanPhone(jid) || jid}`,
            cleanPhone(jid),
            new Date().toISOString()
          ]
        );
      }

      await sendFn(businessId, jid, qRes.reply, { senderType: 'bot' });
      await repo.upsertContact(businessId, jid, {
        welcomedAt: contact.welcomed_at || new Date().toISOString(),
        menuShownAt: rIntent.intent === RESTAURANT_INTENTS.GENERAL_MENU_QUERY ? new Date().toISOString() : contact.menu_shown_at,
        lastAutoReplyAt: new Date().toISOString()
      });
      return { status: rIntent.intent.toLowerCase(), item: qRes.matchedItem?.name || null };
    }

    // 7c. Follow-up confirmation after asking price/availability ("Yes" / "Haan order karna hai")
    const lastQueried = conv.answers?.lastQueriedItem;
    if (lastQueried && (YES_WORDS.has(normalized) || /\b(order karna|ise order|book karna|order this)\b/.test(normalized))) {
      const liveItem = products.find(p => p.id === lastQueried.id) || products.find(p => normalizeText(p.name) === normalizeText(lastQueried.name));
      if (liveItem && isProductSellable(liveItem)) {
        const pendingItem = { id: liveItem.id, name: liveItem.name, unitPrice: Number(liveItem.price || 0) || 0 };
        await repo.upsertConversation(businessId, jid, {
          flowId: 'product_order',
          stepIndex: 0,
          answers: {
            state: RESTAURANT_STATES.QUANTITY,
            items: [],
            pendingItem
          },
          awaitingConfirmation: false
        });
        await sendFn(businessId, jid, `Zaroor! Aap kitne *${liveItem.name}* order karna chahenge?`, { senderType: 'bot' });
        return { status: 'item_order_started_from_query' };
      }
      if (liveItem && !isProductSellable(liveItem)) {
        await sendFn(businessId, jid, formatStockShortageReply(liveItem, 1, 0, getProductStock(liveItem) ?? 0), { senderType: 'bot' });
        return { status: 'item_out_of_stock' };
      }
    }

    // 7d. Multi-Item or Single Direct Item Selection (e.g. "Veg thali 150 aur Lassi", "Pizza chahiye", "2 Paneer Pizza")
    const multiIdle = parseMultiItemOrderText(text, products);
    if (multiIdle) {
      for (const entry of multiIdle) {
        const stock = getProductStock(entry.item);
        if (stock !== null && entry.quantity > stock) {
          await sendFn(businessId, jid, formatStockShortageReply(entry.item, entry.quantity, stock, stock), { senderType: 'bot' });
          return { status: 'stock_shortage_multi' };
        }
      }
      let cart = [];
      for (const entry of multiIdle) {
        cart = addOrIncrementCartItem(cart, entry.item, entry.quantity);
      }
      await repo.upsertConversation(businessId, jid, {
        flowId: 'product_order',
        stepIndex: 0,
        answers: {
          state: RESTAURANT_STATES.DELIVERY_OR_PICKUP,
          items: cart
        },
        awaitingConfirmation: false
      });
      const addedSummary = multiIdle.map(m => `${m.item.name} x ${m.quantity}`).join(', ');
      await sendFn(businessId, jid, buildAddMorePrompt(cart, { summaryText: addedSummary }, products), { senderType: 'bot' });
      await repo.upsertContact(businessId, jid, {
        welcomedAt: contact.welcomed_at || new Date().toISOString(),
        lastAutoReplyAt: new Date().toISOString()
      });
      return { status: 'multi_item_order_started' };
    }

    const idleInline = extractInlineQtyAndItem(text);
    const itemMatch = smartMatchMenuProduct(idleInline.qty ? idleInline.itemText : text, products);
    if (itemMatch.matchType === 'unavailable') {
      const stock = getProductStock(itemMatch.item);
      const unavailMsg = stock === 0
        ? formatStockShortageReply(itemMatch.item, idleInline.qty || 1, 0, 0)
        : `Maaf kijiye, *${itemMatch.item.name}* abhi available nahi hai. Kripya menu mein se koi aur item chunein.`;
      await sendFn(businessId, jid, unavailMsg, { senderType: 'bot' });
      return { status: 'item_unavailable' };
    }
    if (itemMatch.matchType === 'ambiguous') {
      const candidates = itemMatch.candidates.slice(0, 8);
      await repo.upsertConversation(businessId, jid, {
        answers: {
          ...(conv.answers || {}),
          pendingAmbiguous: {
            mode: 'order',
            candidates: candidates.map(c => ({
              id: c.id,
              name: c.name,
              price: c.price || '',
              description: c.description || ''
            }))
          }
        }
      });
      await sendFn(
        businessId,
        jid,
        formatAmbiguousPrompt(candidates, 'Ji batayiye, inmein se kaunsa item order karun?'),
        { senderType: 'bot' }
      );
      await repo.upsertContact(businessId, jid, { lastAutoReplyAt: new Date().toISOString() });
      return { status: 'item_ambiguous' };
    }
    if (itemMatch.matchType === 'exact') {
      const item = itemMatch.item;
      const inlineQty = idleInline.qty;
      const pendingItem = { id: item.id, name: item.name, unitPrice: Number(item.price || 0) || 0 };

      if (inlineQty) {
        const stock = getProductStock(item);
        if (stock !== null && inlineQty > stock) {
          await repo.upsertConversation(businessId, jid, {
            flowId: 'product_order',
            stepIndex: 0,
            answers: {
              state: RESTAURANT_STATES.QUANTITY,
              items: [],
              pendingItem,
              suggestedStockQty: stock
            },
            awaitingConfirmation: false
          });
          await sendFn(businessId, jid, formatStockShortageReply(item, inlineQty, stock, stock), { senderType: 'bot' });
          await repo.upsertContact(businessId, jid, {
            welcomedAt: contact.welcomed_at || new Date().toISOString(),
            lastAutoReplyAt: new Date().toISOString()
          });
          return { status: 'stock_shortage_inline' };
        }
        const cart = addOrIncrementCartItem([], pendingItem, inlineQty);
        await repo.upsertConversation(businessId, jid, {
          flowId: 'product_order',
          stepIndex: 0,
          answers: {
            state: RESTAURANT_STATES.DELIVERY_OR_PICKUP,
            items: cart
          },
          awaitingConfirmation: false
        });
        await sendFn(
          businessId,
          jid,
          buildAddMorePrompt(cart, { name: item.name, quantity: inlineQty, lineTotal: pendingItem.unitPrice * inlineQty }, products),
          { senderType: 'bot' }
        );
      } else {
        await repo.upsertConversation(businessId, jid, {
          flowId: 'product_order',
          stepIndex: 0,
          answers: {
            state: RESTAURANT_STATES.QUANTITY,
            items: [],
            pendingItem
          },
          awaitingConfirmation: false
        });
        await sendFn(businessId, jid, `Zaroor! Aap kitne *${item.name}* order karna chahenge?`, { senderType: 'bot' });
      }
      await repo.upsertContact(businessId, jid, {
        welcomedAt: contact.welcomed_at || new Date().toISOString(),
        lastAutoReplyAt: new Date().toISOString()
      });
      return { status: 'item_order_started' };
    }
    if (itemMatch.matchType === 'none' && !detectFlow(text, settings.businessType, modules)) {
      const altIdle = suggestAlternativesForMissingItem(idleInline.qty ? idleInline.itemText : text, [], products);
      if (altIdle.alternatives.length) {
        await repo.upsertConversation(businessId, jid, {
          answers: {
            ...(conv.answers || {}),
            pendingAmbiguous: {
              mode: 'order',
              candidates: altIdle.alternatives.map(c => ({ id: c.id, name: c.name, price: c.price || '', description: c.description || '' }))
            }
          }
        });
        await sendFn(
          businessId,
          jid,
          formatAmbiguousPrompt(
            altIdle.alternatives,
            `Maaf kijiye sir/ma'am, *${altIdle.missingName}* abhi hamare menu mein nahi hai. 😊\n\nLekin ${altIdle.label} mein ye items available hain:`
          ),
          { senderType: 'bot' }
        );
        await repo.upsertContact(businessId, jid, { lastAutoReplyAt: new Date().toISOString() });
        return { status: 'missing_item_alternatives_suggested' };
      }
    }
  }

  // 8. FLOW START DETECTION (APPOINTMENT, ORDER, BOOK, DEMO, VISIT)
  const detectedFlowId = detectFlow(text, settings.businessType, modules);
  if (detectedFlowId) {
    const flow = CONVERSATION_FLOWS[detectedFlowId];
    if (settings.businessType === 'restaurant' && detectedFlowId === 'product_order') {
      await repo.upsertConversation(businessId, jid, {
        flowId: 'product_order',
        stepIndex: 0,
        answers: { state: RESTAURANT_STATES.CUSTOMER_NAME, items: [] },
        awaitingConfirmation: false
      });
      await sendFn(businessId, jid, 'Bilkul! Sabse pehle apna naam batayiye. 😊', { senderType: 'bot' });
      await repo.upsertContact(businessId, jid, {
        welcomedAt: contact.welcomed_at || new Date().toISOString(),
        lastAutoReplyAt: new Date().toISOString()
      });
      return { status: 'flow_started', flowId: 'product_order' };
    }
    if (settings.businessType === 'restaurant' && detectedFlowId === 'hotel_booking') {
      await repo.upsertConversation(businessId, jid, {
        flowId: 'hotel_booking',
        stepIndex: 0,
        answers: {},
        awaitingConfirmation: false
      });
      await sendFn(businessId, jid, 'Zaroor! Table reservation ke liye sabse pehle apna naam batayiye. 😊', { senderType: 'bot' });
      await repo.upsertContact(businessId, jid, { lastAutoReplyAt: new Date().toISOString() });
      return { status: 'flow_started', flowId: 'hotel_booking' };
    }

    await repo.upsertConversation(businessId, jid, {
      flowId: detectedFlowId,
      stepIndex: 0,
      answers: {},
      awaitingConfirmation: false
    });
    const initialPrompt = detectedFlowId === 'clinic_appointment'
      ? ({
          hindi: 'कृपया मरीज़ का पूरा नाम बताएं।',
          hinglish: 'Kripya patient ka poora naam batayein.',
          benglish: 'Doya kore patient-er puro naam bolun.',
          english: 'Please share the patient full name.'
        }[lang] || flow.steps[0].question)
      : flow.steps[0].question;

    await sendFn(businessId, jid, applyBotIntro(initialPrompt, contact, settings, true), { senderType: 'bot' });
    await repo.upsertContact(businessId, jid, { lastAutoReplyAt: new Date().toISOString() });
    return { status: 'flow_started', flowId: detectedFlowId };
  }

  // 9. RATE LIST / PRICE QUERIES
  const rateListsRes = await db.query('SELECT * FROM rate_lists WHERE business_id = $1 ORDER BY category, name', [businessId]);
  const rateLists = rateListsRes.rows;
  if (modules.rate_lists !== false && /\b(rate|rates|price|pricing|charges|fees|fee|cost|kitna|kitne|koto)\b/i.test(text)) {
    const formatted = formatRateList(rateLists);
    if (formatted) {
      await sendFn(businessId, jid, applyBotIntro(formatted, contact, settings), { senderType: 'bot' });
      await repo.upsertContact(businessId, jid, { lastAutoReplyAt: new Date().toISOString() });
      return { status: 'rate_list_sent' };
    }
  }

  // 10. FAQ KNOWLEDGE BASE MATCHING (Rule-Based)
  const faqsRes = await db.query('SELECT * FROM faqs WHERE business_id = $1 AND active = TRUE', [businessId]);
  const faqs = faqsRes.rows;
  if (modules.faq !== false) {
    const matchedFaq = matchBestFaq(text, faqs, lang);
    if (matchedFaq) {
      await sendFn(businessId, jid, applyBotIntro(matchedFaq.answer, contact, settings), { senderType: 'bot' });
      await repo.upsertContact(businessId, jid, { lastAutoReplyAt: new Date().toISOString() });
      return { status: 'faq_matched', faqId: matchedFaq.id };
    }
  }

  // 11. AUTOMATION RULES (Welcome -> Greeting -> Keyword)
  const autoRes = await db.query('SELECT * FROM automations WHERE business_id = $1 AND enabled = TRUE ORDER BY priority ASC', [businessId]);
  const rules = autoRes.rows;
  let fallbackRule = null;

  for (const rule of rules) {
    if (rule.type === 'fallback') {
      fallbackRule = rule;
      continue;
    }
    if (rule.type === 'welcome' && !contact.welcomed_at) {
      const msg = `${rule.message}\n\n${mainMenuText(settings.businessType)}`;
      await sendFn(businessId, jid, applyBotIntro(msg, contact, settings), { senderType: 'bot' });
      await repo.upsertContact(businessId, jid, {
        welcomedAt: new Date().toISOString(),
        menuShownAt: new Date().toISOString(),
        lastAutoReplyAt: new Date().toISOString()
      });
      return { status: 'welcome_sent' };
    }
    if (rule.type === 'greeting') {
      const keys = Array.isArray(rule.keywords) && rule.keywords.length ? rule.keywords : ['hi', 'hello', 'hey'];
      if (isGreeting(text) || keys.some(k => normalized === normalizeText(k) || normalized.startsWith(normalizeText(k) + ' '))) {
        await sendFn(businessId, jid, applyBotIntro(rule.message, contact, settings), { senderType: 'bot' });
        await repo.upsertContact(businessId, jid, { lastAutoReplyAt: new Date().toISOString() });
        return { status: 'greeting_sent' };
      }
    }
    if (rule.type === 'keyword' && rule.keyword) {
      const kw = normalizeText(rule.keyword);
      const kwRegex = new RegExp(`(^|\\s)${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`);
      if (normalized === kw || kwRegex.test(normalized)) {
        await sendFn(businessId, jid, applyBotIntro(rule.message, contact, settings), { senderType: 'bot' });
        await repo.upsertContact(businessId, jid, { lastAutoReplyAt: new Date().toISOString() });
        return { status: 'keyword_matched', keyword: kw };
      }
    }
  }

  // 12. OPTIONAL AI ESCALATION (ONLY if enabled & normal rules couldn't handle!)
  if (modules.ai_escalation && settings.aiEnabled && settings.aiEscalationOnUnknown !== false) {
    const aiRes = await generateOptionalAiReply({
      business,
      settings,
      contact,
      userMessage: text,
      faqs,
      rateLists,
      products
    });
    if (aiRes.used && aiRes.reply) {
      await sendFn(businessId, jid, applyBotIntro(aiRes.reply, contact, settings), { senderType: 'bot' });
      await repo.upsertContact(businessId, jid, { lastAutoReplyAt: new Date().toISOString() });
      return { status: 'ai_replied', provider: aiRes.provider };
    }
  }

  // 13. POLITE FALLBACK & STAFF ESCALATION
  const isTinyReactionAck = !normalized || ['ok', 'okay', 'k', 'kk', 'thanks', 'thank you', 'thx', 'hmm', 'hm', 'accha', 'theek hai', 'thik hai'].includes(normalized);
  const recentlyAutoReplied = contact?.last_auto_reply_at && (Date.now() - new Date(contact.last_auto_reply_at).getTime() < 15 * 1000);
  if (!isTinyReactionAck || !recentlyAutoReplied) {
    if (settings.businessType === 'restaurant') {
      const restFallback = 'Maaf kijiye, main aapka message samajh nahi paaya. 😊\n\nMenu dekhne ke liye *MENU* likhein, order karne ke liye *ORDER* (ya item ka naam + rate) likhein, ya table booking ke liye *BOOK* likhein. Hamara staff bhi jald aapki madad karega.';
      await sendFn(businessId, jid, restFallback, { senderType: 'bot' });
    } else {
      const fallbackMsg = fallbackRule?.message || 'Thank you for your message. A staff member will review and reply shortly.';
      const fullReply = `${fallbackMsg}\n\n${mainMenuText(settings.businessType)}`;
      await sendFn(businessId, jid, applyBotIntro(fullReply, contact, settings), { senderType: 'bot' });
    }
    await repo.upsertContact(businessId, jid, {
      lastAutoReplyAt: new Date().toISOString()
    });
    return { status: 'fallback_sent' };
  }

  return { status: 'no_reply_throttled' };
}

module.exports = {
  mainMenuText,
  detectFlow,
  matchBestFaq,
  formatRateList,
  processCustomerMessage
};
