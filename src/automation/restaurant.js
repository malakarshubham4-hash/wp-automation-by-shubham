const db = require('../db/client');
const repo = require('../db/repositories');
const {
  parseDateText,
  parseTimeText,
  slotsForDate,
  formatDateLabel,
  normalizeSlot,
  formatTimeDisplay
} = require('../utils/datetime');
const {
  normalizeText,
  parsePhoneText,
  parseIndianMobile,
  validateCustomerName,
  cleanPhone
} = require('../utils/text');
const { YES_WORDS, NO_WORDS } = require('./dental');

const RESTAURANT_STATES = {
  GREETING: 'GREETING',
  CUSTOMER_NAME: 'CUSTOMER_NAME',
  MENU_SELECTION: 'MENU_SELECTION',
  QUANTITY: 'QUANTITY',
  DELIVERY_OR_PICKUP: 'DELIVERY_OR_PICKUP',
  DELIVERY_ADDRESS: 'DELIVERY_ADDRESS',
  CONTACT_NUMBER: 'CONTACT_NUMBER',
  ORDER_REVIEW: 'ORDER_REVIEW',
  CUSTOMER_CONFIRMATION: 'CUSTOMER_CONFIRMATION',
  STAFF_APPROVAL: 'STAFF_APPROVAL',
  ORDER_COMPLETED: 'ORDER_COMPLETED',
  ORDER_CANCELLED: 'ORDER_CANCELLED'
};

const MAX_ITEM_QTY = 50;

const RESTAURANT_INTENTS = {
  ITEM_PRICE_QUERY: 'ITEM_PRICE_QUERY',
  ITEM_AVAILABILITY_QUERY: 'ITEM_AVAILABILITY_QUERY',
  ITEM_INFORMATION_QUERY: 'ITEM_INFORMATION_QUERY',
  GENERAL_MENU_QUERY: 'GENERAL_MENU_QUERY'
};

const QUERY_STOP_WORDS = new Set([
  'price', 'prices', 'rate', 'rates', 'cost', 'charge', 'charges', 'daam', 'dam', 'mrp',
  'kitna', 'kitne', 'kitni', 'koto', 'kya', 'ka', 'ki', 'ke', 'ko', 'hai', 'hain', 'ho',
  'batao', 'bataiye', 'bataye', 'dikhao', 'bhejo', 'bolun', 'boliye', 'send', 'show', 'tell', 'give',
  'available', 'availability', 'milega', 'milegi', 'mil', 'jayega', 'stock', 'in',
  'mein', 'me', 'main', 'andar', 'hota', 'hoti', 'hote', 'dalta', 'padta', 'ingredients',
  'size', 'details', 'detail', 'info', 'information', 'description', 'about', 'dish', 'item',
  'is', 'ye', 'yeh', 'woh', 'wo', 'iska', 'iski', 'iske', 'us', 'unka', 'kaunsa', 'kaisa', 'kaisi',
  'please', 'plz', 'pls', 'ji', 'sir', 'madam', 'bhai', 'bro', 'aap', 'aapke', 'yahan', 'par',
  'menu', 'food', 'list', 'chahiye', 'order', 'karna', 'mujhe', 'ek', 'for', 'of', 'the', 'a', 'an', 'what', 'how', 'much',
  'bhi', 'dena', 'dedo', 'laao', 'lao', 'lena', 'mangwana', 'kardo', 'rakhna', 'karwa', 'do'
]);

function levenshtein(a = '', b = '') {
  const s = String(a);
  const t = String(b);
  const m = s.length;
  const n = t.length;
  if (!m) return n;
  if (!n) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[m][n];
}

function extractProductQuerySubject(text = '') {
  const clean = normalizeText(text);
  if (!clean) return '';
  const tokens = clean.split(' ').filter(tok => tok && !QUERY_STOP_WORDS.has(tok) && !/^\d+$/.test(tok));
  return tokens.join(' ').trim();
}

function isGeneralMenuPhrase(clean = '') {
  const exactPhrases = [
    'menu', 'menu batao', 'menu dikhao', 'menu bhejo', 'menu list', 'food menu',
    'food list', 'food list bhejo', 'kya available hai', 'kya kya hai', 'aaj kya hai',
    'price kya hai', 'price list', 'rates', 'rate list', 'items batao', 'show menu',
    'send menu', 'available items', 'full menu', 'complete menu'
  ];
  if (exactPhrases.includes(clean)) return true;
  if (/^(?:please\s+)?(?:send|show|share)?\s*(?:the\s+|aapka\s+|hamara\s+)?(?:full\s+|complete\s+)?menu(?:\s+(?:batao|dikhao|bhejo|do|list|please))?$/.test(clean)) {
    return true;
  }
  return false;
}

/**
 * Priority-ordered Restaurant Intent Detector:
 * 1. ITEM_PRICE_QUERY
 * 2. ITEM_AVAILABILITY_QUERY
 * 3. ITEM_INFORMATION_QUERY
 * 4. GENERAL_MENU_QUERY
 */
function detectRestaurantIntent(text = '') {
  const clean = normalizeText(text);
  if (!clean) return null;

  const subject = extractProductQuerySubject(text);
  const hasPronounRef = /\b(is item|ye item|yeh item|is dish|ye dish|this item|iska|iski)\b/.test(clean);

  const hasPriceSignal = /\b(price|rate|rates|cost|charge|charges|kitna|kitne|kitni|koto|daam|dam|mrp)\b/.test(clean);
  const hasAvailSignal = /\b(available|availability|milega|milegi|mil jayega|hai kya|stock)\b/.test(clean);
  const hasInfoSignal = /\b(mein kya hota|kya hota hai|kya dalta|ingredients|size kya|details|detail|description|info|information|kaisa hota|veg hai)\b/.test(clean);
  const hasMenuSignal = /\b(menu|food list|rate list|price list|available items|kya kya hai)\b/.test(clean);

  // 1. Specific Item Price Query MUST take priority over general menu!
  if (hasPriceSignal && (subject.length >= 2 || hasPronounRef) && !/\b(menu|rate list|price list)\b/.test(clean)) {
    return { intent: RESTAURANT_INTENTS.ITEM_PRICE_QUERY, subject, usesContextRef: hasPronounRef && !subject };
  }

  // 2. Specific Item Availability Query
  if (hasAvailSignal && (subject.length >= 2 || hasPronounRef) && !/\bkya available hai\b/.test(clean)) {
    return { intent: RESTAURANT_INTENTS.ITEM_AVAILABILITY_QUERY, subject, usesContextRef: hasPronounRef && !subject };
  }

  // 3. Specific Item Information Query
  if (hasInfoSignal && (subject.length >= 2 || hasPronounRef)) {
    return { intent: RESTAURANT_INTENTS.ITEM_INFORMATION_QUERY, subject, usesContextRef: hasPronounRef && !subject };
  }

  // 4. General Menu Request
  if (isGeneralMenuPhrase(clean) || (hasMenuSignal && !subject)) {
    return { intent: RESTAURANT_INTENTS.GENERAL_MENU_QUERY, subject: '', usesContextRef: false };
  }

  return null;
}

function isMenuQuery(text = '') {
  const detected = detectRestaurantIntent(text);
  return detected?.intent === RESTAURANT_INTENTS.GENERAL_MENU_QUERY;
}

