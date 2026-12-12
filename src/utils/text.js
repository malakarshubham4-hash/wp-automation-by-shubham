function nowISO() {
  return new Date().toISOString();
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function makeId(prefix = 'id') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeJid(input) {
  const raw = String(input || '').trim();
  if (!raw) throw new Error('Valid WhatsApp number is required');
  if (raw.includes('@')) return raw;
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 16) {
    throw new Error('Valid WhatsApp number is required');
  }
  return `${digits}@s.whatsapp.net`;
}

function isLidJid(jid = '') {
  return String(jid || '').trim().toLowerCase().endsWith('@lid');
}

function cleanPhone(jid = '') {
  const raw = String(jid || '').trim();
  if (isLidJid(raw)) return ''; // Never assume a WhatsApp LID is a verified mobile number
  return raw
    .replace(/@s\.whatsapp\.net$/i, '')
    .replace(/@c\.us$/i, '')
    .replace(/@g\.us$/i, '')
    .replace(/:\d+$/, '');
}

function shouldIgnoreJid(jid = '') {
  const normalized = String(jid || '').trim().toLowerCase();
  if (!normalized) return true;
  return (
    normalized === 'status@broadcast' ||
    normalized.endsWith('@g.us') ||
    normalized.endsWith('@newsletter') ||
    normalized.endsWith('@broadcast') ||
    normalized.endsWith('@bot') ||
    normalized.startsWith('broadcast')
  );
}

function extractMessageText(message = {}) {
  const m = message.message || {};
  const content =
    m.ephemeralMessage?.message ||
    m.viewOnceMessage?.message ||
    m.viewOnceMessageV2?.message ||
    m.documentWithCaptionMessage?.message ||
    m;
  return (
    content.conversation ||
    content.extendedTextMessage?.text ||
    content.imageMessage?.caption ||
    content.videoMessage?.caption ||
    content.buttonsResponseMessage?.selectedDisplayText ||
    content.buttonsResponseMessage?.selectedButtonId ||
    content.listResponseMessage?.title ||
    content.listResponseMessage?.singleSelectReply?.selectedRowId ||
    content.templateButtonReplyMessage?.selectedDisplayText ||
    content.templateButtonReplyMessage?.selectedId ||
    ''
  ).trim();
}

