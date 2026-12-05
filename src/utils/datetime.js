const DEFAULT_TZ = 'Asia/Kolkata';

const HINDI_KEYWORD_REPLACEMENTS = [
  ['आज', 'aaj'],
  ['कल', 'kal'],
  ['परसों', 'parso'],
  ['सुबह', 'subah'],
  ['दोपहर', 'dopahar'],
  ['शाम', 'shaam'],
  ['रात', 'raat'],
  ['बजे', 'baje'],
  ['सोमवार', 'monday'],
  ['मंगलवार', 'tuesday'],
  ['बुधवार', 'wednesday'],
  ['गुरुवार', 'thursday'],
  ['शुक्रवार', 'friday'],
  ['शनिवार', 'saturday'],
  ['रविवार', 'sunday'],
  ['तारीख', 'tarikh']
];

function preprocessDateTimeText(input = '') {
  let out = String(input || '').trim();
  for (const [hi, rom] of HINDI_KEYWORD_REPLACEMENTS) {
    out = out.replaceAll(hi, ` ${rom} `);
  }
  // Convert Devanagari numerals to ASCII
  out = out.replace(/[\u0966-\u096F]/g, d => String(d.charCodeAt(0) - 0x0966));
  return out.toLowerCase().replace(/[,]/g, ' ').replace(/\s+/g, ' ').trim();
}

function clinicTodayISO(timeZone = DEFAULT_TZ) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());

  const get = type => parts.find(p => p.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function clinicNowMinutes(timeZone = DEFAULT_TZ) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(new Date());
  const hh = Number(parts.find(p => p.type === 'hour')?.value || 0);
  const mm = Number(parts.find(p => p.type === 'minute')?.value || 0);
  return hh * 60 + mm;
}

