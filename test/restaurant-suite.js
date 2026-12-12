const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TEST_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-maharaj-resto-'));
process.env.SKIP_WA_START = '1';
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = TEST_ROOT;
process.env.JWT_SECRET = 'test-resto-suite-secret';
process.env.SUPER_ADMIN_EMAIL = 'sa@resto.test';
process.env.SUPER_ADMIN_PASSWORD = 'SuperResto!2026';

const db = require('../src/db/client');
const { startServer } = require('../src/server');
const waManager = require('../src/whatsapp/manager');
const { parseIndianMobile, validateCustomerName, cleanPhone } = require('../src/utils/text');
const { parseQuantityText, parseDeliveryMode, validateDeliveryAddress } = require('../src/automation/restaurant');

async function reqJson(base, url, opts = {}) {
  const res = await fetch(base + url, opts);
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body };
}

async function run() {
  const outbound = [];
  waManager.testTransport = async (businessId, to, text) => {
    const id = `mock_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    outbound.push({ businessId, to, text, id });
    return { id };
  };

  const { server, port } = await startServer({
    port: 0,
    skipSignalHandlers: true,
    dbOptions: { pgDataDir: ':memory:', forceEmbedded: true }
  });
  const base = `http://127.0.0.1:${port}`;

  // Login Super Admin & provision restaurant tenant with real menu items
  const saLogin = await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'sa@resto.test', password: 'SuperResto!2026' })
  });
  const saToken = saLogin.body.token;

  const bizCreate = await reqJson(base, '/api/superadmin/businesses', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({
      name: 'BOT MAHARAJ Restaurant',
      businessType: 'restaurant',
      subscriptionPlan: 'pro',
      adminEmail: 'owner@maharajresto.test',
      adminPassword: 'RestoOwner!2026'
    })
  });
  const bizId = bizCreate.body.business.id;

  const ownerToken = (await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'owner@maharajresto.test', password: 'RestoOwner!2026' })
  })).body.token;

  // Seed menu items (including an unavailable item and multiple pizzas for ambiguity check)
  const addMenu = async item => reqJson(base, '/api/products', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + ownerToken },
    body: JSON.stringify(item)
  });
  await addMenu({ name: 'Paneer Pizza', price: '180', category: 'Pizza', vegType: 'veg', available: true });
  await addMenu({ name: 'Veg Burger', price: '90', category: 'Burgers', vegType: 'veg', available: true });
  await addMenu({ name: 'Chicken Roll', price: '120', category: 'Rolls', vegType: 'non-veg', available: true });
  await addMenu({ name: 'Mango Shake', price: '110', category: 'Drinks', vegType: 'veg', available: false });

  await reqJson(base, '/api/settings', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + ownerToken },
    body: JSON.stringify({ businessAddress: 'Shop 12, Park Street, Kolkata' })
  });

  let msgSeq = 1;
  const sendWa = async (jid, text) => {
    await waManager.handleRawUpsertMessage(bizId, {
      key: { remoteJid: jid, id: `t_${msgSeq++}`, fromMe: false },
      message: { conversation: text }
    });
    return outbound.filter(m => m.businessId === bizId && m.to === jid).slice(-1)[0]?.text || '';
  };

  let passed = 0;
  function check(label, fn) {
    return Promise.resolve().then(fn).then(() => {
      console.log(`PASS: ${label}`);
      passed++;
    });
  }

  // === UNIT & VALIDATION CASES (7-10, 17-29) ===
  await check('Cases 7-10: Customer Name Validation rejects Hello, Menu batao, digits & accepts multi-word names', () => {
    assert.strictEqual(validateCustomerName('Hello'), null);
    assert.strictEqual(validateCustomerName('Hi'), null);
    assert.strictEqual(validateCustomerName('Namaste'), null);
    assert.strictEqual(validateCustomerName('Menu batao'), null);
    assert.strictEqual(validateCustomerName('Price batao'), null);
    assert.strictEqual(validateCustomerName('Order'), null);
    assert.strictEqual(validateCustomerName('12345'), null);
    assert.strictEqual(validateCustomerName('@@##'), null);
    assert.strictEqual(validateCustomerName('Rahul Kumar Sharma'), 'Rahul Kumar Sharma');
  });

  await check('Cases 17-22: Indian Mobile Validation & LID separation', () => {
    assert.strictEqual(parseIndianMobile('9876543210'), '+919876543210');
    assert.strictEqual(parseIndianMobile('+919876543210'), '+919876543210');
    assert.strictEqual(parseIndianMobile('919876543210'), '+919876543210');
    assert.strictEqual(parseIndianMobile('9198765432109'), null, '13-digit invalid number must fail');
    assert.strictEqual(parseIndianMobile('98765abcde'), null, 'Alphabetic mobile must fail');
    assert.strictEqual(parseIndianMobile('1234567890'), null, 'Invalid prefix < 6 must fail');
    assert.strictEqual(parseIndianMobile('9999999999'), null, 'Repeated digits must fail');
    assert.strictEqual(cleanPhone('12345678901234@lid'), '', 'WhatsApp LID must not be treated as mobile');
  });

  await check('Cases 23-29: Delivery/Pickup normalization, Address & Quantity validation', () => {
    assert.strictEqual(parseDeliveryMode('Self'), 'pickup');
    assert.strictEqual(parseDeliveryMode('Pickup'), 'pickup');
    assert.strictEqual(parseDeliveryMode('Takeaway'), 'pickup');
    assert.strictEqual(parseDeliveryMode('Khud le jaunga'), 'pickup');
    assert.strictEqual(parseDeliveryMode('Home delivery'), 'delivery');
    assert.strictEqual(validateDeliveryAddress('Self'), null);
    assert.strictEqual(validateDeliveryAddress('ok'), null);
    assert.strictEqual(validateDeliveryAddress('45 MG Road, Sector 5, Kolkata'), '45 MG Road, Sector 5, Kolkata');
    assert.strictEqual(parseQuantityText('0'), null);
    assert.strictEqual(parseQuantityText('-2'), null);
    assert.strictEqual(parseQuantityText('abc'), null);
    assert.strictEqual(parseQuantityText('999'), null);
    assert.strictEqual(parseQuantityText('2'), 2);
  });

  // === CONVERSATION INTRODUCTION CASES (1-6) ===
  await check('Cases 1-6: Hi/Hello/Namaste Hinglish intros (new vs returning, never Hello as name)', async () => {
    const j1 = '919800110001@s.whatsapp.net';
    const r1 = await sendWa(j1, 'Hi');
    assert(r1.includes('Namaste!') && r1.includes('aapka swagat hai') && r1.includes('order karna chahenge'));
    const r2 = await sendWa(j1, 'Hello');
    assert(r2.includes('wapas aane par swagat hai') && !r2.includes('Main aapko menu, prices'));

    const j2 = '919800110002@s.whatsapp.net';
    const r3 = await sendWa(j2, 'Namaste');
    assert(r3.includes('Namaste!') && r3.includes('swagat hai'));

    // Ensure contact name was NOT set to Hi/Hello/Namaste
    const contacts = (await reqJson(base, '/api/contacts', { headers: { authorization: 'Bearer ' + ownerToken } })).body.contacts;
    assert.strictEqual(contacts.find(c => c.jid === j1).name, '');
    assert.strictEqual(contacts.find(c => c.jid === j2).name, '');
  });

  // === COMPLETE PART 11 + MULTI-ITEM + VALIDATION FLOW (11-16, 30-39) ===
  await check('Cases 11-16 & 30-38: Full Hinglish flow, Menu batao, Pizza chahiye, Self Pickup, Invalid mobile/qty rejection, Multi-item totals, YES pending, Staff Accept/Reject', async () => {
    const c1 = '919800220001@s.whatsapp.net';

    // 1. Hi
    let reply = await sendWa(c1, 'Hi');
    assert(reply.includes('aapka swagat hai'));

    // 2. Menu batao (must show menu with real prices, NOT create order)
    reply = await sendWa(c1, 'Menu batao');
    assert(reply.includes('Paneer Pizza') && reply.includes('₹180') && reply.includes('Veg Burger') && reply.includes('₹90'));
    assert(!reply.includes('Mango Shake'), 'Unavailable Mango Shake must not be listed in available menu');

    // 3. Unavailable item check
    reply = await sendWa(c1, 'Mango Shake');
    assert(reply.toLowerCase().includes('available nahi hai'));

    // 4. Invalid item check
    reply = await sendWa(c1, 'Unicorn Cake');
    assert(!reply.includes('kitne'), 'Unknown item must not advance to quantity');

    // 5. "Pizza chahiye" -> matches Paneer Pizza -> asks quantity
    reply = await sendWa(c1, 'Pizza chahiye');
    assert(reply.includes('Paneer Pizza') && reply.includes('kitne'));

    // 6. Invalid quantity "0" & "-2" rejected
    reply = await sendWa(c1, '0');
    assert(reply.includes('sahi quantity'));
    reply = await sendWa(c1, '-2');
    assert(reply.includes('sahi quantity'));

    // 7. Valid quantity "2" -> asks Delivery or Pickup (and allows adding second item!)
    reply = await sendWa(c1, '2');
    assert(reply.includes('Delivery') && reply.includes('Pickup'));

    // 8. Add second item "Veg Burger" -> asks quantity -> "1"
    reply = await sendWa(c1, 'Veg Burger');
    assert(reply.includes('Veg Burger') && reply.includes('kitne'));
    reply = await sendWa(c1, '1');
    assert(reply.includes('Delivery') && reply.includes('Pickup'));

    // 9. "Self" -> sets PICKUP (does NOT treat Self as address!) -> asks Name (since not collected yet)
    reply = await sendWa(c1, 'Self');
    assert(reply.includes('naam batayiye'));

    // 10. Reject "Hello" and "Menu batao" when asking for Name!
    reply = await sendWa(c1, 'Hello');
    assert(reply.includes('sahi naam'));
    reply = await sendWa(c1, 'Menu batao');
    assert(reply.includes('Paneer Pizza') && reply.includes('naam batayiye'));

    // 11. Valid Name -> asks 10-digit mobile
    reply = await sendWa(c1, 'Rahul Sharma');
    assert(reply.includes('Pickup') && reply.includes('mobile number'));

    // 12. Reject 13-digit invalid mobile & alphabetic mobile
    reply = await sendWa(c1, '9198765432109');
    assert(reply.includes('valid 10-digit'));
    reply = await sendWa(c1, '98765abcde');
    assert(reply.includes('valid 10-digit'));

    // 13. Valid 10-digit Indian mobile -> shows exact Final Order Summary with Subtotal & Total (2*180 + 1*90 = 450)
    reply = await sendWa(c1, '9876543210');
    assert(reply.includes('Rahul Sharma'));
    assert(reply.includes('Paneer Pizza x 2 (₹360)'));
    assert(reply.includes('Veg Burger x 1 (₹90)'));
    assert(reply.includes('Subtotal: ₹450') && reply.includes('Total: ₹450'));
    assert(reply.includes('Order Type: Pickup'));
    assert(!reply.includes('Address:'), 'Pickup summary must not show Delivery Address');
    assert(reply.includes('+919876543210'));

    // 14. Confirm YES -> saved as PENDING (never confirmed!)
    reply = await sendWa(c1, 'YES');
    assert(reply.includes('order request receive ho gayi hai') && reply.includes('Order ID:') && reply.includes('staff ke approval mein hai'));
    assert(!reply.toLowerCase().includes('order is confirmed'));

    const orders = (await reqJson(base, '/api/orders', { headers: { authorization: 'Bearer ' + ownerToken } })).body.orders;
    assert.strictEqual(orders.length, 1);
    const ord = orders[0];
    assert.strictEqual(ord.status, 'pending');
    assert.strictEqual(ord.order_type, 'pickup');
    assert.strictEqual(ord.total_amount, '450');

    // 15. Staff approves -> status becomes 'accepted' and exact Part 13 message sent + revenue updated!
    const accRes = await reqJson(base, `/api/orders/${ord.id}/status`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + ownerToken },
      body: JSON.stringify({ status: 'accepted' })
    });
    assert.strictEqual(accRes.status, 200);
    assert.strictEqual(accRes.body.order.status, 'accepted');
    const lastAcceptMsg = outbound.filter(m => m.to === c1).slice(-1)[0].text;
    assert(lastAcceptMsg.includes('Good news!') && lastAcceptMsg.includes(ord.id) && lastAcceptMsg.includes('accept kar liya hai'));

    // Verify analytics revenue reflects accepted order
    const ana = (await reqJson(base, '/api/analytics', { headers: { authorization: 'Bearer ' + ownerToken } })).body.analytics;
    assert.strictEqual(ana.totalRevenue, 450);
    assert.strictEqual(ana.acceptedOrders, 1);
  });

  // === DELIVERY ADDRESS + NO CANCELLATION + STAFF REJECTION + MID-FLOW INTERRUPTION ===
  await check('Cases 26-28, 34, 38: Delivery address validation, mid-flow Menu interruption, NO cancellation, & Staff Rejection', async () => {
    const c2 = '919800330001@s.whatsapp.net';
    await sendWa(c2, 'order');
    let r = await sendWa(c2, 'Priya Verma');
    assert(r.includes('kya order'));
    r = await sendWa(c2, 'Chicken Roll');
    r = await sendWa(c2, '3');
    r = await sendWa(c2, 'Home delivery');
    assert(r.includes('delivery address'));

    // Mid-flow Menu check without losing order state!
    r = await sendWa(c2, 'Menu batao');
    assert(r.includes('Chicken Roll') && r.includes('delivery address'));

    // Reject empty/invalid address
    r = await sendWa(c2, 'ok');
    assert(r.includes('poora aur sahi delivery address'));

    // Valid address -> asks mobile -> valid +91 -> summary -> NO cancels!
    r = await sendWa(c2, '22B Park Street, Kolkata');
    assert(r.includes('mobile number'));
    r = await sendWa(c2, '+919876543211');
    assert(r.includes('Subtotal: ₹360') && r.includes('Address: 22B Park Street, Kolkata'));
    r = await sendWa(c2, 'NO');
    assert(r.includes('cancel'));

    // Re-order and test Staff Rejection
    await sendWa(c2, '2 Chicken Roll');
    await sendWa(c2, 'Delivery');
    await sendWa(c2, '22B Park Street, Kolkata');
    await sendWa(c2, 'Priya Verma');
    await sendWa(c2, '919876543211');
    await sendWa(c2, 'YES');

    const orders = (await reqJson(base, '/api/orders?status=pending', { headers: { authorization: 'Bearer ' + ownerToken } })).body.orders;
    assert.strictEqual(orders.length, 1);
    const rejRes = await reqJson(base, `/api/orders/${orders[0].id}/status`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + ownerToken },
      body: JSON.stringify({ status: 'rejected' })
    });
    assert.strictEqual(rejRes.body.order.status, 'rejected');
    const rejMsg = outbound.filter(m => m.to === c2).slice(-1)[0].text;
    assert(rejMsg.includes('Sorry! Filhaal aapki order request accept nahi ho paayi'));
  });

  // === DUPLICATE ORDER SUBMISSION GUARD (Case 35) ===
  await check('Case 35: Duplicate order submission prevention via idempotency_key', async () => {
    const repo = require('../src/db/repositories');
    const o1 = await repo.createPendingOrder(bizId, {
      jid: '919800440001@s.whatsapp.net',
      customerName: 'Dup User',
      customerPhone: '+919876543212',
      itemsSummary: 'Paneer Pizza x 1',
      totalAmount: '180',
      orderType: 'pickup',
      idempotencyKey: 'dup_key_123'
    });
    const o2 = await repo.createPendingOrder(bizId, {
      jid: '919800440001@s.whatsapp.net',
      customerName: 'Dup User',
      customerPhone: '+919876543212',
      itemsSummary: 'Paneer Pizza x 1',
      totalAmount: '180',
      orderType: 'pickup',
      idempotencyKey: 'dup_key_123'
    });
    assert.strictEqual(o1.id, o2.id);
    assert.strictEqual(o2.duplicatePrevented, true);
  });

  await check('Case 36: "Iske saath aur kuch?" upsell prompt, Haan/Nahi add-more, and multi-item phrase ("aur"/"ke saath")', async () => {
    await addMenu({ name: 'VEG THALI', price: '150', category: 'THALI', vegType: 'veg', available: true });
    await addMenu({ name: 'VEG THALI', price: '170', category: 'THALI', vegType: 'veg', description: 'PARCEL', available: true });
    await addMenu({ name: 'Lassi', price: '50', category: 'Beverages', vegType: 'veg', available: true });

    const c3 = '919800550001@s.whatsapp.net';
    let r = await sendWa(c3, 'Veg thali');
    assert(r.includes('1. VEG THALI') && r.includes('2. VEG THALI (PARCEL)'));
    r = await sendWa(c3, '150 wala');
    assert(r.includes('kitne') && r.includes('VEG THALI'));
    r = await sendWa(c3, '1');
    assert(r.includes('VEG THALI x 1') && r.toLowerCase().includes('iske saath'), `Expected add-more combo prompt, got: ${r}`);

    // Customer says "Haan" -> suggests Beverages/real menu items!
    r = await sendWa(c3, 'Haan');
    assert(r.includes('Lassi') && r.includes('50'), `Expected Lassi suggestion, got: ${r}`);

    // Pick suggestion option 1 (Lassi) -> qty 2 -> running total ₹250!
    r = await sendWa(c3, '1');
    assert(r.includes('Lassi') && r.includes('kitne'), `Got: ${r}`);
    r = await sendWa(c3, '2');
    assert(r.includes('Total: ₹250') && r.toLowerCase().includes('iske saath'), `Got: ${r}`);

    // Customer says "Final" / "Ho gaya" / "Bas itna hi" -> prompts warmly for Delivery or Pickup!
    r = await sendWa(c3, 'Final');
    assert(r.includes('order ready hai') && r.includes('Delivery') && r.includes('Pickup'), `Got: ${r}`);

    // Test "Haa" during QUANTITY prompt + "Ho gaya" -> warm waiter phrasing + Delivery
    const c3b = '919800550003@s.whatsapp.net';
    r = await sendWa(c3b, 'Lassi');
    assert(r.includes('Lassi') && r.includes('kitne'));
    r = await sendWa(c3b, 'Haa');
    assert(r.includes('kitni quantity chahiye'), `Expected polite qty clarify for Haa, got: ${r}`);
    r = await sendWa(c3b, '1');
    assert(r.includes('Lassi x 1') && r.toLowerCase().includes('iske saath'), `Got: ${r}`);
    r = await sendWa(c3b, 'Ho gaya');
    assert(r.includes('Delivery') && r.includes('Pickup'), `Expected Ho gaya -> Delivery/Pickup, got: ${r}`);

    // Separate customer sends compound multi-item phrase directly: "1 Paneer Pizza ke saath 2 Lassi"
    const c4 = '919800550002@s.whatsapp.net';
    r = await sendWa(c4, '1 Paneer Pizza ke saath 2 Lassi');
    assert(r.includes('Paneer Pizza x 1, Lassi x 2') && r.includes('Total: ₹280') && r.toLowerCase().includes('iske saath'), `Got: ${r}`);
  });

  await check('Case 37: Chef food combinations (Soup -> Chinese/Rolls NOT Tea) & "Chowmin bhi" / "Noodles" alternatives + "Lassi bhi"', async () => {
    await addMenu({ name: 'TEA', price: '20', category: 'BEVERAGES', vegType: 'veg', available: true });
    await addMenu({ name: 'BLACK TEA', price: '20', category: 'BEVERAGES', vegType: 'veg', available: true });
    await addMenu({ name: 'VEG SOUP', price: '80', category: 'VEG SOUP', vegType: 'veg', available: true });
    await addMenu({ name: 'VEG MANCHURIYAN 1 PLET', price: '160', category: 'CHINESE VEG', vegType: 'veg', available: true });
    await addMenu({ name: 'VEG FRIED RICE 1 PLATE', price: '120', category: 'KHAYALI PULAW', vegType: 'veg', available: true });
    await addMenu({ name: 'VEG AMERICAN CHOUPSI 1 PLET', price: '190', category: 'CHINESE VEG', vegType: 'veg', available: true });

    const c5 = '919800550004@s.whatsapp.net';
    let r = await sendWa(c5, 'Veg soup');
    assert(r.includes('VEG SOUP') && r.includes('kitne'));
    r = await sendWa(c5, '1');
    // Must suggest Chinese pairing (Manchurian / Fried Rice), NOT Tea!
    assert(r.includes('VEG SOUP x 1') && (r.includes('MANCHURIYAN') || r.includes('CHOUPSI')), `Expected Soup combo suggestion, got: ${r}`);

    // Asking "Ha" for combination suggests Manchurian/Choupsi/Fried Rice, NOT BLACK TEA!
    r = await sendWa(c5, 'Ha');
    assert(r.includes('VEG MANCHURIYAN') && r.includes('VEG FRIED RICE'), `Expected Chinese combos, got: ${r}`);
    assert(!r.includes('BLACK TEA'), `Must NOT suggest Black Tea with Soup! Got: ${r}`);

    // Asking out-of-menu "Chowmin bhi" / "Noodles" explains honestly & suggests Chinese/Noodles alternatives!
    r = await sendWa(c5, 'Chowmin bhi');
    assert(r.includes('Chowmin') && r.includes('menu mein nahi hai') && r.includes('VEG AMERICAN CHOUPSI'), `Got: ${r}`);
    // Picking alternative 1 adds VEG AMERICAN CHOUPSI!
    r = await sendWa(c5, '1');
    assert(r.includes('VEG AMERICAN CHOUPSI') && r.includes('kitne'), `Got: ${r}`);
    r = await sendWa(c5, '1');
    assert(r.includes('Total: ₹270'), `Got: ${r}`);

    // Hinglish filler stopword "Lassi bhi" matches Lassi cleanly!
    r = await sendWa(c5, 'Lassi bhi');
    assert(r.includes('Lassi') && r.includes('kitne'), `Expected Lassi match for "Lassi bhi", got: ${r}`);
  });

  server.close();
  await db.closeDb();
  fs.rmSync(TEST_ROOT, { recursive: true, force: true });
  console.log(`\nRestaurant Suite: ${passed} checks passed, 0 failed.`);
}

run().catch(err => {
  console.error('RESTAURANT SUITE FAILED:', err);
  process.exit(1);
});
