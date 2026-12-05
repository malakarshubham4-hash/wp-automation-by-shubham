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
const { normalizeText, parsePhoneText, cleanPhone } = require('../utils/text');
const { YES_WORDS, NO_WORDS } = require('./dental');

function formatRestaurantMenu(products = []) {
  const available = (products || []).filter(p => p.available !== false);
  if (!available.length) {
    return 'Our menu is being updated right now. Please ask our staff for today\'s specials.';
  }

  const byCategory = new Map();
  for (const p of available) {
    const cat = p.category || 'Menu';
    if (!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat).push(p);
  }

  const lines = ['*Today\'s Menu*'];
  for (const [cat, items] of byCategory.entries()) {
    lines.push(`\n*${cat}*`);
    for (const item of items) {
      const vegTag = item.veg_type === 'veg' ? '[Veg]' : item.veg_type === 'non-veg' ? '[Non-Veg]' : '';
      const priceTag = item.price ? ` - ₹${item.price}` : '';
      const offerTag = item.special_offer ? ` (${item.special_offer})` : '';
      const desc = item.description ? `\n   _${item.description}_` : '';
      lines.push(`• ${item.name} ${vegTag}${priceTag}${offerTag}`.replace(/\s+/g, ' ').trim() + desc);
    }
  }
  lines.push('\nReply *ORDER* to place an order, or *BOOK* for a table reservation.');
  return lines.join('\n');
}