function normalizeText(text = '') {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeAscii(text = '') {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function fillTemplate(text, data = {}) {
  return String(text || '').replace(/{{\s*(\w+)\s*}}/g, (_, k) =>
    data[k] !== undefined && data[k] !== null ? String(data[k]) : ''
  );
}

function renderTemplate(text, contact = {}, settings = {}) {
  const business = settings?.businessName || 'Our Business';
  const botName = settings?.botName || 'BOT MAHARAJ Assistant';
  return String(text || '').replace(/{{\s*(\w+)\s*}}/g, (_, key) => {
    if (key === 'business') return business;
    if (key === 'botName') return botName;
    return contact[key] || contact.phone || '';
  });
}

function detectReplyLanguage(input = '') {
  const raw = String(input || '').trim();
  if (!raw) return null;

  // Devanagari script -> Hindi
  if (/[\u0900-\u097F]/.test(raw)) {
    return 'hindi';
  }

  const text = raw.toLowerCase();
  const words = text.match(/[a-z]+/g) || [];
  if (!words.length) return null;

  const markers = {
    benglish: [
      'ami', 'amar', 'amake', 'apni', 'apnar',
      'tomar', 'tomake', 'kemon', 'bhalo', 'valo',
      'korte', 'korbo', 'korben', 'korun',
      'lagbe', 'hobe', 'ache', 'achhe',
      'ajke', 'kalke', 'kothay', 'koto',
      'chai', 'dhonnobad', 'bolun', 'janan',
      'parbo', 'ekhane', 'okhane', 'daant', 'betha', 'rokto', 'shomoy', 'doya'
    ],
    hinglish: [
      'mujhe', 'mera', 'meri', 'mere',
      'aap', 'aapko', 'apka', 'tum', 'tumhara',
      'hai', 'hain', 'kya', 'kaise', 'kab',
      'kahan', 'chahiye', 'karna', 'karo', 'karein',
      'batao', 'bataiye', 'kal', 'aaj', 'abhi',
      'nahi', 'nahin', 'haan', 'theek', 'thik',
      'kitna', 'kitne', 'kyun', 'kyu',
      'kripya', 'dard', 'daant', 'samay', 'subah', 'shaam', 'baje'
    ],
    english: [
      'please', 'could', 'would', 'should',
      'want', 'need', 'looking', 'available',
      'tomorrow', 'today', 'thanks', 'thank',
      'where', 'when', 'what', 'how',
      'your', 'you', 'my', 'we', 'can',
      'help', 'morning', 'evening', 'book', 'appointment', 'cancel', 'reschedule'
    ]
  };

  const scores = {};
  for (const language of Object.keys(markers)) {
    scores[language] = words.filter(word => markers[language].includes(word)).length;
  }

  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  if (ranked[0][1] < 1) return null;
  if (ranked[0][1] === ranked[1][1]) return null;
  return ranked[0][0];
}

function isGreeting(text = '') {
  const clean = normalizeText(text);
  return [
    'hi', 'hello', 'hey', 'hii', 'hlo', 'namaste', 'namaskar',
    'good morning', 'good evening', 'good afternoon',
    'नमस्ते', 'हेलो', 'हाय'
  ].some(k => clean === k || clean.startsWith(k + ' '));
}

function parsePhoneText(input = '') {
  const digits = String(input || '').replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  return digits;
}

/**
 * Strict Indian mobile number validator:
 * Accepts:
 *  - 10-digit mobile starting with 6-9 (e.g. 9876543210)
 *  - +91 followed by 10-digit mobile starting with 6-9
 *  - 91 followed by 10-digit mobile starting with 6-9
 * Rejects alphabetic characters, 13-digit numbers, invalid prefixes (<6), and all-repeated digits (e.g. 9999999999).
 * Returns normalized "+91XXXXXXXXXX" or null.
 */
function parseIndianMobile(input = '') {
  const raw = String(input || '').trim();
  if (!raw) return null;
  // Reject if contains letters (other than optional leading none)
  if (/[a-zA-Z]/.test(raw)) return null;
  // Strip spaces, hyphens, parentheses
  const compact = raw.replace(/[\s\-()]/g, '');
  const m = compact.match(/^(?:\+91|91)?([6-9]\d{9})$/);
  if (!m) return null;
  const ten = m[1];
  // Reject obviously invalid repeated digits like 9999999999, 8888888888
  if (/^(\d)\1{9}$/.test(ten)) return null;
  // Reject 5+ consecutive repeating blocks like 00000 or 111111
  if (/^(\d{2})\1{4}$/.test(ten) && ten[0] === ten[1]) return null;
  return `+91${ten}`;
}

/**
 * Validates customer name, strictly rejecting greetings, menu queries, order words,
 * digits-only, and special characters. Allows multi-word names.
 */
function validateCustomerName(input = '') {
  let candidate = String(input || '').trim().replace(/\s+/g, ' ');
  candidate = candidate
    .replace(/^(?:my\s+name\s+is|myself\s+is|myself|i\s+am|i'm)\s+/i, '')
    .replace(/^(?:mera\s+naam|mera\s+nam|mera\s+name|amar\s+naam|amar\s+nam|amar\s+name|ami)\s+/i, '')
    .replace(/\s+(?:hai|hain|hoon|hu|is|ache|achi|achhi|bolchi)$/i, '')
    .replace(/[.,!?]+$/g, '')
    .trim();

  if (!candidate || candidate.length < 2 || candidate.length > 60) return null;
  if (/\d/.test(candidate)) return null;

  const letters = candidate.match(/[\p{L}]/gu) || [];
  if (letters.length < 2) return null;
  // Allow letters, spaces, dot, apostrophe, hyphen only
  if (!/^[\p{L}][\p{L}\s.'-]{1,59}$/u.test(candidate)) return null;

  const lower = normalizeText(candidate);
  const blockedPhrases = new Set([
    'hi', 'hello', 'hey', 'hii', 'hlo', 'helo', 'namaste', 'namaskar',
    'good morning', 'good afternoon', 'good evening', 'good night',
    'menu', 'menu batao', 'menu dikhao', 'menu bhejo', 'food list', 'food list bhejo',
    'price', 'price batao', 'price kya hai', 'kya available hai', 'available',
    'order', 'book', 'booking', 'appointment', 'delivery', 'pickup', 'self', 'takeaway',
    'yes', 'no', 'haan', 'han', 'nahi', 'nahin', 'ok', 'okay', 'cancel', 'stop', 'restart', 'reset',
    'test', 'testing', 'asdf', 'qwerty', 'abc', 'xyz'
  ]);
  if (blockedPhrases.has(lower)) return null;
  if (/\b(menu|batao|dikhao|bhejo|available|price|order|delivery|pickup)\b/.test(lower)) return null;

  return candidate;
}

function detectMedicalEmergency(input = '') {
  const text = String(input || '').toLowerCase();
  const patterns = [
    /\b(severe|unbearable|uncontrolled|heavy)\s+(bleeding|pain|swelling)\b/,
    /\b(chest pain|difficulty breathing|can't breathe|cannot breathe|trouble breathing|shortness of breath)\b/,
    /\b(swelling\s+(?:in|near|around|to)\s+(?:eye|neck|throat|face))\b/,
    /\b(facial swelling|jaw broken|broken jaw|knocked out tooth|avulsed|accident|trauma|unconscious|fainted|high fever)\b/,
    /\b(saans\s+lene|chhati\s+mein\s+dard|bahut\s+khoon|behosh|tez\s+bukhar)\b/,
    /\b(nishwas|buke\s+betha|onek\s+rokto)\b/,
    /(सांस|छाती में दर्द|बेहोश|तेज़ बुखार|अत्यधिक खून)/
  ];
  return patterns.some(rx => rx.test(text));
}

function csvEscape(value) {
  let str = String(value ?? '');
  // Prevent CSV formula injection when opening in Excel/Sheets
  if (/^[=+\-@]/.test(str)) {
    str = `'${str}`;
  }
  return '"' + str.replace(/"/g, '""') + '"';
}

module.exports = {
  nowISO,
  sleep,
  makeId,
  normalizeJid,
  isLidJid,
  cleanPhone,
  shouldIgnoreJid,
  extractMessageText,
  normalizeText,
  normalizeAscii,
  fillTemplate,
  renderTemplate,
  detectReplyLanguage,
  isGreeting,
  parsePhoneText,
  parseIndianMobile,
  validateCustomerName,
  detectMedicalEmergency,
  csvEscape
};
