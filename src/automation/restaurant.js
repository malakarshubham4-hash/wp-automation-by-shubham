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

function isMenuQuery(text = '') {
  const clean = normalizeText(text);
  if (!clean) return false;
  const exactPhrases = [
    'menu', 'menu batao', 'menu dikhao', 'menu bhejo', 'menu list', 'food menu',
    'food list', 'food list bhejo', 'kya available hai', 'kya kya hai', 'aaj kya hai',
    'price kya hai', 'price list', 'rates', 'rate list', 'items batao', 'show menu',
    'send menu', 'available items'
  ];
  if (exactPhrases.includes(clean)) return true;
  return /\b(menu\s*(batao|dikhao|bhejo|do|send|show|list)|kya\s+available\s+hai|price\s+kya\s+hai|food\s+list)\b/.test(clean);
}

function formatRestaurantMenu(products = [], options = {}) {
  const available = (products || []).filter(p => p.available !== false);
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
      const offerTag = item.special_offer ? ` (${item.special_offer})` : '';
      const desc = item.description ? `\n   _${item.description}_` : '';
      lines.push(`${idx}. ${item.name}${vegTag}${priceTag}${offerTag}${desc}`);
      idx++;
    }
    lines.push('');
  }

  lines.push('Aap kya order karna chahenge?');
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function getOrderedAvailableProducts(products = []) {
  return (products || []).filter(p => p.available !== false);
}

/**
 * Matches customer text against configured restaurant products.
 * Returns { matchType: 'exact'|'unavailable'|'ambiguous'|'none', item, candidates }
 */