function buildOrderSummary(answers = {}) {
  return [
    `• Customer Name: ${answers.name}`,
    `• Items: ${answers.items}`,
    `• Quantity: ${answers.quantity}`,
    `• Delivery / Pickup: ${answers.address}`,
    `• Contact Number: ${answers.phone}`
  ].join('\n');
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

async function handleOrderStep({ businessId, jid, text, conv, contact, products = [] }) {
  const answers = { ...(conv.answers || {}) };
  const normalized = normalizeText(text);

  if (conv.awaiting_confirmation) {
    if (YES_WORDS.has(normalized)) {
      const matchedItems = (products || []).filter(p =>
        String(answers.items || '').toLowerCase().includes(String(p.name || '').toLowerCase())
      );
      const qtyNum = parseInt(String(answers.quantity || '1').replace(/\D/g, ''), 10) || 1;
      let totalEst = '';
      if (matchedItems.length === 1 && matchedItems[0].price) {
        totalEst = String(Number(matchedItems[0].price) * qtyNum);
      }

      const order = await repo.createPendingOrder(businessId, {
        jid,
        phone: cleanPhone(jid),
        customerName: answers.name,
        customerPhone: answers.phone,
        items: matchedItems.length
          ? matchedItems.map(m => ({ id: m.id, name: m.name, price: m.price, quantity: qtyNum }))
          : [{ name: answers.items, quantity: answers.quantity }],
        itemsSummary: `${answers.quantity} x ${answers.items}`,
        totalAmount: totalEst,
        deliveryAddress: answers.address,
        orderType: /^pickup$/i.test(String(answers.address).trim()) ? 'pickup' : 'delivery',
        details: answers
      });

      await repo.upsertContact(businessId, jid, {
        name: answers.name,
        status: 'qualified',
        tags: Array.from(new Set([...(contact?.tags || []), 'order', 'pending-approval'])),
        notes: `Order Pending (${order.id}): ${answers.quantity} x ${answers.items}`
      });

      await db.query(
        `INSERT INTO tasks (id, business_id, title, phone, due_at, done)
         VALUES ($1,$2,$3,$4,$5,FALSE)`,
        [`tsk_${Date.now()}`, businessId, `Approve order for ${answers.name}: ${answers.items}`, answers.phone, new Date().toISOString()]
      );

      await repo.upsertConversation(businessId, jid, {
        flowId: null,
        stepIndex: 0,
        answers: {},
        awaitingConfirmation: false
      });

      return {
        handled: true,
        reply: `Thank you ${answers.name}! Your order request (Ref: ${order.id.slice(-8).toUpperCase()}) is submitted with status PENDING.\n\nOur restaurant staff will verify and send your confirmation shortly.`
      };
    }

    if (NO_WORDS.has(normalized)) {
      await repo.upsertConversation(businessId, jid, {
        flowId: null,
        stepIndex: 0,
        answers: {},
        awaitingConfirmation: false
      });
      return { handled: true, reply: 'Order draft cancelled. Reply MENU or ORDER anytime to start again.' };
    }

    return {
      handled: true,
      reply: `Please review your order request:\n\n${buildOrderSummary(answers)}\n\nReply YES to submit to our team, or NO to cancel.`
    };
  }

  const stepIdx = Number(conv.step_index || 0);
  if (stepIdx === 0) {
    if (text.trim().length < 2) return { handled: true, reply: 'Please enter your full name.' };
    answers.name = text.trim();
    await repo.upsertConversation(businessId, jid, { stepIndex: 1, answers });
    if (answers.preselectedItem) {
      answers.items = answers.preselectedItem;
      await repo.upsertConversation(businessId, jid, { stepIndex: 2, answers });
      return { handled: true, reply: `Great! How many "${answers.items}" would you like to order?` };
    }
    return { handled: true, reply: 'What food item(s) would you like to order? (You can also reply MENU to view items)' };
  }

  if (stepIdx === 1) {
    if (text.trim().length < 2) return { handled: true, reply: 'Please enter the item name(s) you want to order.' };
    answers.items = text.trim();
    await repo.upsertConversation(businessId, jid, { stepIndex: 2, answers });
    return { handled: true, reply: 'How many quantities/portions would you like?' };
  }

  if (stepIdx === 2) {
    if (!text.trim()) return { handled: true, reply: 'Please specify quantity (e.g. 1, 2 plates).' };
    answers.quantity = text.trim();
    await repo.upsertConversation(businessId, jid, { stepIndex: 3, answers });
    return { handled: true, reply: 'Please share your delivery address, or reply PICKUP for self-pickup.' };
  }

  if (stepIdx === 3) {
    if (text.trim().length < 3) return { handled: true, reply: 'Please enter a valid delivery address or write PICKUP.' };
    answers.address = text.trim();
    await repo.upsertConversation(businessId, jid, { stepIndex: 4, answers });
    return { handled: true, reply: 'Please share your contact mobile number (e.g. 919876543210).' };
  }

  if (stepIdx === 4) {
    const phone = parsePhoneText(text);
    if (!phone) return { handled: true, reply: 'Please enter a valid 10-15 digit contact number.' };
    answers.phone = phone;
    await repo.upsertConversation(businessId, jid, {
      stepIndex: 5,
      answers,
      awaitingConfirmation: true
    });
    return {
      handled: true,
      reply: `Please review your order request:\n\n${buildOrderSummary(answers)}\n\nReply YES to submit to our staff, or NO to cancel.`
    };
  }

  return { handled: false };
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
        reply: `Thank you ${answers.name}! Your table reservation request (Ref: ${booking.id.slice(-8).toUpperCase()}) is submitted with status PENDING.\n\nOur staff will confirm availability shortly.`
      };
    }

    if (NO_WORDS.has(normalized)) {
      await repo.upsertConversation(businessId, jid, {
        flowId: null,
        stepIndex: 0,
        answers: {},
        awaitingConfirmation: false
      });
      return { handled: true, reply: 'Reservation draft cancelled. Reply BOOK anytime to start again.' };
    }

    return {
      handled: true,
      reply: `Please review your table reservation:\n\n${buildReservationSummary(answers, settings)}\n\nReply YES to submit to our staff, or NO to cancel.`
    };
  }

  const stepIdx = Number(conv.step_index || 0);
  if (stepIdx === 0) {
    if (text.trim().length < 2) return { handled: true, reply: 'Please share your full name.' };
    answers.name = text.trim();
    await repo.upsertConversation(businessId, jid, { stepIndex: 1, answers });
    return { handled: true, reply: 'What date would you like to reserve for? (e.g. Today, Tomorrow, Saturday, or 25/12/2026)' };
  }

  if (stepIdx === 1) {
    const d = parseDateText(text, tz);
    if (!d) return { handled: true, reply: 'Please enter a valid future date (e.g. Tomorrow or 25/12/2026).' };
    const availableSlots = slotsForDate(settings, d, []);
    if (!availableSlots.length) return { handled: true, reply: 'No reservation slots remain for that date. Please choose another date.' };
    answers.date = d;
    await repo.upsertConversation(businessId, jid, { stepIndex: 2, answers });
    const numbered = availableSlots.map((s, i) => `${i + 1}) ${s}`).join(', ');
    return {
      handled: true,
      reply: `What time should we reserve?\nAvailable slots for ${formatDateLabel(d, tz)}:\n${numbered}`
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
      return { handled: true, reply: `Please choose a valid time slot:\n${numbered}` };
    }
    answers.time = chosen;
    await repo.upsertConversation(businessId, jid, { stepIndex: 3, answers });
    return { handled: true, reply: 'For how many guests?' };
  }

  if (stepIdx === 3) {
    const g = parseInt(String(text).replace(/\D/g, ''), 10);
    if (!g || g < 1 || g > 100) return { handled: true, reply: 'Please enter a valid number of guests (e.g. 4).' };
    answers.people = String(g);
    await repo.upsertConversation(businessId, jid, { stepIndex: 4, answers });
    return { handled: true, reply: 'Please share your contact mobile number (e.g. 919876543210).' };
  }

  if (stepIdx === 4) {
    const phone = parsePhoneText(text);
    if (!phone) return { handled: true, reply: 'Please enter a valid 10-15 digit contact number.' };
    answers.phone = phone;
    await repo.upsertConversation(businessId, jid, {
      stepIndex: 5,
      answers,
      awaitingConfirmation: true
    });
    return {
      handled: true,
      reply: `Please review your table reservation:\n\n${buildReservationSummary(answers, settings)}\n\nReply YES to submit to our staff, or NO to cancel.`
    };
  }

  return { handled: false };
}

module.exports = {
  formatRestaurantMenu,
  handleOrderStep,
  handleTableBookingStep
};
