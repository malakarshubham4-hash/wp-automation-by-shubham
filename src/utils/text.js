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

function cleanPhone(jid = '') {
  return String(jid || '')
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
  detectMedicalEmergency,
  csvEscape
};
