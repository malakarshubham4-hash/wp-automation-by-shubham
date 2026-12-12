const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TEST_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-maharaj-price-'));
process.env.SKIP_WA_START = '1';
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = TEST_ROOT;
process.env.JWT_SECRET = 'test-price-suite-secret';
process.env.SUPER_ADMIN_EMAIL = 'sa@price.test';
process.env.SUPER_ADMIN_PASSWORD = 'SuperPrice!2026';

const db = require('../src/db/client');
const { startServer } = require('../src/server');
const waManager = require('../src/whatsapp/manager');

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

  const saToken = (await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'sa@price.test', password: 'SuperPrice!2026' })
  })).body.token;

  // Tenant A: Restaurant with specific menu items
  const bizA = (await reqJson(base, '/api/superadmin/businesses', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({
      name: 'Shivam Restaurant',
      businessType: 'restaurant',
      adminEmail: 'ownerA@price.test',
      adminPassword: 'OwnerAPass!2026'
    })
  })).body.business.id;

  // Tenant B: Separate restaurant (for tenant isolation check on prices!)
  const bizB = (await reqJson(base, '/api/superadmin/businesses', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({
      name: 'Other Restaurant',
      businessType: 'restaurant',
      adminEmail: 'ownerB@price.test',
      adminPassword: 'OwnerBPass!2026'
    })
  })).body.business.id;

  const tokA = (await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'ownerA@price.test', password: 'OwnerAPass!2026' })
  })).body.token;

  const tokB = (await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'ownerB@price.test', password: 'OwnerBPass!2026' })
  })).body.token;

  const addItem = async (tok, item) => reqJson(base, '/api/products', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok },
    body: JSON.stringify(item)
  });

  await addItem(tokA, {
    name: 'Butter Paneer Masala',
    price: '280',
    category: 'Main Course',
    vegType: 'veg',
    description: 'Rich creamy tomato cashew gravy with soft paneer cubes',
    aliases: ['butter paneer', 'paneer butter masala'],
    available: true
  });
  await addItem(tokA, { name: 'Paneer Pizza', price: '180', category: 'Pizza', vegType: 'veg', description: '8-inch crust topped with spiced paneer', available: true });
  await addItem(tokA, { name: 'Cold Coffee', price: '110', category: 'Beverages', vegType: 'veg', aliases: ['coffee'], available: true });
  await addItem(tokA, { name: 'Dal Tadka', price: '', category: 'Main Course', vegType: 'veg', available: true }); // Price missing!
  await addItem(tokA, { name: 'Mango Lassi', price: '95', category: 'Beverages', vegType: 'veg', available: false }); // Inactive!
  await addItem(tokA, { name: 'Veg Biryani', price: '210', category: 'Rice', vegType: 'veg', available: true });
  await addItem(tokA, { name: 'Chicken Biryani', price: '260', category: 'Rice', vegType: 'non-veg', available: true });

  // Tenant B has a different price for Butter Paneer Masala
  await addItem(tokB, { name: 'Butter Paneer Masala', price: '499', category: 'Main Course', available: true });

  let seq = 1;
  const sendWa = async (bizId, jid, text) => {
    await waManager.handleRawUpsertMessage(bizId, {
      key: { remoteJid: jid, id: `p_${seq++}`, fromMe: false },
      message: { conversation: text }
    });
    return outbound.filter(m => m.businessId === bizId && m.to === jid).slice(-1)[0]?.text || '';
  };

  let passed = 0;
  async function testCase(name, fn) {
    await fn();
    console.log(`PASS: ${name}`);
    passed++;
  }

  // 1. "Butter paneer masala price kitna hai?"
  await testCase('1. Butter paneer masala price kitna hai? -> returns ONLY specific ₹280 price (NOT full menu)', async () => {
    const r = await sendWa(bizA, '919810000001@s.whatsapp.net', 'Butter paneer masala price kitna hai?');
    assert(r.includes('Butter Paneer Masala ka price ₹280 hai'), `Got: ${r}`);
    assert(!r.includes('Veg Biryani') && !r.includes('Cold Coffee'), 'Must NOT dump full menu!');
  });

  // 2. "Paneer pizza kitne ka hai?"
  await testCase('2. Paneer pizza kitne ka hai? -> returns ₹180 price', async () => {
    const r = await sendWa(bizA, '919810000002@s.whatsapp.net', 'Paneer pizza kitne ka hai?');
    assert(r.includes('Paneer Pizza ka price ₹180 hai'));
    assert(!r.includes('Butter Paneer Masala'));
  });

  // 3. "Coffee ka rate batao." (alias match + Hinglish rate query)
  await testCase('3. Coffee ka rate batao -> matches Cold Coffee via alias & returns ₹110', async () => {
    const r = await sendWa(bizA, '919810000003@s.whatsapp.net', 'Coffee ka rate batao.');
    assert(r.includes('Cold Coffee ka price ₹110 hai'), `Got: ${r}`);
  });

  // 4. "Menu batao."
  await testCase('4. Menu batao -> returns complete active menu (excluding inactive Mango Lassi)', async () => {
    const r = await sendWa(bizA, '919810000004@s.whatsapp.net', 'Menu batao.');
    assert(r.includes('Butter Paneer Masala') && r.includes('Paneer Pizza') && r.includes('Cold Coffee'));
    assert(!r.includes('Mango Lassi'), 'Inactive item must not appear in available menu');
  });

  // 5. "Butter paneer masala available hai?"
  await testCase('5. Butter paneer masala available hai? -> checks actual availability', async () => {
    const r = await sendWa(bizA, '919810000005@s.whatsapp.net', 'Butter paneer masala available hai?');
    assert(r.includes('Butter Paneer Masala') && r.includes('available hai') && r.includes('₹280'));
  });

  // 6. "Butter paneer masala mein kya hota hai?"
  await testCase('6. Butter paneer masala mein kya hota hai? -> returns configured item info only', async () => {
    const r = await sendWa(bizA, '919810000006@s.whatsapp.net', 'Butter paneer masala mein kya hota hai?');
    assert(r.includes('Butter Paneer Masala') && r.includes('Rich creamy tomato cashew gravy'));
    assert(!r.includes('Cold Coffee'));
  });

  // 7. Product not found
  await testCase('7. Product not found -> polite not found response without sending full menu', async () => {
    const r = await sendWa(bizA, '919810000007@s.whatsapp.net', 'Lobster Thermidor price kitna hai?');
    assert(r.includes('current menu mein ye item nahi mila'));
    assert(!r.includes('Paneer Pizza'));
  });

  // 8. Price missing
  await testCase('8. Price missing -> never invents price or returns ₹0', async () => {
    const r = await sendWa(bizA, '919810000008@s.whatsapp.net', 'Dal Tadka price kitna hai?');
    assert(r.includes('price abhi confirm nahi hai') && !r.includes('₹0'));
  });

  // 9. Multiple similar product names
  await testCase('9. Multiple similar product names -> asks clarification instead of guessing', async () => {
    const r = await sendWa(bizA, '919810000009@s.whatsapp.net', 'Biryani ka price kitna hai?');
    assert(r.includes('Veg Biryani') && r.includes('Chicken Biryani'));
    assert(!r.includes('Biryani ka price ₹'));
  });

  // 10. Product with inactive status
  await testCase('10. Product with inactive status -> truthful unavailable response', async () => {
    const r1 = await sendWa(bizA, '919810000010@s.whatsapp.net', 'Mango Lassi available hai?');
    assert(r1.includes('available nahi hai'));
    const r2 = await sendWa(bizA, '919810000010@s.whatsapp.net', 'Mango Lassi price kitna hai?');
    assert(r2.includes('available nahi hai'));
  });

  // 11. Customer asks price followed by order request + mid-flow price question preserves order state
  await testCase('11. Price query followed by order request + mid-flow price check keeps order state intact', async () => {
    const jid = '919810000011@s.whatsapp.net';
    const r1 = await sendWa(bizA, jid, 'Butter paneer price kitna hai?');
    assert(r1.includes('₹280'));

    // Customer says "Yes" -> starts ordering Butter Paneer Masala -> asks quantity
    const r2 = await sendWa(bizA, jid, 'Yes');
    assert(r2.includes('Butter Paneer Masala') && r2.includes('kitne'));

    // Quantity -> Delivery -> asks Delivery Address
    await sendWa(bizA, jid, '2');
    const r3 = await sendWa(bizA, jid, 'Delivery');
    assert(r3.includes('delivery address'));

    // Mid-flow unrelated price query must answer Coffee price AND preserve order state!
    const r4 = await sendWa(bizA, jid, 'Coffee ka rate batao');
    assert(r4.includes('Cold Coffee ka price ₹110 hai') && r4.includes('delivery address'));

    // Finish remaining steps cleanly
    await sendWa(bizA, jid, '45 Park Street, Kolkata');
    await sendWa(bizA, jid, 'Rahul Sen');
    const summary = await sendWa(bizA, jid, '9876543210');
    assert(summary.includes('Butter Paneer Masala x 2 (₹560)') && summary.includes('Total: ₹560'));
    const submit = await sendWa(bizA, jid, 'YES');
    assert(submit.includes('Order ID:') && submit.includes('staff ke approval mein hai'));
  });

  // 12. Two customers ask different product prices simultaneously (plus tenant isolation check)
  await testCase('12. Two customers ask different product prices simultaneously + tenant price isolation', async () => {
    const c1 = '919810000012@s.whatsapp.net';
    const c2 = '919810000013@s.whatsapp.net';
    const cTenantB = '919810000014@s.whatsapp.net';

    await Promise.all([
      waManager.handleRawUpsertMessage(bizA, { key: { remoteJid: c1, id: 'sim_p1', fromMe: false }, message: { conversation: 'Paneer pizza kitne ka hai?' } }),
      waManager.handleRawUpsertMessage(bizA, { key: { remoteJid: c2, id: 'sim_p2', fromMe: false }, message: { conversation: 'Buter paner masala price kitna hai?' } }),
      waManager.handleRawUpsertMessage(bizB, { key: { remoteJid: cTenantB, id: 'sim_p3', fromMe: false }, message: { conversation: 'Butter paneer masala price kitna hai?' } })
    ]);

    const rep1 = outbound.filter(m => m.businessId === bizA && m.to === c1).slice(-1)[0].text;
    const rep2 = outbound.filter(m => m.businessId === bizA && m.to === c2).slice(-1)[0].text;
    const repB = outbound.filter(m => m.businessId === bizB && m.to === cTenantB).slice(-1)[0].text;

    assert(rep1.includes('Paneer Pizza ka price ₹180 hai'));
    assert(rep2.includes('Butter Paneer Masala ka price ₹280 hai'), `Fuzzy match failed: ${rep2}`);
    assert(repB.includes('₹499') && !repB.includes('₹280'), 'Tenant B must see only its own ₹499 price');
  });

  // 13. Same-name variant disambiguation ("150 wala", "1", "parcel", "Veg thali 150") even right after Menu
  await testCase('13. Same-name item disambiguation ("150 wala", "1", "parcel", "Veg thali 150") works seamlessly', async () => {
    await addItem(tokA, { name: 'VEG THALI', price: '150', category: 'THALI', vegType: 'veg', description: '', available: true });
    await addItem(tokA, { name: 'VEG THALI', price: '170', category: 'THALI', vegType: 'veg', description: 'PARCEL', available: true });

    // Customer A asks Menu first (sets menu_shown_at), then "Veg thali", then "150 wala"
    const j1 = '919810000015@s.whatsapp.net';
    await sendWa(bizA, j1, 'Menu batao');
    const a1 = await sendWa(bizA, j1, 'Veg thali');
    assert(a1.includes('1. VEG THALI') && a1.includes('150') && a1.includes('2. VEG THALI (PARCEL)') && a1.includes('170'), `Got: ${a1}`);
    const a2 = await sendWa(bizA, j1, '150 wala');
    assert(a2.includes('kitne') && a2.includes('VEG THALI') && a2.includes('150'), `Expected qty prompt for ₹150 VEG THALI, got: ${a2}`);

    // Customer B chooses by option number "1"
    const j2 = '919810000016@s.whatsapp.net';
    await sendWa(bizA, j2, 'Veg thali');
    const b2 = await sendWa(bizA, j2, '1');
    assert(b2.includes('kitne') && b2.includes('VEG THALI') && b2.includes('150'), `Got: ${b2}`);

    // Customer C specifies rate inline: "Veg thali 150"
    const j3 = '919810000017@s.whatsapp.net';
    const c1 = await sendWa(bizA, j3, 'Veg thali 150');
    assert(c1.includes('kitne') && c1.includes('VEG THALI'), `Expected immediate ₹150 selection, got: ${c1}`);

    // Customer D chooses variant description "parcel" and price query disambiguation by "2"
    const j4 = '919810000018@s.whatsapp.net';
    const d1 = await sendWa(bizA, j4, 'Veg thali price kitna hai?');
    assert(d1.includes('1. VEG THALI') && d1.includes('2. VEG THALI (PARCEL)'), `Got: ${d1}`);
    const d2 = await sendWa(bizA, j4, '2');
    assert(d2.includes('VEG THALI ka price ₹170 hai'), `Got: ${d2}`);
  });

  server.close();
  await db.closeDb();
  fs.rmSync(TEST_ROOT, { recursive: true, force: true });
  console.log(`\nMenu Price Suite: ${passed} passed, 0 failed out of 13 test cases.`);
}

run().catch(err => {
  console.error('MENU PRICE SUITE FAILED:', err);
  process.exit(1);
});