function getProductStock(item = {}) {
  const raw = item?.stock_qty;
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

function isProductSellable(item = {}) {
  if (!item || item.available === false) return false;
  const stock = getProductStock(item);
  return stock === null || stock > 0;
}

function getCartQtyForItem(cartItems = [], item = {}) {
  if (!Array.isArray(cartItems) || !cartItems.length) return 0;
  return cartItems.reduce((sum, ci) => {
    const same = (ci.id && item.id)
      ? ci.id === item.id
      : normalizeText(ci.name) === normalizeText(item.name) && Number(ci.unitPrice || 0) === Number(item.price || item.unitPrice || 0);
    return same ? sum + (Number(ci.quantity || 0) || 0) : sum;
  }, 0);
}

function getRemainingStockForCart(item = {}, cartItems = []) {
  const total = getProductStock(item);
  if (total === null) return null;
  const inCart = getCartQtyForItem(cartItems, item);
  return Math.max(0, total - inCart);
}

function formatStockShortageReply(item = {}, requestedQty = 0, remainingStock = 0, totalStock = 0) {
  if (totalStock <= 0) {
    return `Maaf kijiye sir/ma'am, *${item.name}* abhi out of stock ho gaya hai (stock khatam hai). 😊 Kya aap iske badle koi aur dish try karna chahenge?`;
  }
  if (remainingStock <= 0) {
    return `Maaf kijiye sir/ma'am, *${item.name}* ke kul *${totalStock}* hi stock mein hain aur aapne saare already cart mein add kar liye hain. 😊\n\nAap koi aur item add kar sakte hain, ya *Final* bolkar order aage badha sakte hain.`;
  }
  const inCart = Math.max(0, totalStock - remainingStock);
  if (inCart > 0) {
    return `Maaf kijiye sir/ma'am, *${item.name}* ke total sirf *${totalStock}* stock mein hain (aapne *${inCart}* pehle hi add kiye hain, isliye ab sirf *${remainingStock}* aur available hain). 🙏\n\nKya main *${remainingStock}* aur add kar doon, ya *1 se ${remainingStock}* ke beech quantity batayein? 😊`;
  }
  return `Maaf kijiye sir/ma'am, *${item.name}* ka abhi sirf *${remainingStock}* stock mein available hai — hum ${requestedQty} nahi de payenge. 🙏\n\nKya main *${remainingStock}* add kar doon, ya aap *1 se ${remainingStock}* ke beech quantity batayein? 😊`;
}

function formatRestaurantMenu(products = [], options = {}) {
  const available = (products || []).filter(isProductSellable);
  if (!available.length) {
    return 'Maaf kijiye, abhi menu update ho raha hai. Hamare staff se aaj ke available items pooch sakte hain.';
  }

  const lines = [];
  if (options.header) {
    lines.push(options.header);
  } else {
    lines.push('Bilkul! 😊 Ye hamara available menu hai:');
  }
  lines.push('');

  let idx = 1;
  const byCategory = new Map();
  for (const p of available) {
    const cat = p.category || 'Menu';
    if (!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat).push(p);
  }

  for (const [cat, items] of byCategory.entries()) {
    if (byCategory.size > 1 || cat !== 'General') {
      lines.push(`*${cat}*`);
    }
    for (const item of items) {
      const vegTag = item.veg_type === 'veg' ? ' [Veg]' : item.veg_type === 'non-veg' ? ' [Non-Veg]' : '';
      const priceTag = item.price ? ` – ₹${item.price}` : '';
      const stock = getProductStock(item);
      const stockTag = stock !== null && stock <= 5 ? ` [Sirf ${stock} bache]` : '';
      const offerTag = item.special_offer ? ` (${item.special_offer})` : '';
      const desc = item.description ? `\n   _${item.description}_` : '';
      lines.push(`${idx}. ${item.name}${vegTag}${priceTag}${stockTag}${offerTag}${desc}`);
      idx++;
    }
    lines.push('');
  }

  lines.push('Aap kya order karna chahenge?');
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function getOrderedAvailableProducts(products = []) {
  return (products || []).filter(isProductSellable);
}

function getProductNamesAndAliases(product = {}) {
  const names = [String(product.name || '').trim()];
  if (Array.isArray(product.aliases)) {
    for (const a of product.aliases) {
      if (String(a || '').trim()) names.push(String(a).trim());
    }
  }
  return names.map(normalizeText).filter(Boolean);
}

function fuzzyMatchScore(query = '', candidate = '') {
  if (!query || !candidate) return 0;
  if (query === candidate) return 1.0;

  const qTokens = query.split(' ').filter(t => t.length >= 2);
  const cTokens = candidate.split(' ').filter(t => t.length >= 2);
  if (!qTokens.length || !cTokens.length) return 0;

  // Check if all query tokens match or fuzzy-match candidate tokens
  let matchedTokens = 0;
  let totalSim = 0;
  for (const qt of qTokens) {
    let bestTokSim = 0;
    for (const ct of cTokens) {
      if (ct === qt) {
        bestTokSim = 1;
        break;
      }
      if (ct.includes(qt) || qt.includes(ct)) {
        bestTokSim = Math.max(bestTokSim, 0.88);
        continue;
      }
      const dist = levenshtein(qt, ct);
      const maxLen = Math.max(qt.length, ct.length);
      const allowedDist = maxLen <= 4 ? 1 : 2;
      if (dist <= allowedDist) {
        bestTokSim = Math.max(bestTokSim, 1 - dist / maxLen);
      }
    }
    if (bestTokSim >= 0.72) {
      matchedTokens++;
      totalSim += bestTokSim;
    }
  }

  if (matchedTokens === qTokens.length) {
    const coverageBonus = cTokens.length === qTokens.length ? 0.1 : 0;
    return Math.min(0.99, (totalSim / qTokens.length) * 0.9 + coverageBonus);
  }

  // Whole-string edit distance for single-phrase minor typos
  const fullDist = levenshtein(query, candidate);
  const fullLen = Math.max(query.length, candidate.length);
  const fullSim = 1 - fullDist / fullLen;
  if (fullSim >= 0.78) return fullSim;

  return 0;
}

function formatAmbiguousItemList(candidates = []) {
  const counts = new Map();
  for (const c of candidates) {
    const k = normalizeText(c.name);
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  return candidates.slice(0, 8).map((c, i) => {
    const k = normalizeText(c.name);
    const hasDesc = c.description && String(c.description).trim().length > 0 && String(c.description).trim().length <= 40;
    const descTag = (counts.get(k) > 1 || hasDesc) && c.description && String(c.description).trim().length <= 40
      ? ` (${String(c.description).trim()})`
      : '';
    const priceTag = hasValidPrice(c) ? ` – ₹${c.price}` : '';
    return `${i + 1}. ${c.name}${descTag}${priceTag}`;
  }).join('\n');
}

function formatAmbiguousPrompt(candidates = [], header = 'Ji batayiye, inmein se kaunsa chahiye?') {
  const sliced = (candidates || []).slice(0, 8);
  const list = formatAmbiguousItemList(sliced);
  const priced = sliced.filter(hasValidPrice);
  const samplePrice = priced.length ? priced[priced.length - 1].price : null;
  const optExample = sliced.length >= 2 ? '*1*, *2*' : '*1*';
  const rateHint = samplePrice ? `, *${samplePrice} wala*` : '';
  return `${header}\n\n${list}\n\nAap bas ${optExample}${rateHint} ya item ka naam likh dein. 😊`;
}

function disambiguateCandidates(candidates = [], rawInput = '') {
  if (!Array.isArray(candidates) || candidates.length <= 1) return null;
  const clean = normalizeText(rawInput);
  if (!clean) return null;

  // 1. Check explicit price mention (e.g. "150", "150 wala", "veg thali 150", "rs 170")
  const numTokens = clean.match(/\b(\d{2,5})\b/g) || [];
  for (const numStr of numTokens) {
    const numVal = Number(numStr);
    const priceMatches = candidates.filter(c => {
      const p = Number(String(c.price || '').trim());
      return !Number.isNaN(p) && p > 0 && p === numVal;
    });
    if (priceMatches.length === 1) {
      return priceMatches[0];
    }
  }

  // 2. Check distinguishing words across name, description, special_offer, and aliases
  const extraTokens = clean
    .split(' ')
    .filter(t => t.length >= 2 && !QUERY_STOP_WORDS.has(t) && !new Set(['wala', 'wali', 'rs', 'rupees']).has(t));
  if (!extraTokens.length) return null;

  const scores = candidates.map(c => {
    const haystack = normalizeText(
      [c.name, c.description, c.special_offer, c.price, ...(Array.isArray(c.aliases) ? c.aliases : [])]
        .filter(Boolean)
        .join(' ')
    );
    const hTokens = new Set(haystack.split(' ').filter(Boolean));
    let hit = 0;
    for (const tok of extraTokens) {
      if (hTokens.has(tok) || haystack.includes(tok)) hit++;
    }
    return { item: c, hit };
  });

  const bestHit = Math.max(...scores.map(s => s.hit));
  if (bestHit <= 0) return null;
  const winners = scores.filter(s => s.hit === bestHit);
  if (winners.length === 1) {
    return winners[0].item;
  }
  return null;
}

function resolveAmbiguousChoice(input = '', savedCandidates = [], allProducts = []) {
  const clean = normalizeText(input);
  if (!clean || !Array.isArray(savedCandidates) || !savedCandidates.length) {
    return { matched: false, item: null, candidates: [] };
  }

  // Re-hydrate against live DB products while preserving exact shown order
  const byId = new Map((allProducts || []).map(p => [p.id, p]));
  const candidates = savedCandidates
    .map(c => byId.get(c.id) || c)
    .filter(Boolean);

  if (!candidates.length) return { matched: false, item: null, candidates: [] };

  // 1. Numeric option choice: "1", "2", "option 1", "1st", "first", "pahla"
  const ordMap = { first: 1, '1st': 1, pahla: 1, pehla: 1, pehle: 1, second: 2, '2nd': 2, doosra: 2, dusra: 2, third: 3, '3rd': 3, teesra: 3, tisra: 3 };
  if (ordMap[clean] && ordMap[clean] <= candidates.length) {
    const picked = candidates[ordMap[clean] - 1];
    return { matched: true, unavailable: !isProductSellable(picked), item: picked, candidates };
  }
  const optMatch = clean.match(/^(?:option|number|no|num|item|choice)?\s*(\d{1,2})\s*(?:st|nd|rd|th|wala|wali|number|option)?$/);
  if (optMatch) {
    const idx = parseInt(optMatch[1], 10);
    if (idx >= 1 && idx <= candidates.length) {
      const picked = candidates[idx - 1];
      return { matched: true, unavailable: !isProductSellable(picked), item: picked, candidates };
    }
    // Check if the number actually matches a configured price (e.g. customer wrote "150" without "wala")
  }

  // 2. Price or distinguishing description/name token match (e.g. "150", "150 wala", "parcel", "veg thali 150")
  const picked = disambiguateCandidates(candidates, clean);
  if (picked) {
    return { matched: true, unavailable: !isProductSellable(picked), item: picked, candidates };
  }

  return { matched: false, item: null, candidates };
}

/**
 * Smart product matching across ALL configured products (both active & inactive).
 * Supports exact names, aliases, word-order variations ("paneer butter" vs "butter paneer"),
 * safe fuzzy typo matching, price/variant disambiguation, ambiguity clarification, and inactive status.
 */
function smartMatchMenuProduct(input = '', allProducts = [], options = {}) {
  const clean = normalizeText(input);
  if (!clean) return { matchType: 'none', item: null, candidates: [] };

  const list = allProducts || [];

  // 1. Numeric menu index (only when not a query sentence; supports single-digit "1", "2", etc.)
  if (/^\d+$/.test(clean) && !options.disableNumeric) {
    const available = getOrderedAvailableProducts(list);
    const idx = parseInt(clean, 10) - 1;
    if (idx >= 0 && idx < available.length) {
      return { matchType: 'exact', item: available[idx], candidates: [available[idx]] };
    }
  }

  const subject = options.subject !== undefined ? normalizeText(options.subject) : extractProductQuerySubject(clean);
  const query = subject || clean;
  if (!query || query.length < 2) return { matchType: 'none', item: null, candidates: [] };

  // 2. Exact match on name or alias (prefer active if duplicate names exist)
  const exactMatches = [];
  for (const p of list) {
    const forms = getProductNamesAndAliases(p);
    if (forms.some(f => f === clean || f === query)) {
      exactMatches.push(p);
    }
  }
  if (exactMatches.length === 1) {
    const item = exactMatches[0];
    return { matchType: isProductSellable(item) ? 'exact' : 'unavailable', item, candidates: [item] };
  }
  if (exactMatches.length > 1) {
    const activeExact = exactMatches.filter(isProductSellable);
    const pool = activeExact.length ? activeExact : exactMatches;
    if (pool.length === 1) {
      return { matchType: isProductSellable(pool[0]) ? 'exact' : 'unavailable', item: pool[0], candidates: [pool[0]] };
    }
    const picked = disambiguateCandidates(pool, clean);
    if (picked) {
      return { matchType: isProductSellable(picked) ? 'exact' : 'unavailable', item: picked, candidates: [picked] };
    }
    return { matchType: 'ambiguous', item: null, candidates: pool };
  }

  // 3. Token-subset & safe fuzzy matching across all products
  const scored = [];
  for (const p of list) {
    const forms = getProductNamesAndAliases(p);
    let bestScore = 0;
    for (const f of forms) {
      bestScore = Math.max(bestScore, fuzzyMatchScore(query, f));
    }
    if (bestScore >= 0.72) {
      scored.push({ product: p, score: bestScore });
    }
  }

  if (!scored.length) {
    return { matchType: 'none', item: null, candidates: [] };
  }

  scored.sort((a, b) => b.score - a.score);
  const topScore = scored[0].score;
  // Keep close candidates within 0.08 of top score to detect genuine ambiguity safely
  const close = scored.filter(s => topScore - s.score <= 0.08 && s.score >= 0.72);

  if (close.length === 1) {
    const item = close[0].product;
    return {
      matchType: isProductSellable(item) ? 'exact' : 'unavailable',
      item,
      candidates: [item]
    };
  }

  // If multiple candidates match, first check if price or description variant in input already resolves it!
  const activeClose = close.map(c => c.product).filter(isProductSellable);
  const allClose = close.map(c => c.product);
  const pool = activeClose.length > 1 ? activeClose : allClose;
  if (allClose.length > 1) {
    const picked = disambiguateCandidates(pool, clean);
    if (picked) {
      return { matchType: isProductSellable(picked) ? 'exact' : 'unavailable', item: picked, candidates: [picked] };
    }
    return { matchType: 'ambiguous', item: null, candidates: pool };
  }

  return { matchType: 'none', item: null, candidates: [] };
}

/**
 * Backward-compatible wrapper used by order item selection
 */
function matchMenuProduct(input = '', allProducts = []) {
  return smartMatchMenuProduct(input, allProducts);
}

function hasValidPrice(item = {}) {
  const raw = String(item?.price ?? '').trim();
  if (!raw) return false;
  const num = Number(raw);
  return !Number.isNaN(num) && num > 0;
}

function buildProductQueryReply({ intent, subject, usesContextRef, products = [], conv = null, overrideItem = null }) {
  if (intent === RESTAURANT_INTENTS.GENERAL_MENU_QUERY) {
    return { reply: formatRestaurantMenu(products), matchedItem: null, intent };
  }

  let matched;
  if (overrideItem) {
    matched = {
      matchType: overrideItem.available === false ? 'unavailable' : 'exact',
      item: overrideItem,
      candidates: [overrideItem]
    };
  } else {
    let effectiveSubject = subject;
    if (usesContextRef && conv?.answers?.lastQueriedItem?.name) {
      effectiveSubject = conv.answers.lastQueriedItem.name;
    } else if (usesContextRef && conv?.answers?.pendingItem?.name) {
      effectiveSubject = conv.answers.pendingItem.name;
    }

    matched = effectiveSubject
      ? smartMatchMenuProduct(effectiveSubject, products, { subject: effectiveSubject, disableNumeric: true })
      : { matchType: 'none', item: null, candidates: [] };
  }

  if (matched.matchType === 'ambiguous') {
    const candidates = matched.candidates.slice(0, 8);
    return {
      reply: formatAmbiguousPrompt(candidates, 'Ji, inmein se kis item ke baare mein pooch rahe hain?'),
      matchedItem: null,
      intent,
      ambiguous: true,
      candidates
    };
  }

  if (matched.matchType === 'none' || !matched.item) {
    return {
      reply: 'Sorry! 😊 Mujhe hamare current menu mein ye item nahi mila.\n\nKya aap kisi doosre item ka naam batayenge?',
      matchedItem: null,
      intent,
      notFound: true
    };
  }

  const item = matched.item;
  const stock = getProductStock(item);
  const isAvailable = isProductSellable(item);

  if (intent === RESTAURANT_INTENTS.ITEM_AVAILABILITY_QUERY) {
    if (!isAvailable) {
      const reason = stock === 0 ? 'abhi out of stock hai (stock khatam hai)' : 'abhi available nahi hai';
      return {
        reply: `Maaf kijiye sir/ma'am, *${item.name}* ${reason}. 😊 Kya aap koi aur item dekhna chahenge?`,
        matchedItem: item,
        intent
      };
    }
    const priceBit = hasValidPrice(item) ? ` (Price: ₹${item.price})` : '';
    const stockBit = stock !== null ? ` • Stock: *${stock}* available` : '';
    return {
      reply: `Ji haan! 😊 *${item.name}* abhi available hai${priceBit}${stockBit}.\n\nKya aap ise order karna chahenge?`,
      matchedItem: item,
      intent
    };
  }

  if (intent === RESTAURANT_INTENTS.ITEM_PRICE_QUERY) {
    if (!isAvailable) {
      const statusText = stock === 0 ? 'abhi out of stock hai' : 'abhi available nahi hai';
      return {
        reply: `Maaf kijiye, *${item.name}* ${statusText}${hasValidPrice(item) ? ` (regular price ₹${item.price})` : ''}. Kya aap koi aur available item dekhna chahenge?`,
        matchedItem: item,
        intent
      };
    }
    if (!hasValidPrice(item)) {
      return {
        reply: 'Is item ka price abhi confirm nahi hai. Main aapki query restaurant staff ko bhej sakta hoon.',
        matchedItem: item,
        intent,
        missingPrice: true
      };
    }
    return {
      reply: `Ji bilkul! 😊\n\n${item.name} ka price ₹${item.price} hai.\n\nKya aap ise order karna chahenge?`,
      matchedItem: item,
      intent
    };
  }

  if (intent === RESTAURANT_INTENTS.ITEM_INFORMATION_QUERY) {
    const details = [];
    if (item.category) details.push(`Category: ${item.category}`);
    if (item.veg_type && item.veg_type !== 'unknown') {
      details.push(`Type: ${item.veg_type === 'veg' ? 'Veg' : 'Non-Veg'}`);
    }
    if (item.description) details.push(`Details: ${item.description}`);
    if (item.special_offer) details.push(`Offer: ${item.special_offer}`);
    details.push(`Availability: ${isAvailable ? 'Available' : 'Currently Unavailable'}`);
    if (hasValidPrice(item)) details.push(`Price: ₹${item.price}`);

    const infoBody = details.join('\n');
    const missingDescNote = !item.description
      ? '\n\n(Is dish ki extra ingredient/size details abhi menu mein saved nahi hain — zaroorat ho to hamare staff se pooch sakte hain.)'
      : '';
    return {
      reply: `Ji bilkul! 😊 *${item.name}* ki details:\n\n${infoBody}${missingDescNote}`,
      matchedItem: item,
      intent
    };
  }

  return { reply: formatRestaurantMenu(products), matchedItem: null, intent };
}

function parseQuantityText(input = '') {
  const raw = String(input || '').trim().toLowerCase();
  if (!raw) return null;
  if (/-\s*\d+/.test(raw)) return null; // Reject negative numbers explicitly

  const wordMap = {
    ek: 1, one: 1, single: 1,
    do: 2, two: 2, double: 2,
    teen: 3, three: 3,
    char: 4, chaar: 4, four: 4,
    paanch: 5, panch: 5, five: 5,
    chhe: 6, six: 6,
    saat: 7, seven: 7,
    aath: 8, eight: 8,
    nau: 9, nine: 9,
    das: 10, ten: 10
  };

  const numMatch = raw.match(/\b(\d+)\b/);
  if (numMatch) {
    const val = parseInt(numMatch[1], 10);
    if (!Number.isInteger(val) || val < 1 || val > MAX_ITEM_QTY) return null;
    // Reject if input looks like a mobile number (7+ digits)
    if (numMatch[1].length >= 4) return null;
    return val;
  }

  const clean = normalizeText(raw).replace(/\b(plate|plates|piece|pieces|pcs|qty|chahiye)\b/g, '').trim();
  if (wordMap[clean]) return wordMap[clean];
  return null;
}

function parseDeliveryMode(input = '') {
  const clean = normalizeText(input);
  if (!clean) return null;
  if (/\b(self|pickup|pick up|takeaway|take away|khud|collect|self pickup)\b/.test(clean)) {
    return 'pickup';
  }
  if (/\b(delivery|home delivery|deliver|ghar|address par|bhejo)\b/.test(clean)) {
    return 'delivery';
  }
  return null;
}

function validateDeliveryAddress(input = '') {
  const raw = String(input || '').trim().replace(/\s+/g, ' ');
  const clean = normalizeText(raw);
  if (raw.length < 6 || raw.length > 250) return null;
  if (!/[a-zA-Z\u0900-\u097F]{3,}/.test(raw)) return null;
  const blocked = new Set([
    'ok', 'okay', 'yes', 'no', 'haan', 'nahi', 'menu', 'menu batao',
    'self', 'pickup', 'delivery', 'home delivery', 'order', 'test', 'na', 'none', 'nothing'
  ]);
  if (blocked.has(clean)) return null;
  if (raw.split(/\s+/).length < 2 && !/\d/.test(raw)) return null;
  return raw;
}

function computeOrderTotals(items = []) {
  let subtotal = 0;
  const normalizedItems = items.map(it => {
    const unitPrice = Number(it.unitPrice || it.price || 0) || 0;
    const qty = Number(it.quantity || 1) || 1;
    const lineTotal = unitPrice * qty;
    subtotal += lineTotal;
    return {
      id: it.id || '',
      name: it.name,
      unitPrice,
      quantity: qty,
      lineTotal
    };
  });
  return {
    items: normalizedItems,
    subtotal,
    total: subtotal,
    itemsSummary: normalizedItems.map(i => `${i.name} x ${i.quantity}`).join(', ')
  };
}

function buildOrderSummary(answers = {}) {
  const totals = computeOrderTotals(answers.items || []);
  const itemLines = totals.items.map(i => `${i.name} x ${i.quantity}${i.unitPrice ? ` (₹${i.lineTotal})` : ''}`).join('\n');
  const orderTypeLabel = answers.orderType === 'pickup' ? 'Pickup' : 'Delivery';

  const lines = [
    'Ye raha aapka order summary. 😊',
    '',
    `Customer Name: ${answers.name}`,
    '',
    'Order Items:',
    itemLines,
    '',
    `Subtotal: ₹${totals.subtotal}`,
    `Total: ₹${totals.total}`,
    '',
    `Order Type: ${orderTypeLabel}`
  ];

  if (answers.orderType === 'delivery' && answers.address) {
    lines.push('');
    lines.push(`Address: ${answers.address}`);
  }

  lines.push('');
  lines.push(`Contact: ${answers.phone}`);
  lines.push('');
  lines.push('Kya ye details sahi hain?');
  lines.push('');
  lines.push('YES – Order request submit karein.');
  lines.push('NO – Order cancel karein.');
  return lines.join('\n');
}

function addOrIncrementCartItem(items = [], itemObj = {}, qty = 1) {
  const next = Array.isArray(items) ? items.map(x => ({ ...x })) : [];
  const priceNum = Number(itemObj.unitPrice ?? itemObj.price ?? 0) || 0;
  const idx = next.findIndex(x =>
    x.id && itemObj.id
      ? x.id === itemObj.id
      : x.name === itemObj.name && Number(x.unitPrice || 0) === priceNum
  );
  if (idx >= 0) {
    next[idx].quantity += qty;
  } else {
    next.push({
      id: itemObj.id || '',
      name: itemObj.name,
      unitPrice: priceNum,
      quantity: qty
    });
  }
  return next;
}

function extractInlineQtyAndItem(rawSegment = '') {
  const trimmed = String(rawSegment || '').trim();
  if (!trimmed) return { qty: null, itemText: '' };
  const leadNum = trimmed.match(/^(\d{1,2})\s+(.+)$/);
  if (leadNum) {
    const q = parseQuantityText(leadNum[1]);
    if (q) return { qty: q, itemText: leadNum[2].trim() };
  }
  const wordNumMap = { ek: 1, one: 1, do: 2, two: 2, teen: 3, three: 3, char: 4, four: 4, paanch: 5, panch: 5, five: 5 };
  const leadWord = trimmed.match(/^(ek|one|do|two|teen|three|char|four|paanch|panch|five)\s+(?:plate|plates|piece|pieces|pcs)?\s*(.+)$/i);
  if (leadWord) {
    const q = wordNumMap[leadWord[1].toLowerCase()];
    if (q) return { qty: q, itemText: leadWord[2].trim() };
  }
  return { qty: null, itemText: trimmed };
}

function parseMultiItemOrderText(text = '', allProducts = []) {
  const cleanRaw = String(text || '').trim();
  if (!cleanRaw || detectRestaurantIntent(cleanRaw)) return null;
  const segments = cleanRaw
    .split(/\s*(?:,|\+|&|\bke\s+saath\b|\bke\s+sath\b|\bsaath\s+mein\b|\baur\b|\band\b)\s*/i)
    .map(s => s.trim())
    .filter(Boolean);
  if (segments.length < 2) return null;

  const parsed = [];
  for (const seg of segments) {
    const { qty, itemText } = extractInlineQtyAndItem(seg);
    if (!itemText || itemText.length < 2) return null;
    const matched = smartMatchMenuProduct(itemText, allProducts, { disableNumeric: true });
    if (matched.matchType !== 'exact' || !matched.item) return null;
    parsed.push({
      item: matched.item,
      quantity: qty || 1,
      hadExplicitQty: !!qty
    });
  }
  return parsed.length >= 2 ? parsed : null;
}

function isVegProduct(p = {}) {
  if (p.veg_type === 'non-veg') return false;
  if (p.veg_type === 'veg') return true;
  const hay = `${p.name || ''} ${p.category || ''}`;
  return !/\b(chicken|chiken|mutton|egg|fish|prawn|non[\s-]*veg|nonveg|keema|kabab|kabab)\b/i.test(hay);
}

function getCartMealProfile(currentItems = [], allProducts = []) {
  const resolved = (currentItems || []).map(ci => {
    const prod = (allProducts || []).find(p => p.id === ci.id || normalizeText(p.name) === normalizeText(ci.name));
    return prod || ci;
  });
  const hayAll = resolved.map(p => `${p.name || ''} ${p.category || ''}`).join(' ').toLowerCase();
  const preferVeg = resolved.length > 0 && resolved.every(isVegProduct);
  return { resolved, hayAll, preferVeg };
}

function buildComplementarySuggestions(currentItems = [], allProducts = []) {
  const inCartIds = new Set((currentItems || []).map(i => i.id).filter(Boolean));
  const inCartNames = new Set((currentItems || []).map(i => normalizeText(i.name)));
  const available = getOrderedAvailableProducts(allProducts).filter(p => {
    if (p.id && inCartIds.has(p.id)) return false;
    if (inCartNames.has(normalizeText(p.name))) return false;
    return hasValidPrice(p);
  });
  if (!available.length) return [];

  const { resolved, hayAll, preferVeg } = getCartMealProfile(currentItems, allProducts);
  const cartCats = new Set(resolved.map(p => normalizeText(p.category || '')).filter(Boolean));

  // Filter respecting veg-only cart when possible
  const vegPool = preferVeg ? available.filter(isVegProduct) : available;
  const searchPool = vegPool.length >= 3 ? vegPool : available;
  const diffCat = searchPool.filter(p => !cartCats.has(normalizeText(p.category || '')));
  const basePool = diffCat.length >= 3 ? diffCat : searchPool;

  const pickMatching = (patterns = []) => {
    const picked = [];
    const seen = new Set();
    for (const pat of patterns) {
      for (const p of basePool) {
        if (seen.has(p.id)) continue;
        const text = `${p.category || ''} ${p.name || ''}`;
        if (pat.test(text)) {
          seen.add(p.id);
          picked.push(p);
        }
      }
    }
    return picked;
  };

  let paired = [];
  if (/\bsoup\b/.test(hayAll)) {
    // Soup pairs best with Manchurian/Chilli starters, Rolls, Crispy snacks, and Fried Rice (NOT Tea!)
    paired = pickMatching([
      /(manchuri|chilli|choupsi|chopsy|chinese)/i,
      /(roll|pakoda|french fry|papad)/i,
      /(fried rice|pulaw)/i,
      /(cold drink|fresh lemon soda|lassi)/i
    ]);
  } else if (/(roti|nan|naan|paratha|kulcha|puri|bread)/i.test(hayAll)) {
    // Breads pair with Paneer/Veg/Dal/Non-Veg curries, Raita, Lassi
    paired = pickMatching([
      /(paneer butter masala|paneer kadahi|dal tadka|dal makhni|matar paneer|mix veg|handi|korma)/i,
      /(vegitable|vegetable|indian nonveg|mutton|shahid chowk)/i,
      /(raita|lassi|chhanch)/i
    ]);
  } else if (/(biryani|fried rice|pulaw|rice|khichdi)/i.test(hayAll)) {
    // Rice/Biryani pairs with Manchurian/Chilli, Raita, Salad, Cold Drinks
    paired = pickMatching([
      /(manchuri|chilli|graby|raita)/i,
      /(salad|papad|tandoor)/i,
      /(cold drink|lassi|chhanch)/i
    ]);
  } else if (/(paneer|masala|dal|curry|kofta|handi|kadahi|korma|rogan|vegitable|vegetable|mutton|bhujia)/i.test(hayAll)) {
    // Curries/Sabji pair with Roti/Naan, Jeera Rice, Raita, Papad
    paired = pickMatching([
      /(butter nan|tandoori butter roti|tandoori roti|garlic nan|lacha paratha|tandoori bread)/i,
      /(jeera rice|steam rice|veg pulaw|khayali pulaw)/i,
      /(raita|papad|salad|lassi)/i
    ]);
  } else if (/(thali)/i.test(hayAll)) {
    // Thali pairs with Lassi/Chhanch/Cold drink, Dessert, Papad/Raita
    paired = pickMatching([
      /(lassi|chhanch|masala cold drink|cold drink|fresh lemon soda)/i,
      /(gulab jamun|ice cream|rasgula|desert)/i,
      /(masala papad|raita)/i
    ]);
  } else {
    // Snacks / Pakoda / Roll / Pizza / Burger / General -> Cold drinks, Starters, Soups, Desserts (NOT Black Tea!)
    paired = pickMatching([
      /(cold drink|masala cold drink|lassi|cold cofee|fresh lemon soda|shake)/i,
      /(soup|manchuri|chilli|roll|fried rice)/i,
      /(gulab jamun|ice cream|desert)/i
    ]);
  }

  // Fallback fill excluding plain hot tea/water unless nothing else exists
  const nonTeaFallback = basePool.filter(p => !/\b(tea|black tea|water|dahi)\b/i.test(p.name || ''));
  const combined = [...paired, ...nonTeaFallback, ...available];
  const unique = [];
  const seenIds = new Set();
  for (const p of combined) {
    if (seenIds.has(p.id)) continue;
    seenIds.add(p.id);
    unique.push(p);
    if (unique.length >= 5) break;
  }
  return unique;
}

function suggestAlternativesForMissingItem(queryText = '', currentItems = [], allProducts = []) {
  const clean = normalizeText(queryText);
  const subject = extractProductQuerySubject(clean) || clean;
  const { preferVeg } = getCartMealProfile(currentItems, allProducts);
  const available = getOrderedAvailableProducts(allProducts).filter(p => hasValidPrice(p));
  const pool = preferVeg && available.filter(isVegProduct).length >= 3 ? available.filter(isVegProduct) : available;

  const groups = [
    {
      match: /(chowmin|chowmein|chaumin|chawmin|noodle|noodles|hakka|maggi|pasta|macaroni|spaghetti)/i,
      label: 'Chinese / Noodles-style',
      patterns: [/(choupsi|chopsy)/i, /(fried rice|sezwan)/i, /(manchuri|chilli)/i, /roll/i]
    },
    {
      match: /(momo|momos|dimsum|spring roll)/i,
      label: 'Chinese Starters & Rolls',
      patterns: [/roll/i, /(manchuri|chilli|pakoda)/i, /soup/i]
    },
    {
      match: /(coke|pepsi|sprite|fanta|thums up|limca|cola|soda|soft drink)/i,
      label: 'Cold Drinks & Beverages',
      patterns: [/(cold drink|masala cold drink|fresh lemon soda|lassi|cold cofee)/i]
    },
    {
      match: /(burger|pizza|sandwich|fries|finger|patty)/i,
      label: 'Snacks & Rolls',
      patterns: [/(french fry|pakoda|roll|chilli|paneer 65)/i]
    },
    {
      match: /(dosa|idli|uttapam|vada|chole|bhature)/i,
      label: 'Breakfast & Snacks',
      patterns: [/(puri sabji|pratha|pakoda|thali)/i]
    },
    {
      match: /(roti|naan|nan|chapati|paratha|kulcha|bread)/i,
      label: 'Roti, Naan & Paratha',
      patterns: [/(tandoori|nan|paratha|kulcha|pratha)/i]
    },
    {
      match: /(sweet|mithai|gulab|jamun|ice cream|kulfi|dessert)/i,
      label: 'Desserts & Sweets',
      patterns: [/(gulab jamun|ice cream|rasgula|lassi)/i]
    }
  ];

  let label = 'ye milte-julte items';
  let suggestions = [];
  for (const grp of groups) {
    if (grp.match.test(clean) || grp.match.test(subject)) {
      label = grp.label;
      const seen = new Set();
      for (const pat of grp.patterns) {
        for (const p of pool) {
          if (seen.has(p.id)) continue;
          if (pat.test(`${p.category || ''} ${p.name || ''}`)) {
            seen.add(p.id);
            suggestions.push(p);
          }
        }
      }
      break;
    }
  }

  return {
    missingName: subject ? subject.replace(/\b\w/g, c => c.toUpperCase()) : queryText,
    label,
    alternatives: suggestions.slice(0, 5)
  };
}

function buildAddMorePrompt(items = [], lastAdded = null, allProducts = []) {
  const totals = computeOrderTotals(items);
  const lines = [];
  if (lastAdded?.summaryText) {
    lines.push(`Ji bilkul! ✅ *${lastAdded.summaryText}* aapke order mein note kar liye hain.`);
  } else if (lastAdded?.name) {
    const qty = lastAdded.quantity || 1;
    const priceBit = lastAdded.lineTotal ? ` (₹${lastAdded.lineTotal})` : '';
    lines.push(`Ji bilkul! ✅ *${lastAdded.name} x ${qty}*${priceBit} note kar liya hai.`);
  }
  if (totals.items.length) {
    lines.push(`🛒 Aapka order: ${totals.itemsSummary}${totals.total ? ` (Total: ₹${totals.total})` : ''}`);
  }
  const combo = allProducts?.length ? buildComplementarySuggestions(items, allProducts).slice(0, 2) : [];
  lines.push('');
  if (combo.length >= 2) {
    lines.push(`Iske saath *${combo[0].name}* ya *${combo[1].name}* bhi try karenge? 😊`);
  } else if (combo.length === 1) {
    lines.push(`Iske saath *${combo[0].name}* bhi add karenge? 😊`);
  } else {
    lines.push('Iske saath aur kuch lenge — jaise cold drink ya kuch aur? 😊');
  }
  lines.push('(Aur chahiye/combo dekhna ho to *Haan* ya item ka naam likhein, warna *Final*, *Delivery* ya *Pickup* bol dein.)');
  return lines.join('\n');
}

function getMissingOrderState(answers = {}) {
  if (!Array.isArray(answers.items) || !answers.items.length) return RESTAURANT_STATES.MENU_SELECTION;
  if (!answers.orderType) return RESTAURANT_STATES.DELIVERY_OR_PICKUP;
  if (answers.orderType === 'delivery' && !answers.address) return RESTAURANT_STATES.DELIVERY_ADDRESS;
  if (!answers.name) return RESTAURANT_STATES.CUSTOMER_NAME;
  if (!answers.phone) return RESTAURANT_STATES.CONTACT_NUMBER;
  return RESTAURANT_STATES.CUSTOMER_CONFIRMATION;
}

function promptForState(state, answers = {}, settings = {}, products = []) {
  if (state === RESTAURANT_STATES.CUSTOMER_NAME) {
    return Array.isArray(answers.items) && answers.items.length
      ? 'Ji bilkul! 😊 Order note karne ke liye apna naam batayiye?'
      : 'Bilkul! Sabse pehle apna naam batayiye. 😊';
  }
  if (state === RESTAURANT_STATES.MENU_SELECTION) {
    return 'Bataiye kya order karna chahenge? Menu dekhne ke liye *MENU* likhein. 😊';
  }
  if (state === RESTAURANT_STATES.QUANTITY) {
    return `Zaroor! Aap kitne *${answers.pendingItem?.name || 'item'}* order karna chahenge?`;
  }
  if (state === RESTAURANT_STATES.DELIVERY_OR_PICKUP) {
    return buildAddMorePrompt(answers.items, answers._lastAdded || null, products);
  }
  if (state === RESTAURANT_STATES.DELIVERY_ADDRESS) {
    return 'Zaroor, home delivery ho jayegi! 🛵 Apna poora delivery address batayiye?';
  }
  if (state === RESTAURANT_STATES.CONTACT_NUMBER) {
    const pickupNote = answers.orderType === 'pickup' && settings?.businessAddress
      ? `Ji noted! Aapka order *Pickup* ke liye rahega (Pickup location: ${settings.businessAddress}).\n\n`
      : answers.orderType === 'pickup'
        ? 'Ji noted! Aapka order *Pickup* ke liye rahega.\n\n'
        : '';
    return `${pickupNote}Order update ke liye apna 10-digit mobile number bata dijiye? 😊`;
  }
  if (state === RESTAURANT_STATES.CUSTOMER_CONFIRMATION) {
    return buildOrderSummary(answers);
  }
  return 'Aap kya order karna chahenge?';
}

async function advanceOrderState(businessId, jid, answers, settings = {}, products = []) {
  const nextState = getMissingOrderState(answers);
  const awaitingConf = nextState === RESTAURANT_STATES.CUSTOMER_CONFIRMATION;
  if (awaitingConf && !answers.confirmationNonce) {
    answers.confirmationNonce = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  }
  const reply = promptForState(nextState, answers, settings, products);
  const cleanAnswers = { ...answers, state: nextState };
  delete cleanAnswers._lastAdded;
  await repo.upsertConversation(businessId, jid, {
    flowId: 'product_order',
    answers: cleanAnswers,
    awaitingConfirmation: awaitingConf
  });
  return {
    handled: true,
    reply
  };
}

async function handleOrderStep({ businessId, jid, text, conv, contact, settings = {}, products = [] }) {
  const answers = { ...(conv.answers || {}) };
  if (!Array.isArray(answers.items)) answers.items = [];
  const state = answers.state || (conv.awaiting_confirmation ? RESTAURANT_STATES.CUSTOMER_CONFIRMATION : RESTAURANT_STATES.CUSTOMER_NAME);
  const normalized = normalizeText(text);

  // Mid-flow Item Price / Availability / Info / General Menu Request without corrupting current order state!
  const midIntent = detectRestaurantIntent(text);
  if (midIntent) {
    const qRes = buildProductQueryReply({ ...midIntent, products, conv });
    if (qRes.matchedItem) {
      answers.lastQueriedItem = { id: qRes.matchedItem.id, name: qRes.matchedItem.name };
      await repo.upsertConversation(businessId, jid, { answers });
    }
    const resumeHint = state === RESTAURANT_STATES.CUSTOMER_NAME
      ? '\n\n(Order ke liye apna naam batayiye)'
      : state === RESTAURANT_STATES.DELIVERY_ADDRESS
        ? '\n\n(Aap apna delivery address bhi share kar sakte hain)'
        : state === RESTAURANT_STATES.CONTACT_NUMBER
          ? '\n\n(Aap apna 10-digit mobile number bhi share kar sakte hain)'
          : '';
    return { handled: true, reply: `${qRes.reply}${resumeHint}` };
  }

  // Controlled field correction commands
  if (/^(change|edit)\s+(name|address|phone|number|mobile|items|menu|delivery|pickup)$/i.test(normalized)) {
    const field = normalized.split(' ')[1];
    if (field === 'name') {
      delete answers.name;
      return advanceOrderState(businessId, jid, answers, settings, products);
    }
    if (field === 'address' || field === 'delivery' || field === 'pickup') {
      delete answers.address;
      delete answers.orderType;
      return advanceOrderState(businessId, jid, answers, settings, products);
    }
    if (field === 'phone' || field === 'number' || field === 'mobile') {
      delete answers.phone;
      return advanceOrderState(businessId, jid, answers, settings, products);
    }
    if (field === 'items' || field === 'menu') {
      answers.items = [];
      delete answers.pendingItem;
      return advanceOrderState(businessId, jid, answers, settings, products);
    }
  }

  // STATE: CUSTOMER_CONFIRMATION / ORDER_REVIEW
  if (conv.awaiting_confirmation || state === RESTAURANT_STATES.CUSTOMER_CONFIRMATION) {
    if (YES_WORDS.has(normalized)) {
      // Revalidate every required field before submission!
      const missingState = getMissingOrderState(answers);
      if (missingState !== RESTAURANT_STATES.CUSTOMER_CONFIRMATION) {
        return advanceOrderState(businessId, jid, answers, settings, products);
      }

      // Live DB stock check right before final order submission
      for (const ci of answers.items || []) {
        const liveProd = (products || []).find(p => (ci.id ? p.id === ci.id : normalizeText(p.name) === normalizeText(ci.name)));
        const stock = liveProd ? getProductStock(liveProd) : null;
        if (liveProd && !isProductSellable(liveProd)) {
          return {
            handled: true,
            reply: `Maaf kijiye sir/ma'am, *${liveProd.name}* abhi out of stock ho gaya hai. Kripya *edit items* likhkar naye items chunein ya *NO* likhein. 😊`
          };
        }
        if (stock !== null && Number(ci.quantity || 1) > stock) {
          return {
            handled: true,
            reply: `Maaf kijiye sir/ma'am, *${liveProd.name}* ka stock update hokar sirf *${stock}* bacha hai (aapke order mein ${ci.quantity} hai). Kripya *edit items* likhkar quantity adjust karein ya *NO* likhein. 😊`
          };
        }
      }

      const totals = computeOrderTotals(answers.items);
      const idempotencyKey = `${jid}:${answers.confirmationNonce || totals.itemsSummary}`;

      const order = await repo.createPendingOrder(businessId, {
        jid,
        phone: cleanPhone(jid),
        customerName: answers.name,
        customerPhone: answers.phone,
        items: totals.items,
        itemsSummary: totals.itemsSummary,
        subtotalAmount: String(totals.subtotal),
        totalAmount: String(totals.total),
        deliveryAddress: answers.orderType === 'delivery' ? answers.address : '',
        orderType: answers.orderType,
        idempotencyKey,
        details: { ...answers, totals }
      });

      await repo.upsertContact(businessId, jid, {
        name: answers.name,
        status: 'qualified',
        tags: Array.from(new Set([...(contact?.tags || []), 'order', 'pending-approval'])),
        notes: `Order Pending (${order.id}): ${totals.itemsSummary} (₹${totals.total})`
      });

      await db.query(
        `INSERT INTO tasks (id, business_id, title, phone, due_at, done)
         VALUES ($1,$2,$3,$4,$5,FALSE)`,
        [
          `tsk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          businessId,
          `Approve order ${order.id}: ${answers.name} - ${totals.itemsSummary}`,
          answers.phone,
          new Date().toISOString()
        ]
      );

      await repo.upsertConversation(businessId, jid, {
        flowId: null,
        stepIndex: 0,
        answers: { state: RESTAURANT_STATES.STAFF_APPROVAL, lastOrderId: order.id },
        awaitingConfirmation: false
      });

      return {
        handled: true,
        reply: `Thank you! 😊 Aapki order request receive ho gayi hai.\n\nOrder ID: ${order.id}\n\nAbhi aapka order restaurant staff ke approval mein hai. Confirmation milte hi hum aapko message karenge.`
      };
    }

    if (NO_WORDS.has(normalized)) {
      await repo.upsertConversation(businessId, jid, {
        flowId: null,
        stepIndex: 0,
        answers: { state: RESTAURANT_STATES.ORDER_CANCELLED },
        awaitingConfirmation: false
      });
      return {
        handled: true,
        reply: 'Aapka order draft cancel kar diya gaya hai. Naya order karne ke liye *MENU* ya *ORDER* likhein. 😊'
      };
    }

    return {
      handled: true,
      reply: buildOrderSummary(answers)
    };
  }

  // STATE: CUSTOMER_NAME
  if (state === RESTAURANT_STATES.CUSTOMER_NAME) {
    const validName = validateCustomerName(text);
    if (!validName) {
      return {
        handled: true,
        reply: 'Kripya apna sahi naam batayein (sirf letters mein, jaise Rahul Sharma). 😊'
      };
    }
    answers.name = validName;
    await repo.upsertContact(businessId, jid, { name: validName });
    if (answers.pendingItem) {
      answers.state = RESTAURANT_STATES.QUANTITY;
      await repo.upsertConversation(businessId, jid, { answers });
      return { handled: true, reply: promptForState(RESTAURANT_STATES.QUANTITY, answers, settings) };
    }
    return advanceOrderState(businessId, jid, answers, settings);
  }

  // STATE: MENU_SELECTION
  if (state === RESTAURANT_STATES.MENU_SELECTION) {
    let matched;
    if (answers.pendingAmbiguous?.candidates?.length) {
      const resolved = resolveAmbiguousChoice(text, answers.pendingAmbiguous.candidates, products);
      if (resolved.matched && resolved.item) {
        delete answers.pendingAmbiguous;
        matched = {
          matchType: resolved.unavailable ? 'unavailable' : 'exact',
          item: resolved.item,
          candidates: [resolved.item]
        };
      }
    }
    if (!matched) {
      matched = matchMenuProduct(text, products);
    }
    if (matched.matchType === 'unavailable') {
      await repo.upsertConversation(businessId, jid, { answers });
      return {
        handled: true,
        reply: `Maaf kijiye, *${matched.item.name}* abhi available nahi hai. Kripya menu mein se koi aur item chunein.`
      };
    }
    if (matched.matchType === 'ambiguous') {
      const candidates = matched.candidates.slice(0, 8);
      answers.pendingAmbiguous = {
        mode: 'order',
        candidates: candidates.map(c => ({ id: c.id, name: c.name, price: c.price || '', description: c.description || '' }))
      };
      await repo.upsertConversation(businessId, jid, { answers });
      return {
        handled: true,
        reply: formatAmbiguousPrompt(candidates, 'Ji batayiye, inmein se kaunsa item chahiye?')
      };
    }
    if (matched.matchType === 'none') {
      if (answers.pendingAmbiguous?.candidates?.length) {
        return {
          handled: true,
          reply: formatAmbiguousPrompt(answers.pendingAmbiguous.candidates, 'Ji, inmein se kaunsa option chahiye?')
        };
      }
      const altMenu = suggestAlternativesForMissingItem(text, answers.items, products);
      if (altMenu.alternatives.length) {
        answers.pendingAmbiguous = {
          mode: 'order',
          candidates: altMenu.alternatives.map(c => ({ id: c.id, name: c.name, price: c.price || '', description: c.description || '' }))
        };
        await repo.upsertConversation(businessId, jid, { answers });
        return {
          handled: true,
          reply: formatAmbiguousPrompt(
            altMenu.alternatives,
            `Maaf kijiye sir/ma'am, *${altMenu.missingName}* abhi hamare menu mein nahi hai. 😊\n\nLekin ${altMenu.label} mein ye items available hain:`
          )
        };
      }
      return {
        handled: true,
        reply: 'Maaf kijiye, ye item hamare menu mein nahi mila. Kripya sahi item name likhein ya *MENU* likhkar available items dekhein.'
      };
    }

    delete answers.pendingAmbiguous;

    const item = matched.item;
    answers.pendingItem = { id: item.id, name: item.name, unitPrice: Number(item.price || 0) || 0 };
    // Check if user already included a quantity in the same message (e.g. "2 Paneer Pizza")
    const inline = extractInlineQtyAndItem(text);
    if (inline.qty) {
      const rem = getRemainingStockForCart(item, answers.items);
      if (rem !== null && inline.qty > rem) {
        const totalStock = getProductStock(item);
        answers.state = RESTAURANT_STATES.QUANTITY;
        answers.suggestedStockQty = rem > 0 ? rem : undefined;
        if (rem <= 0) delete answers.pendingItem;
        await repo.upsertConversation(businessId, jid, { answers });
        return {
          handled: true,
          reply: formatStockShortageReply(item, inline.qty, rem, totalStock)
        };
      }
      answers.items = addOrIncrementCartItem(answers.items, answers.pendingItem, inline.qty);
      answers._lastAdded = { name: item.name, quantity: inline.qty, lineTotal: (answers.pendingItem.unitPrice || 0) * inline.qty };
      delete answers.pendingItem;
      delete answers.suggestedStockQty;
      return advanceOrderState(businessId, jid, answers, settings, products);
    }

    delete answers.suggestedStockQty;
    answers.state = RESTAURANT_STATES.QUANTITY;
    await repo.upsertConversation(businessId, jid, { answers });
    return {
      handled: true,
      reply: `Zaroor! Aap kitne *${item.name}* order karna chahenge?`
    };
  }

  // STATE: QUANTITY
  if (state === RESTAURANT_STATES.QUANTITY) {
    const pending = answers.pendingItem;
    if (!pending) {
      return advanceOrderState(businessId, jid, answers, settings, products);
    }
    const liveProd = (products || []).find(p => (pending.id ? p.id === pending.id : normalizeText(p.name) === normalizeText(pending.name))) || pending;
    const rem = getRemainingStockForCart(liveProd, answers.items);
    const totalStock = getProductStock(liveProd);

    let qty = parseQuantityText(text);
    const saidYesToSuggested = !qty && answers.suggestedStockQty > 0 &&
      (YES_WORDS.has(normalized) || /^(h+a+n*|hanji|haanji|ji|ji haan|yes+|yeah|yep|kar do|kardo|add kar do|add kardo)$/i.test(normalized));
    if (saidYesToSuggested) {
      qty = rem !== null ? Math.min(answers.suggestedStockQty, rem) : answers.suggestedStockQty;
    }

    if (!qty) {
      if (YES_WORDS.has(normalized) || /^(h+a+n*|hanji|haanji|ji|ji haan|yes+|yeah|yep)$/i.test(normalized)) {
        return {
          handled: true,
          reply: `Ji zaroor! 😊 Batayiye *${pending.name || 'is item'}* ki kitni quantity chahiye — *1*, *2*, ya zyada?`
        };
      }
      return {
        handled: true,
        reply: `Kripya *${pending.name || 'item'}* ki sahi quantity batayein (jaise *1*, *2*, ya *3*).`
      };
    }

    // Validate requested quantity against live stock limit!
    if (rem !== null && qty > rem) {
      if (rem <= 0) {
        delete answers.pendingItem;
        delete answers.suggestedStockQty;
        answers.state = answers.items.length ? RESTAURANT_STATES.DELIVERY_OR_PICKUP : RESTAURANT_STATES.MENU_SELECTION;
        await repo.upsertConversation(businessId, jid, { answers });
        return {
          handled: true,
          reply: formatStockShortageReply(liveProd, qty, 0, totalStock)
        };
      }
      answers.suggestedStockQty = rem;
      await repo.upsertConversation(businessId, jid, { answers });
      return {
        handled: true,
        reply: formatStockShortageReply(liveProd, qty, rem, totalStock)
      };
    }

    delete answers.suggestedStockQty;
    answers.items = addOrIncrementCartItem(answers.items, pending, qty);
    answers._lastAdded = { name: pending.name, quantity: qty, lineTotal: (Number(pending.unitPrice || 0) || 0) * qty };
    delete answers.pendingItem;
    return advanceOrderState(businessId, jid, answers, settings, products);
  }

  // STATE: DELIVERY_OR_PICKUP (waiter-style check: handles "Final", "Done", "Bas", "Haan", items, and Delivery/Pickup!)
  if (state === RESTAURANT_STATES.DELIVERY_OR_PICKUP) {
    const mode = parseDeliveryMode(text);
    if (mode) {
      delete answers.pendingAmbiguous;
      answers.orderType = mode;
      if (mode === 'pickup') {
        answers.address = '';
      }
      return advanceOrderState(businessId, jid, answers, settings);
    }

    const doneAddingRegex = /^(nahi|na|no|nope|bas|bas itna hi|itna hi|itna hi hai|bas karo|bas itna|final|finalize|ok final|haan final|final hai|ho gaya|hogaya|ho gya|hogya|done|done hai|ok done|ok|okay|theek|thik|theek hai|thik hai|confirm|finish|finished|complete|proceed|next|checkout|order karo|order final|submit|aur kuch nahi|aur nahi|kuch nahi|nothing|nothing else|no more|thats it|that s it)$/i;
    const addMoreYesRegex = /^(h+a+n*|hanji|haanji|yes+|y|yeah|yep|ji|ji haan|aur|aur kuch|aur add|add more|ek aur|yes add|haan aur|haa aur|kuch aur|kya aur hai|suggestions?|aur dikhao)$/i;
    const comboAskRegex = /\b(combo|combination|suggest|recommend|achha rahega|accha rahega|best|kya lun|kya lu|kya chalega|pairing|saath kya)\b/i;

    // Customer says "Final / Done / Bas itna hi / Ho gaya / Nahi" -> move warmly to Delivery or Pickup!
    if (NO_WORDS.has(normalized) || doneAddingRegex.test(normalized)) {
      delete answers.pendingAmbiguous;
      await repo.upsertConversation(businessId, jid, { answers });
      const totals = computeOrderTotals(answers.items);
      const totalBit = totals.total ? `Aapka ₹${totals.total} ka order ready hai. ` : '';
      return {
        handled: true,
        reply: `Bilkul sir/ma'am! 😊 ${totalBit}Batayein, ye *Delivery* karwana hai ya aap khud *Pickup* karenge?`
      };
    }

    // Customer says "Haan / Aur kuch / Suggest / Combo batao" -> suggest real chef-paired food combinations!
    if (addMoreYesRegex.test(normalized) || comboAskRegex.test(normalized)) {
      const suggestions = buildComplementarySuggestions(answers.items, products);
      if (suggestions.length) {
        answers.pendingAmbiguous = {
          mode: 'order',
          candidates: suggestions.map(c => ({ id: c.id, name: c.name, price: c.price || '', description: c.description || '' }))
        };
        await repo.upsertConversation(businessId, jid, { answers });
        const orderedNames = (answers.items || []).map(i => i.name).slice(-2).join(' & ');
        const header = orderedNames
          ? `Bilkul sir/ma'am! 😊 *${orderedNames}* ke saath ye combination bahut badhiya jaata hai:`
          : 'Bilkul! 😊 Aap inmein se koi bhi item add kar sakte hain:';
        return {
          handled: true,
          reply: formatAmbiguousPrompt(suggestions, header)
        };
      }
      delete answers.pendingAmbiguous;
      answers.state = RESTAURANT_STATES.MENU_SELECTION;
      await repo.upsertConversation(businessId, jid, { answers });
      return {
        handled: true,
        reply: 'Bilkul! 😊 Batayiye aur kya add karun? Item ka naam likhein ya *MENU* dekhein.'
      };
    }

    // Resolve previously shown ambiguous/suggested options ("1", "150 wala", "parcel", etc.)
    if (answers.pendingAmbiguous?.candidates?.length) {
      const resolved = resolveAmbiguousChoice(text, answers.pendingAmbiguous.candidates, products);
      if (resolved.matched && resolved.item) {
        delete answers.pendingAmbiguous;
        if (resolved.unavailable) {
          await repo.upsertConversation(businessId, jid, { answers });
          return {
            handled: true,
            reply: `Maaf kijiye, *${resolved.item.name}* abhi available nahi hai. Kripya koi aur item chunein ya *Delivery* / *Pickup* likhein.`
          };
        }
        const item = resolved.item;
        answers.pendingItem = { id: item.id, name: item.name, unitPrice: Number(item.price || 0) || 0 };
        answers.state = RESTAURANT_STATES.QUANTITY;
        await repo.upsertConversation(businessId, jid, { answers });
        return {
          handled: true,
          reply: `Zaroor! Aap kitne *${item.name}*${item.price ? ` (₹${item.price})` : ''} order karna chahenge?`
        };
      }
    }

    // Multi-item phrase mid-order (e.g. "2 Lassi aur 1 Cold Coffee")
    const multiItems = parseMultiItemOrderText(text, products);
    if (multiItems) {
      for (const entry of multiItems) {
        const rem = getRemainingStockForCart(entry.item, answers.items);
        if (rem !== null && entry.quantity > rem) {
          return {
            handled: true,
            reply: formatStockShortageReply(entry.item, entry.quantity, rem, getProductStock(entry.item))
          };
        }
      }
      delete answers.pendingAmbiguous;
      for (const entry of multiItems) {
        answers.items = addOrIncrementCartItem(answers.items, entry.item, entry.quantity);
      }
      await repo.upsertConversation(businessId, jid, { answers });
      return {
        handled: true,
        reply: buildAddMorePrompt(
          answers.items,
          { summaryText: multiItems.map(m => `${m.item.name} x ${m.quantity}`).join(', ') },
          products
        )
      };
    }

    // Single item or inline qty item (e.g. "Veg Burger", "2 Lassi", "Lassi bhi", or ambiguous "Veg thali")
    const inline = extractInlineQtyAndItem(text);
    const matched = matchMenuProduct(inline.itemText || text, products, { disableNumeric: true });
    if (matched.matchType === 'exact') {
      delete answers.pendingAmbiguous;
      const item = matched.item;
      const pendingItem = { id: item.id, name: item.name, unitPrice: Number(item.price || 0) || 0 };
      if (inline.qty) {
        const rem = getRemainingStockForCart(item, answers.items);
        if (rem !== null && inline.qty > rem) {
          if (rem <= 0) {
            return { handled: true, reply: formatStockShortageReply(item, inline.qty, 0, getProductStock(item)) };
          }
          answers.pendingItem = pendingItem;
          answers.suggestedStockQty = rem;
          answers.state = RESTAURANT_STATES.QUANTITY;
          await repo.upsertConversation(businessId, jid, { answers });
          return { handled: true, reply: formatStockShortageReply(item, inline.qty, rem, getProductStock(item)) };
        }
        answers.items = addOrIncrementCartItem(answers.items, pendingItem, inline.qty);
        answers._lastAdded = { name: item.name, quantity: inline.qty, lineTotal: pendingItem.unitPrice * inline.qty };
        return advanceOrderState(businessId, jid, answers, settings, products);
      }
      delete answers.suggestedStockQty;
      answers.pendingItem = pendingItem;
      answers.state = RESTAURANT_STATES.QUANTITY;
      await repo.upsertConversation(businessId, jid, { answers });
      return { handled: true, reply: `Zaroor! Aap kitne *${matched.item.name}* order karna chahenge?` };
    }
    if (matched.matchType === 'ambiguous') {
      const candidates = matched.candidates.slice(0, 8);
      answers.pendingAmbiguous = {
        mode: 'order',
        candidates: candidates.map(c => ({ id: c.id, name: c.name, price: c.price || '', description: c.description || '' }))
      };
      await repo.upsertConversation(businessId, jid, { answers });
      return {
        handled: true,
        reply: formatAmbiguousPrompt(candidates, 'Ji batayiye, inmein se kaunsa item add karun?')
      };
    }
    if (matched.matchType === 'unavailable') {
      return {
        handled: true,
        reply: `Maaf kijiye, *${matched.item.name}* abhi available nahi hai. Kripya koi aur item chunein, ya *Final*, *Delivery* / *Pickup* likhein.`
      };
    }

    // Out-of-menu item asked while ordering (e.g. "Chowmin", "Chowmin bhi", "Noodles") -> tell honestly & suggest close alternatives!
    const altRes = suggestAlternativesForMissingItem(inline.itemText || text, answers.items, products);
    if (altRes.alternatives.length) {
      answers.pendingAmbiguous = {
        mode: 'order',
        candidates: altRes.alternatives.map(c => ({ id: c.id, name: c.name, price: c.price || '', description: c.description || '' }))
      };
      await repo.upsertConversation(businessId, jid, { answers });
      return {
        handled: true,
        reply: formatAmbiguousPrompt(
          altRes.alternatives,
          `Maaf kijiye sir/ma'am, *${altRes.missingName}* abhi hamare menu mein nahi hai. 😊\n\nLekin ${altRes.label} mein ye items available hain:`
        )
      };
    }

    const totals = computeOrderTotals(answers.items);
    const totalHint = totals.total ? `₹${totals.total} ka ` : '';
    if (altRes.missingName && altRes.missingName.length >= 3 && altRes.missingName.split(' ').length <= 4) {
      return {
        handled: true,
        reply: `Maaf kijiye sir/ma'am, *${altRes.missingName}* abhi hamare menu mein nahi mila. 😊\n\nAap *MENU* likhkar available items dekh sakte hain, kuch aur naam batayein — warna ${totalHint}order aage badhane ke liye *Final*, *Delivery* ya *Pickup* bol dein.`
      };
    }
    return {
      handled: true,
      reply: `Ji batayiye, kuch aur add karna ho to item ka naam likhein — warna ${totalHint}order aage badhane ke liye *Final*, *Delivery* ya *Pickup* bol dein. 😊`
    };
  }

  // STATE: DELIVERY_ADDRESS
  if (state === RESTAURANT_STATES.DELIVERY_ADDRESS) {
    const switchMode = parseDeliveryMode(text);
    if (switchMode === 'pickup') {
      answers.orderType = 'pickup';
      answers.address = '';
      return advanceOrderState(businessId, jid, answers, settings);
    }
    const validAddr = validateDeliveryAddress(text);
    if (!validAddr) {
      return {
        handled: true,
        reply: 'Kripya apna poora aur sahi delivery address likhein (landmark/house no. ke saath), ya pickup ke liye *PICKUP* likhein.'
      };
    }
    answers.address = validAddr;
    return advanceOrderState(businessId, jid, answers, settings);
  }

  // STATE: CONTACT_NUMBER
  if (state === RESTAURANT_STATES.CONTACT_NUMBER) {
    const mobile = parseIndianMobile(text);
    if (!mobile) {
      return {
        handled: true,
        reply: 'Kripya valid 10-digit Indian mobile number share kijiye (jaise 9876543210 ya +919876543210). 😊'
      };
    }
    answers.phone = mobile;
    return advanceOrderState(businessId, jid, answers, settings);
  }

  return advanceOrderState(businessId, jid, answers, settings);
}

function buildReservationSummary(answers = {}, settings = {}) {
  const tz = settings?.timezone || 'Asia/Kolkata';
  const dateLabel = answers.date ? `${formatDateLabel(answers.date, tz)} (${answers.date})` : '';
  return [
    `• Guest Name: ${answers.name}`,
    `• Date: ${dateLabel}`,
    `• Time: ${answers.time}`,
    `• Number of Guests: ${answers.people}`,
    `• Contact Number: ${answers.phone}`
  ].join('\n');
}

async function handleTableBookingStep({ businessId, jid, text, conv, contact, settings }) {
  const tz = settings?.timezone || 'Asia/Kolkata';
  const answers = { ...(conv.answers || {}) };
  const normalized = normalizeText(text);

  if (conv.awaiting_confirmation) {
    if (YES_WORDS.has(normalized)) {
      const booking = await repo.createPendingBooking(businessId, {
        flowId: 'hotel_booking',
        bookingType: 'Table Reservation',
        jid,
        phone: cleanPhone(jid),
        name: answers.name,
        bookingDate: answers.date,
        bookingTime: answers.time,
        guests: answers.people,
        details: answers
      });

      await repo.upsertContact(businessId, jid, {
        name: answers.name,
        status: 'qualified',
        tags: Array.from(new Set([...(contact?.tags || []), 'reservation', 'pending-approval'])),
        notes: `Table Reservation Pending (${booking.id}): ${answers.people} guests on ${answers.date} ${answers.time}`
      });

      await db.query(
        `INSERT INTO tasks (id, business_id, title, phone, due_at, done)
         VALUES ($1,$2,$3,$4,$5,FALSE)`,
        [`tsk_${Date.now()}`, businessId, `Confirm table for ${answers.name} (${answers.people} guests, ${answers.date} ${answers.time})`, answers.phone, `${answers.date} ${answers.time}`]
      );

      await repo.upsertConversation(businessId, jid, {
        flowId: null,
        stepIndex: 0,
        answers: {},
        awaitingConfirmation: false
      });

      return {
        handled: true,
        reply: `Thank you ${answers.name}! Aapki table reservation request (Ref: ${booking.id.slice(-8).toUpperCase()}) PENDING status mein submit ho gayi hai.\n\nHamara staff availability check karke aapko confirmation bhejega.`
      };
    }

    if (NO_WORDS.has(normalized)) {
      await repo.upsertConversation(businessId, jid, {
        flowId: null,
        stepIndex: 0,
        answers: {},
        awaitingConfirmation: false
      });
      return { handled: true, reply: 'Reservation draft cancel kar diya gaya hai. Dubara book karne ke liye *BOOK* likhein.' };
    }

    return {
      handled: true,
      reply: `Kripya apni table reservation details check karein:\n\n${buildReservationSummary(answers, settings)}\n\nSubmit karne ke liye *YES* ya cancel karne ke liye *NO* likhein.`
    };
  }

  const stepIdx = Number(conv.step_index || 0);
  if (stepIdx === 0) {
    const validName = validateCustomerName(text);
    if (!validName) return { handled: true, reply: 'Kripya apna sahi naam batayein (sirf letters mein).' };
    answers.name = validName;
    await repo.upsertConversation(businessId, jid, { stepIndex: 1, answers });
    return { handled: true, reply: 'Aap kis date ke liye table reserve karna chahenge? (jaise Today, Tomorrow, ya 25/12/2026)' };
  }

  if (stepIdx === 1) {
    const d = parseDateText(text, tz);
    if (!d) return { handled: true, reply: 'Kripya valid future date batayein (jaise Tomorrow ya 25/12/2026).' };
    const availableSlots = slotsForDate(settings, d, []);
    if (!availableSlots.length) return { handled: true, reply: 'Is date par koi slot available nahi hai. Kripya koi aur date chunein.' };
    answers.date = d;
    await repo.upsertConversation(businessId, jid, { stepIndex: 2, answers });
    const numbered = availableSlots.map((s, i) => `${i + 1}) ${s}`).join(', ');
    return {
      handled: true,
      reply: `Kis time par table reserve karni hai?\n${formatDateLabel(d, tz)} ke available slots:\n${numbered}`
    };
  }

  if (stepIdx === 2) {
    const availableSlots = slotsForDate(settings, answers.date, []);
    let chosen = null;
    if (/^\d+$/.test(normalized)) {
      const idx = parseInt(normalized, 10) - 1;
      if (idx >= 0 && idx < availableSlots.length) chosen = availableSlots[idx];
    }
    if (!chosen) {
      const parsedTime = parseTimeText(text);
      if (parsedTime) {
        chosen = settings?.slotsEnabled !== false
          ? availableSlots.find(s => normalizeSlot(s) === parsedTime) || null
          : formatTimeDisplay(parsedTime);
      }
    }
    if (!chosen) {
      const numbered = availableSlots.map((s, i) => `${i + 1}) ${s}`).join(', ');
      return { handled: true, reply: `Kripya sahi time slot chunein:\n${numbered}` };
    }
    answers.time = chosen;
    await repo.upsertConversation(businessId, jid, { stepIndex: 3, answers });
    return { handled: true, reply: 'Kitne guests ke liye table chahiye?' };
  }

  if (stepIdx === 3) {
    const g = parseInt(String(text).replace(/\D/g, ''), 10);
    if (!g || g < 1 || g > 100) return { handled: true, reply: 'Kripya guests ki sahi sankhya batayein (jaise 4).' };
    answers.people = String(g);
    await repo.upsertConversation(businessId, jid, { stepIndex: 4, answers });
    return { handled: true, reply: 'Apna 10-digit mobile number share kijiye.' };
  }

  if (stepIdx === 4) {
    const phone = parseIndianMobile(text) || parsePhoneText(text);
    if (!phone) return { handled: true, reply: 'Kripya valid 10-digit mobile number share kijiye.' };
    answers.phone = phone;
    await repo.upsertConversation(businessId, jid, {
      stepIndex: 5,
      answers,
      awaitingConfirmation: true
    });
    return {
      handled: true,
      reply: `Kripya apni table reservation details check karein:\n\n${buildReservationSummary(answers, settings)}\n\nSubmit karne ke liye *YES* ya cancel karne ke liye *NO* likhein.`
    };
  }

  return { handled: false };
}

module.exports = {
  RESTAURANT_STATES,
  RESTAURANT_INTENTS,
  getProductStock,
  isProductSellable,
  getRemainingStockForCart,
  formatStockShortageReply,
  detectRestaurantIntent,
  extractProductQuerySubject,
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
  buildComplementarySuggestions,
  suggestAlternativesForMissingItem,
  buildAddMorePrompt,
  buildProductQueryReply,
  parseQuantityText,
  parseDeliveryMode,
  validateDeliveryAddress,
  computeOrderTotals,
  buildOrderSummary,
  handleOrderStep,
  handleTableBookingStep
};