function makeDateISO(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseDateText(input = '', timeZone = DEFAULT_TZ) {
  const t = preprocessDateTimeText(input);
  if (!t) return null;

  const today = clinicTodayISO(timeZone);
  const [yearNow, monthNow, dayNow] = today.split('-').map(Number);

  const monthNames = {
    jan: 1, january: 1,
    feb: 2, february: 2,
    mar: 3, march: 3,
    apr: 4, april: 4,
    may: 5,
    jun: 6, june: 6,
    jul: 7, july: 7,
    aug: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10,
    nov: 11, november: 11,
    dec: 12, december: 12
  };

  let candidate = null;

  if (['parso', 'purso', 'porshu', 'parshu', 'day after tomorrow'].includes(t)) {
    const dt = new Date(Date.UTC(yearNow, monthNow - 1, dayNow + 2));
    candidate = dt.toISOString().slice(0, 10);
  } else if (['kal', 'kl', 'kalke', 'tomorrow', 'tmrw', 'tommorow'].includes(t)) {
    const dt = new Date(Date.UTC(yearNow, monthNow - 1, dayNow + 1));
    candidate = dt.toISOString().slice(0, 10);
  } else if (['aaj', 'today', 'ajke'].includes(t)) {
    candidate = today;
  } else {
    const weekdayMatch = t.match(
      /^(?:(?:agle|aagle|agla|agli|next|this|coming|is|on|mujhe|mujhko|i want)\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:\s+(?:ko|on|chahiye|please|par|appointment|ke liye))*[?.!]*$/
    );
    if (weekdayMatch) {
      const weekdays = {
        sunday: 0, monday: 1, tuesday: 2,
        wednesday: 3, thursday: 4,
        friday: 5, saturday: 6
      };
      const dt = new Date(Date.UTC(yearNow, monthNow - 1, dayNow));
      let offset = (weekdays[weekdayMatch[1]] - dt.getUTCDay() + 7) % 7;
      if (offset === 0) offset = 7;
      dt.setUTCDate(dt.getUTCDate() + offset);
      candidate = dt.toISOString().slice(0, 10);
    }
  }

  // "5 tarik" / "5 tarikh"
  if (!candidate) {
    const m = t.match(/^(\d{1,2})\s*(?:tarik|tarikh)$/);
    if (m) {
      candidate = makeDateISO(yearNow, monthNow, Number(m[1]));
      if (candidate && candidate < today) {
        const nextMonth = monthNow === 12 ? 1 : monthNow + 1;
        const nextYear = monthNow === 12 ? yearNow + 1 : yearNow;
        candidate = makeDateISO(nextYear, nextMonth, Number(m[1]));
      }
    }
  }

  // "5 Nov" / "5 November 2026"
  if (!candidate) {
    const months = Object.keys(monthNames).sort((a, b) => b.length - a.length).join('|');
    const m = t.match(new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?\\s+(${months})(?:\\s+(\\d{4}))?$`));
    if (m) {
      const year = m[3] ? Number(m[3]) : yearNow;
      candidate = makeDateISO(year, monthNames[m[2]], Number(m[1]));
    }
  }

  // "DD/MM/YYYY" or "DD-MM-YYYY"
  if (!candidate) {
    const dmy = t.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
    if (dmy) {
      candidate = makeDateISO(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
    }
  }

  // "YYYY-MM-DD"
  if (!candidate) {
    const ymd = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (ymd) {
      candidate = makeDateISO(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
    }
  }

  if (!candidate || candidate < today) {
    return null;
  }

  return candidate;
}

/**
 * Top-level time parser (FIXED: previously had parseAppointmentDateTime nested inside it).
 * Returns normalized 24h string "HH:MM" or null if invalid or ambiguous.
 */
function parseTimeText(input = '') {
  const t = preprocessDateTimeText(input);
  if (!t) return null;

  const hasMorning = /\b(subah|subha|subhah|savera|savere|sawere|morning|shokal|sokal)\b/.test(t);
  const hasAfternoon = /\b(dopahar|dupehar|dupar|afternoon|noon|dupur)\b/.test(t);
  const hasEvening = /\b(shaam|sham|saam|evening|sondhe|sandhya)\b/.test(t);
  const hasNight = /\b(raat|rat|night)\b/.test(t);

  const periodCount = [hasMorning, hasAfternoon, hasEvening, hasNight].filter(Boolean).length;
  if (periodCount > 1) return null;

  const m = t.match(/\b(\d{1,2})(?:(?::|\.)(\d{1,2}))?\s*(am|pm)?\b/);
  if (!m) return null;

  let hour = Number(m[1]);
  const minute = m[2] === undefined ? 0 : Number(m[2]);
  const ap = m[3];

  if (minute < 0 || minute > 59) return null;

  if (ap) {
    if (hour < 1 || hour > 12) return null;
    if (ap === 'pm' && hour !== 12) hour += 12;
    if (ap === 'am' && hour === 12) hour = 0;
  } else if (hasMorning) {
    if (hour === 12) hour = 0;
    else if (hour < 1 || hour > 11) return null;
  } else if (hasAfternoon) {
    if (hour >= 1 && hour <= 5) hour += 12;
    else if (hour !== 12 && (hour < 12 || hour > 16)) return null;
  } else if (hasEvening || hasNight) {
    if (hour >= 1 && hour <= 11) hour += 12;
    if (hasNight && hour === 12) hour = 0;
  } else {
    if (hour > 23) return null;
    const hasBaje = /\b(baje|bajey|baj|bajta|bajti|o'clock|oclock)\b/.test(t);
    const hasSeparator = /\d{1,2}[:.]\d{2}/.test(t);
    // "5 baje" or bare "5" without AM/PM/period is ambiguous
    if (hasBaje && hour >= 1 && hour <= 12) return null;
    if (!hasSeparator && hour >= 1 && hour <= 12) return null;
    // Also "05:00" without AM/PM could be 24h 05:00 (5 AM) vs 5 PM, allow >= 13:00 or explicit 00-23 with colon?
    // Keep 24h HH:MM valid for 00:00-23:59 when colon is present (e.g. 14:30), but reject ambiguous 1-12 without AM/PM if < 7 AM
    if (hasSeparator && hour >= 1 && hour <= 7) return null;
  }

  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/**
 * Extracts combined date + time + period from natural sentences like:
 * "kal subah 11 baje" or "15/12/2026 at 4:00 PM"
 */
function parseAppointmentDateTime(input = '', timeZone = DEFAULT_TZ) {
  const raw = preprocessDateTimeText(input);
  if (!raw) {
    return {
      date: null,
      time: null,
      hasClock: false,
      ambiguousTime: false,
      period: null
    };
  }

  const dateWords =
    /\b(?:day after tomorrow|tomorrow|tmrw|today|aaj|ajke|kalke|kal|kl|parso|purso|porshu|parshu|monday|tuesday|wednesday|thursday|friday|saturday|sunday|next|agle|aagle|agla|agli|this|coming)\b/g;

  const monthWords =
    'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';

  const timeText = raw
    .replace(/\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/g, ' ')
    .replace(/\b\d{4}-\d{1,2}-\d{1,2}\b/g, ' ')
    .replace(new RegExp(`\\b\\d{1,2}\\s+(?:${monthWords})(?:\\s+\\d{4})?\\b`, 'g'), ' ')
    .replace(dateWords, ' ')
    .replace(/\bko\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const morning = /\b(subah|subha|subhah|savera|savere|sawere|morning|shokal|sokal)\b/.test(raw);
  const afternoon = /\b(dopahar|dupehar|dupar|afternoon|noon|dupur)\b/.test(raw);
  const evening = /\b(shaam|sham|saam|evening|raat|rat|night|sondhe|sandhya)\b/.test(raw);

  const period = morning ? 'morning'
    : afternoon ? 'afternoon'
    : evening ? 'evening'
    : null;

  const hasClock =
    /\b\d{1,2}(?::\d{2})?\s*(?:am|pm|baje|bajey|baj|bajta|bajti|o'clock)\b/.test(timeText) ||
    /\b(?:at|subah|subha|morning|shaam|sham|evening|dopahar|afternoon|raat|night)\s+\d{1,2}(?::\d{2})?\b/.test(timeText) ||
    /\b\d{1,2}:\d{2}\b/.test(timeText);

  const time = hasClock ? parseTimeText(timeText) : null;

  const dateText = raw
    .replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm|baje|bajey|baj|bajta|bajti|o'clock|oclock)\b/g, ' ')
    .replace(/\b(?:subah|subha|subhah|savera|savere|sawere|morning|shokal|sokal|dopahar|dupehar|dupar|afternoon|noon|dupur|shaam|sham|saam|evening|raat|rat|night|sondhe)\s+(?:at\s+)?\d{1,2}(?::\d{2})?\b/g, ' ')
    .replace(/\bat\s+\d{1,2}(?::\d{2})?\b/g, ' ')
    .replace(/\b(subah|subha|subhah|savera|savere|sawere|morning|shokal|sokal|dopahar|dupehar|dupar|afternoon|noon|dupur|shaam|sham|saam|evening|raat|rat|night|sondhe|baje|bajey|baj|bajta|bajti|o'clock|oclock|am|pm)\b/g, ' ')
    .replace(/\b(at|ko|chahiye|please|mujhe|mujhko|appointment|ke liye)\b/g, ' ')
    .replace(/[,.!?]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    date: parseDateText(dateText, timeZone),
    time,
    hasClock,
    ambiguousTime: hasClock && !time,
    period
  };
}

function normalizeSlot(slot = '') {
  const p = parseTimeText(slot);
  return p || String(slot || '').trim().toLowerCase();
}

function formatTimeDisplay(hhmm = '') {
  const m = String(hhmm).match(/^(\d{2}):(\d{2})$/);
  if (!m) return hhmm;
  const h = Number(m[1]);
  const min = m[2];
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${min} ${suffix}`;
}

function timeToMinutes(slot = '') {
  const norm = parseTimeText(slot);
  if (!norm) return null;
  const [h, m] = norm.split(':').map(Number);
  return h * 60 + m;
}

/**
 * Returns valid available slots for the SELECTED dateISO (not just today!).
 * Automatically chooses weekday vs weekend schedule for dateISO and filters out past times if dateISO is today.
 */
function slotsForDate(settings = {}, dateISO = null, bookedTimes = []) {
  const tz = settings?.timezone || DEFAULT_TZ;
  const today = clinicTodayISO(tz);
  const targetDate = dateISO || today;

  const dt = new Date(`${targetDate}T12:00:00Z`);
  const dayOfWeek = dt.getUTCDay(); // 0=Sun, 6=Sat
  const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

  const weekend = Array.isArray(settings?.availableSlotsWeekend) ? settings.availableSlotsWeekend : [];
  const weekday = Array.isArray(settings?.availableSlotsWeekday) ? settings.availableSlotsWeekday : [];
  const fallback = Array.isArray(settings?.availableSlots) ? settings.availableSlots : [];
  const hardDefault = ['10:00 AM', '11:00 AM', '12:00 PM', '2:00 PM', '4:00 PM', '6:00 PM'];

  let slots = [];
  if (isWeekend && weekend.length) slots = weekend;
  else if (!isWeekend && weekday.length) slots = weekday;
  else if (fallback.length) slots = fallback;
  else slots = hardDefault;

  const bookedNormalized = new Set(bookedTimes.map(normalizeSlot));
  const nowMin = targetDate === today ? clinicNowMinutes(tz) : -1;

  return slots.filter(slot => {
    const norm = normalizeSlot(slot);
    if (bookedNormalized.has(norm)) return false;
    if (targetDate === today) {
      const mins = timeToMinutes(slot);
      if (mins !== null && mins <= nowMin + 15) return false;
    }
    return true;
  });
}

function todaySlots(settings = {}) {
  return slotsForDate(settings, clinicTodayISO(settings?.timezone || DEFAULT_TZ), []);
}

function formatDateLabel(dateISO, timeZone = DEFAULT_TZ) {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone
    }).format(new Date(`${dateISO}T12:00:00+05:30`));
  } catch {
    return dateISO;
  }
}

module.exports = {
  DEFAULT_TZ,
  clinicTodayISO,
  clinicNowMinutes,
  makeDateISO,
  parseDateText,
  parseTimeText,
  parseAppointmentDateTime,
  normalizeSlot,
  formatTimeDisplay,
  timeToMinutes,
  slotsForDate,
  todaySlots,
  formatDateLabel
};