function matchMenuProduct(input = '', allProducts = []) {
  const clean = normalizeText(input);
  if (!clean) return { matchType: 'none', item: null, candidates: [] };

  // Strip common Hinglish filler words when matching item names
  const stripped = clean
    .replace(/\b(mujhe|mujhko|ek|do|teen|char|panch|please|chahiye|order|karna|hai|bhejo|dedo|de do|lagao|plate|plates|piece|pieces|pcs)\b/g, ' ')
    .replace(/^\d+\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();

  const available = getOrderedAvailableProducts(allProducts);
  const unavailable = (allProducts || []).filter(p => p.available === false);

  // 1. Numeric selection matching menu numbering (1, 2, 3...)
  if (/^\d+$/.test(clean)) {
    const idx = parseInt(clean, 10) - 1;
    if (idx >= 0 && idx < available.length) {
      return { matchType: 'exact', item: available[idx], candidates: [available[idx]] };
    }
  }

  // 2. Exact match on available items
  for (const p of available) {
    const pn = normalizeText(p.name);
    if (pn === clean || (stripped && pn === stripped)) {
      return { matchType: 'exact', item: p, candidates: [p] };
    }
  }

  // 3. Check unavailable items before fuzzy match
  for (const p of unavailable) {
    const pn = normalizeText(p.name);
    if (pn === clean || (stripped && (pn === stripped || pn.includes(stripped) || stripped.includes(pn)))) {
      return { matchType: 'unavailable', item: p, candidates: [p] };
    }
  }

  // 4. Token / substring match on available items
  const query = stripped || clean;
  if (query.length < 2) return { matchType: 'none', item: null, candidates: [] };

  const qTokens = query.split(' ').filter(t => t.length >= 2);
  const candidates = [];
  for (const p of available) {
    const pn = normalizeText(p.name);
    if (pn.includes(query) || query.includes(pn)) {
      candidates.push(p);
      continue;
    }
    if (qTokens.length && qTokens.every(tok => pn.includes(tok))) {
      candidates.push(p);
    }
  }

  if (candidates.length === 1) {
    return { matchType: 'exact', item: candidates[0], candidates };
  }
  if (candidates.length > 1) {
    return { matchType: 'ambiguous', item: null, candidates };
  }

  return { matchType: 'none', item: null, candidates: [] };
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

function getMissingOrderState(answers = {}) {
  if (!Array.isArray(answers.items) || !answers.items.length) return RESTAURANT_STATES.MENU_SELECTION;
  if (!answers.orderType) return RESTAURANT_STATES.DELIVERY_OR_PICKUP;
  if (answers.orderType === 'delivery' && !answers.address) return RESTAURANT_STATES.DELIVERY_ADDRESS;
  if (!answers.name) return RESTAURANT_STATES.CUSTOMER_NAME;
  if (!answers.phone) return RESTAURANT_STATES.CONTACT_NUMBER;
  return RESTAURANT_STATES.CUSTOMER_CONFIRMATION;
}

function promptForState(state, answers = {}, settings = {}) {
  if (state === RESTAURANT_STATES.CUSTOMER_NAME) {
    return 'Bilkul! Sabse pehle apna naam batayiye. 😊';
  }
  if (state === RESTAURANT_STATES.MENU_SELECTION) {
    return 'Aap kya order karna chahenge? Menu dekhne ke liye *MENU* likhein.';
  }
  if (state === RESTAURANT_STATES.QUANTITY) {
    return `Zaroor! Aap kitne *${answers.pendingItem?.name || 'item'}* order karna chahenge?`;
  }
  if (state === RESTAURANT_STATES.DELIVERY_OR_PICKUP) {
    return 'Aap *Delivery* chahenge ya *Pickup*? (Aur item add karne ke liye item ka naam bhi likh sakte hain)';
  }
  if (state === RESTAURANT_STATES.DELIVERY_ADDRESS) {
    return 'Apna complete delivery address share kijiye.';
  }
  if (state === RESTAURANT_STATES.CONTACT_NUMBER) {
    const pickupNote = answers.orderType === 'pickup' && settings?.businessAddress
      ? `Theek hai! Aapka order Pickup ke liye rahega (Pickup location: ${settings.businessAddress}).\n\n`
      : answers.orderType === 'pickup'
        ? 'Theek hai! Aapka order Pickup ke liye rahega.\n\n'
        : '';
    return `${pickupNote}Apna 10-digit mobile number share kijiye. 😊`;
  }
  if (state === RESTAURANT_STATES.CUSTOMER_CONFIRMATION) {
    return buildOrderSummary(answers);
  }
  return 'Aap kya order karna chahenge?';
}

async function advanceOrderState(businessId, jid, answers, settings = {}) {
  const nextState = getMissingOrderState(answers);
  const awaitingConf = nextState === RESTAURANT_STATES.CUSTOMER_CONFIRMATION;
  if (awaitingConf && !answers.confirmationNonce) {
    answers.confirmationNonce = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  }
  await repo.upsertConversation(businessId, jid, {
    flowId: 'product_order',
    answers: { ...answers, state: nextState },
    awaitingConfirmation: awaitingConf
  });
  return {
    handled: true,
    reply: promptForState(nextState, answers, settings)
  };
}

async function handleOrderStep({ businessId, jid, text, conv, contact, settings = {}, products = [] }) {
  const answers = { ...(conv.answers || {}) };
  if (!Array.isArray(answers.items)) answers.items = [];
  const state = answers.state || (conv.awaiting_confirmation ? RESTAURANT_STATES.CUSTOMER_CONFIRMATION : RESTAURANT_STATES.CUSTOMER_NAME);
  const normalized = normalizeText(text);

  // Mid-flow Menu Request without corrupting current order state!
  if (isMenuQuery(text)) {
    const menuMsg = formatRestaurantMenu(products);
    const resumeHint = state === RESTAURANT_STATES.CUSTOMER_NAME
      ? '\n\n(Order ke liye apna naam batayiye)'
      : state === RESTAURANT_STATES.DELIVERY_ADDRESS
        ? '\n\n(Aap apna delivery address bhi share kar sakte hain)'
        : state === RESTAURANT_STATES.CONTACT_NUMBER
          ? '\n\n(Aap apna 10-digit mobile number bhi share kar sakte hain)'
          : '';
    return { handled: true, reply: `${menuMsg}${resumeHint}` };
  }

  // Controlled field correction commands
  if (/^(change|edit)\s+(name|address|phone|number|mobile|items|menu|delivery|pickup)$/i.test(normalized)) {
    const field = normalized.split(' ')[1];
    if (field === 'name') {
      delete answers.name;
      return advanceOrderState(businessId, jid, answers, settings);
    }
    if (field === 'address' || field === 'delivery' || field === 'pickup') {
      delete answers.address;
      delete answers.orderType;
      return advanceOrderState(businessId, jid, answers, settings);
    }
    if (field === 'phone' || field === 'number' || field === 'mobile') {
      delete answers.phone;
      return advanceOrderState(businessId, jid, answers, settings);
    }
    if (field === 'items' || field === 'menu') {
      answers.items = [];
      delete answers.pendingItem;
      return advanceOrderState(businessId, jid, answers, settings);
    }
  }

  // STATE: CUSTOMER_CONFIRMATION / ORDER_REVIEW
  if (conv.awaiting_confirmation || state === RESTAURANT_STATES.CUSTOMER_CONFIRMATION) {
    if (YES_WORDS.has(normalized)) {
      // Revalidate every required field before submission!
      const missingState = getMissingOrderState(answers);
      if (missingState !== RESTAURANT_STATES.CUSTOMER_CONFIRMATION) {
        return advanceOrderState(businessId, jid, answers, settings);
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
    const matched = matchMenuProduct(text, products);
    if (matched.matchType === 'unavailable') {
      return {
        handled: true,
        reply: `Maaf kijiye, *${matched.item.name}* abhi available nahi hai. Kripya menu mein se koi aur item chunein.`
      };
    }
    if (matched.matchType === 'ambiguous') {
      const list = matched.candidates.map((c, i) => `${i + 1}. ${c.name}${c.price ? ` – ₹${c.price}` : ''}`).join('\n');
      return {
        handled: true,
        reply: `Aap inmein se kaunsa item chahenge?\n\n${list}\n\nKripya poora item name likhein.`
      };
    }
    if (matched.matchType === 'none') {
      return {
        handled: true,
        reply: 'Maaf kijiye, ye item hamare menu mein nahi mila. Kripya sahi item name likhein ya *MENU* likhkar available items dekhein.'
      };
    }

    const item = matched.item;
    answers.pendingItem = { id: item.id, name: item.name, unitPrice: Number(item.price || 0) || 0 };
    // Check if user already included a quantity in the same message (e.g. "2 Paneer Pizza")
    const inlineQtyMatch = text.match(/^\s*(\d{1,2})\s+[a-zA-Z]/);
    if (inlineQtyMatch) {
      const qty = parseQuantityText(inlineQtyMatch[1]);
      if (qty) {
        const existingIdx = answers.items.findIndex(x => x.name === item.name);
        if (existingIdx >= 0) answers.items[existingIdx].quantity += qty;
        else answers.items.push({ ...answers.pendingItem, quantity: qty });
        delete answers.pendingItem;
        return advanceOrderState(businessId, jid, answers, settings);
      }
    }

    answers.state = RESTAURANT_STATES.QUANTITY;
    await repo.upsertConversation(businessId, jid, { answers });
    return {
      handled: true,
      reply: `Zaroor! Aap kitne *${item.name}* order karna chahenge?`
    };
  }

  // STATE: QUANTITY
  if (state === RESTAURANT_STATES.QUANTITY) {
    const qty = parseQuantityText(text);
    if (!qty) {
      return {
        handled: true,
        reply: `Kripya *${answers.pendingItem?.name || 'item'}* ki sahi quantity batayein (1 se ${MAX_ITEM_QTY} ke beech, jaise 1 ya 2).`
      };
    }
    const pending = answers.pendingItem;
    if (!pending) {
      return advanceOrderState(businessId, jid, answers, settings);
    }
    const existingIdx = answers.items.findIndex(x => x.name === pending.name);
    if (existingIdx >= 0) {
      answers.items[existingIdx].quantity += qty;
    } else {
      answers.items.push({ ...pending, quantity: qty });
    }
    delete answers.pendingItem;
    return advanceOrderState(businessId, jid, answers, settings);
  }

  // STATE: DELIVERY_OR_PICKUP (also allows adding another menu item seamlessly!)
  if (state === RESTAURANT_STATES.DELIVERY_OR_PICKUP) {
    const mode = parseDeliveryMode(text);
    if (mode) {
      answers.orderType = mode;
      if (mode === 'pickup') {
        answers.address = '';
      }
      return advanceOrderState(businessId, jid, answers, settings);
    }

    // Check if customer wants to add another menu item before choosing delivery/pickup
    const matched = matchMenuProduct(text, products);
    if (matched.matchType === 'exact') {
      answers.pendingItem = { id: matched.item.id, name: matched.item.name, unitPrice: Number(matched.item.price || 0) || 0 };
      answers.state = RESTAURANT_STATES.QUANTITY;
      await repo.upsertConversation(businessId, jid, { answers });
      return { handled: true, reply: `Zaroor! Aap kitne *${matched.item.name}* order karna chahenge?` };
    }
    if (matched.matchType === 'unavailable') {
      return {
        handled: true,
        reply: `Maaf kijiye, *${matched.item.name}* abhi available nahi hai. Kripya *Delivery* ya *Pickup* batayein, ya koi aur available item chunein.`
      };
    }

    return {
      handled: true,
      reply: 'Kripya batayein: aap *Delivery* chahenge ya *Pickup*?'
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
  isMenuQuery,
  formatRestaurantMenu,
  matchMenuProduct,
  parseQuantityText,
  parseDeliveryMode,
  validateDeliveryAddress,
  computeOrderTotals,
  buildOrderSummary,
  handleOrderStep,
  handleTableBookingStep
};
