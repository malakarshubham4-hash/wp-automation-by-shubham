const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TEST_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-maharaj-qa-'));
process.env.SKIP_WA_START = '1';
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = TEST_ROOT;
process.env.JWT_SECRET = 'test-qa-suite-secret';
process.env.SUPER_ADMIN_EMAIL = 'sa@qa.test';
process.env.SUPER_ADMIN_PASSWORD = 'QaPassword!2026';

const db = require('../src/db/client');
const { startServer } = require('../src/server');
const waManager = require('../src/whatsapp/manager');

async function reqJson(base, url, opts = {}) {
  const res = await fetch(base + url, opts);
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body };
}

async function runQaSuite() {
  const outbound = [];
  waManager.testTransport = async (businessId, to, text) => {
    const id = `qa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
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
    body: JSON.stringify({ email: 'sa@qa.test', password: 'QaPassword!2026' })
  })).body.token;

  // Create Restaurant + Dental Clinic
  const restBiz = (await reqJson(base, '/api/superadmin/businesses', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({
      name: 'QA Bistro',
      businessType: 'restaurant',
      adminEmail: 'rest@qa.test',
      adminPassword: 'RestQa!2026'
    })
  })).body.business.id;

  const dentalBiz = (await reqJson(base, '/api/superadmin/businesses', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({
      name: 'QA Dental',
      businessType: 'dental_clinic',
      adminEmail: 'dental@qa.test',
      adminPassword: 'DentalQa!2026'
    })
  })).body.business.id;

  const restTok = (await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'rest@qa.test', password: 'RestQa!2026' })
  })).body.token;

  const dentalTok = (await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'dental@qa.test', password: 'DentalQa!2026' })
  })).body.token;

  const addItem = item => reqJson(base, '/api/products', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + restTok },
    body: JSON.stringify(item)
  });

  // Realistic multi-category menu mirroring Indian restaurant
  await addItem({ name: 'TEA', price: '20', category: 'BEVERAGES', vegType: 'veg', available: true });
  await addItem({ name: 'COLD DRINK', price: '20', category: 'BEVERAGES', vegType: 'veg', available: true });
  await addItem({ name: 'LASSI', price: '50', category: 'BEVERAGES', vegType: 'veg', available: true });
  await addItem({ name: 'VEG SOUP', price: '80', category: 'VEG SOUP', vegType: 'veg', available: true });
  await addItem({ name: 'VEG MANCHURIYAN 1 PLET', price: '160', category: 'CHINESE VEG', vegType: 'veg', available: true });
  await addItem({ name: 'PANEER CHILLI 1 PLET', price: '180', category: 'CHINESE VEG', vegType: 'veg', available: true });
  await addItem({ name: 'VEG AMERICAN CHOUPSI 1 PLET', price: '190', category: 'CHINESE VEG', vegType: 'veg', available: true });
  await addItem({ name: 'VEG FRIED RICE 1 PLATE', price: '120', category: 'KHAYALI PULAW', vegType: 'veg', available: true });
  await addItem({ name: 'CHIKEN CHILLI BONLESS 1 PLET', price: '220', category: 'CHINESE NONVEG', vegType: 'non-veg', available: true });
  await addItem({ name: 'PANEER BUTTER MASALA 1 PLET', price: '200', category: 'VEGITABLE', vegType: 'veg', available: true });
  await addItem({ name: 'BUTTER NAN 1 PIC', price: '40', category: 'TANDOORI BREAD', vegType: 'veg', available: true });
  await addItem({ name: 'TANDOORI ROTI 1 PIC', price: '15', category: 'TANDOORI BREAD', vegType: 'veg', available: true });
  await addItem({ name: 'JEERA RICE 1 PLATE', price: '110', category: 'KHAYALI PULAW', vegType: 'veg', available: true });
  await addItem({ name: 'VEG THALI', price: '150', category: 'THALI', vegType: 'veg', description: '', available: true });
  await addItem({ name: 'VEG THALI', price: '170', category: 'THALI', vegType: 'veg', description: 'PARCEL', available: true });

  let seq = 1;
  const sendWa = async (bizId, jid, text, extra = {}) => {
    const res = await waManager.handleRawUpsertMessage(
      bizId,
      {
        key: { remoteJid: jid, id: `qamsg_${seq++}`, fromMe: false, ...(extra.key || {}) },
        message: { conversation: text }
      },
      extra.meta || {}
    );
    const msgs = outbound.filter(m => m.businessId === bizId && m.to === jid);
    return { res, lastReply: msgs.slice(-1)[0]?.text || '', totalReplies: msgs.length };
  };

  const results = [];
  async function qaCase(name, fn) {
    try {
      await fn();
      console.log(`PASS: ${name}`);
      results.push({ name, ok: true });
    } catch (err) {
      console.error(`FAIL: ${name}\n  -> ${err.message}`);
      results.push({ name, ok: false, error: err.message });
    }
  }

  // QA-1: Messy price query with Hinglish stopwords ("Paneer butter masala bhi price batao")
  await qaCase('QA-1: Hinglish filler stopwords in price query', async () => {
    const { lastReply } = await sendWa(restBiz, '919900000001@s.whatsapp.net', 'Paneer butter masala bhi price batao');
    assert(lastReply.includes('PANEER BUTTER MASALA 1 PLET ka price ₹200 hai'), `Got: ${lastReply}`);
    assert(!lastReply.includes('TEA'), 'Must not dump full menu');
  });

  // QA-2: Curry ordering -> food pairing suggests Butter Naan / Roti / Jeera Rice (NOT Tea!)
  await qaCase('QA-2: Paneer Butter Masala pairing suggests Breads/Rice (never Tea)', async () => {
    const jid = '919900000002@s.whatsapp.net';
    await sendWa(restBiz, jid, 'Paneer butter masala');
    await sendWa(restBiz, jid, '1');
    const combo = await sendWa(restBiz, jid, 'Combo batao');
    assert(
      combo.lastReply.includes('BUTTER NAN') || combo.lastReply.includes('TANDOORI ROTI') || combo.lastReply.includes('JEERA RICE'),
      `Expected Bread/Rice pairing for curry, got: ${combo.lastReply}`
    );
    assert(!combo.lastReply.includes('TEA'), `Curry combo must not include TEA: ${combo.lastReply}`);
  });

  // QA-3: Veg-only preference preserved during Soup pairing (must not suggest CHIKEN CHILLI)
  await qaCase('QA-3: Veg Soup pairing stays strictly Vegetarian', async () => {
    const jid = '919900000003@s.whatsapp.net';
    await sendWa(restBiz, jid, 'Veg soup');
    await sendWa(restBiz, jid, '1');
    const sug = await sendWa(restBiz, jid, 'Haan');
    assert(!sug.lastReply.includes('CHIKEN CHILLI'), `Veg customer got non-veg suggestion: ${sug.lastReply}`);
    assert(sug.lastReply.includes('VEG MANCHURIYAN') || sug.lastReply.includes('PANEER CHILLI'), `Got: ${sug.lastReply}`);
  });

  // QA-4: ORDER flow -> MENU_SELECTION missing item "Chowmin" + inline "2 Veg Soup" combo prompt
  await qaCase('QA-4: MENU_SELECTION handles missing "Chowmin" alternatives & inline "2 Veg Soup" with combo', async () => {
    const jid = '919900000004@s.whatsapp.net';
    await sendWa(restBiz, jid, 'order');
    await sendWa(restBiz, jid, 'Rohan Das');
    const miss = await sendWa(restBiz, jid, 'Chowmin');
    assert(miss.lastReply.includes('menu mein nahi hai') && miss.lastReply.includes('VEG AMERICAN CHOUPSI'), `Expected alternatives in MENU_SELECTION, got: ${miss.lastReply}`);
    const inline = await sendWa(restBiz, jid, '2 Veg Soup');
    assert(inline.lastReply.includes('VEG SOUP x 2') && (inline.lastReply.includes('MANCHURIYAN') || inline.lastReply.includes('CHOUPSI')), `Expected combo hint after inline qty in MENU_SELECTION, got: ${inline.lastReply}`);
  });

  // QA-5: Field correction commands (edit name, edit address, edit phone) before YES confirmation
  await qaCase('QA-5: Mid-summary field edits ("edit name", "edit address") preserve cart cleanly', async () => {
    const jid = '919900000005@s.whatsapp.net';
    await sendWa(restBiz, jid, '1 Veg Thali 150');
    await sendWa(restBiz, jid, 'Final');
    await sendWa(restBiz, jid, 'Delivery');
    await sendWa(restBiz, jid, '12 MG Road, Ranchi');
    await sendWa(restBiz, jid, 'Old Name');
    let sum = await sendWa(restBiz, jid, '9876543210');
    assert(sum.lastReply.includes('Old Name') && sum.lastReply.includes('12 MG Road, Ranchi'));

    const edName = await sendWa(restBiz, jid, 'edit name');
    assert(edName.lastReply.toLowerCase().includes('naam'), `Got: ${edName.lastReply}`);
    sum = await sendWa(restBiz, jid, 'Aman Verma');
    assert(sum.lastReply.includes('Aman Verma') && sum.lastReply.includes('VEG THALI x 1'), `Lost cart after edit name: ${sum.lastReply}`);

    const edAddr = await sendWa(restBiz, jid, 'edit address');
    assert(edAddr.lastReply.toLowerCase().includes('delivery') || edAddr.lastReply.toLowerCase().includes('pickup'));
    await sendWa(restBiz, jid, 'Delivery');
    sum = await sendWa(restBiz, jid, '99 Park Street, Kolkata');
    assert(sum.lastReply.includes('99 Park Street, Kolkata') && sum.lastReply.includes('Aman Verma'));
  });

  // QA-6: XSS / SQLi adversarial payloads in WhatsApp inputs & API inputs
  await qaCase('QA-6: Adversarial XSS/SQLi payloads rejected or safely neutralized', async () => {
    const jid = '919900000006@s.whatsapp.net';
    await sendWa(restBiz, jid, 'order');
    const badName = await sendWa(restBiz, jid, '<script>alert(1)</script>');
    assert(badName.lastReply.includes('sahi naam'), `Script tag accepted as name: ${badName.lastReply}`);
    const sqliName = await sendWa(restBiz, jid, "'; DROP TABLE orders; --");
    assert(sqliName.lastReply.includes('sahi naam'), `SQLi accepted as name: ${sqliName.lastReply}`);

    // Database still intact
    const ordCheck = await reqJson(base, '/api/orders', { headers: { authorization: 'Bearer ' + restTok } });
    assert.strictEqual(ordCheck.status, 200);
  });

  // QA-7: Simultaneous 5 customers across Restaurant + Dental + Group/@bot blocking
  await qaCase('QA-7: 5 simultaneous customers + blocked JIDs with zero cross-contamination', async () => {
    const cA = '919911110001@s.whatsapp.net';
    const cB = '919911110002@s.whatsapp.net';
    const cC = '919911110003@s.whatsapp.net';
    const cD = '919922220001@s.whatsapp.net'; // Dental
    const cGrp = '1203639999999@g.us';

    await Promise.all([
      sendWa(restBiz, cA, 'Lassi price kitna hai?'),
      sendWa(restBiz, cB, 'Veg thali 170'),
      sendWa(restBiz, cC, 'Noodles chahiye'),
      sendWa(dentalBiz, cD, 'appointment'),
      sendWa(restBiz, cGrp, 'Menu batao')
    ]);

    const rA = outbound.filter(m => m.to === cA).slice(-1)[0]?.text || '';
    const rB = outbound.filter(m => m.to === cB).slice(-1)[0]?.text || '';
    const rC = outbound.filter(m => m.to === cC).slice(-1)[0]?.text || '';
    const rD = outbound.filter(m => m.to === cD).slice(-1)[0]?.text || '';
    const rGrp = outbound.filter(m => m.to === cGrp);

    assert(rA.includes('₹50'), `cA failed: ${rA}`);
    assert(rB.includes('VEG THALI') && rB.includes('kitne'), `cB failed: ${rB}`);
    assert(rC.includes('menu mein nahi hai') && rC.includes('VEG AMERICAN CHOUPSI'), `cC failed: ${rC}`);
    assert(rD.toLowerCase().includes('name') || rD.toLowerCase().includes('naam'), `cD failed: ${rD}`);
    assert.strictEqual(rGrp.length, 0, 'Group message must receive 0 replies');
  });

  // QA-8: Unauthenticated API access & cross-tenant order status tampering blocked
  await qaCase('QA-8: Security & RBAC boundaries (unauth 401, cross-tenant 403)', async () => {
    const unauth = await reqJson(base, '/api/orders');
    assert.strictEqual(unauth.status, 401, 'Unauthenticated /api/orders must return 401');

    const unauthQr = await reqJson(base, '/api/status');
    assert.strictEqual(unauthQr.status, 401, 'Unauthenticated /api/status must return 401');

    const unauthQrObj = await reqJson(base, '/api/qr');
    assert.strictEqual(unauthQrObj.status, 401, 'Unauthenticated /api/qr must return 401');

    const crossRead = await reqJson(base, '/api/products', {
      headers: { authorization: 'Bearer ' + dentalTok, 'x-business-id': restBiz }
    });
    assert.strictEqual(crossRead.status, 403, 'Cross-tenant header spoof must return 403');
  });

  // QA-9: Customer address containing the word "address" or "location" is saved (NOT hijacked by store location lookup)
  await qaCase('QA-9: Delivery address mentioning "Address:" or "Location" not hijacked by store location lookup', async () => {
    const jid = '919900000009@s.whatsapp.net';
    await sendWa(restBiz, jid, '1 Veg Soup');
    await sendWa(restBiz, jid, 'Final');
    await sendWa(restBiz, jid, 'Delivery');
    const nameAsk = await sendWa(restBiz, jid, 'Address: Flat 4B, Location Tower, Ranchi');
    assert(nameAsk.lastReply.toLowerCase().includes('naam'), `Delivery address hijacked by location query! Got: ${nameAsk.lastReply}`);
  });

  // QA-10: Restaurant owner stock management API & validation
  let limitedPrdId;
  await qaCase('QA-10: Restaurant owner stock API (create, quick PATCH stock, negative validation, unlimited reset)', async () => {
    const createRes = await addItem({ name: 'Gulab Jamun', price: '40', category: 'DESERT', vegType: 'veg', stockQty: 4, available: true });
    assert.strictEqual(createRes.status, 200);
    assert.strictEqual(createRes.body.product.stock_qty, 4);
    limitedPrdId = createRes.body.product.id;

    // Negative stock must return 400
    const badPatch = await reqJson(base, `/api/products/${limitedPrdId}/stock`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + restTok },
      body: JSON.stringify({ stockQty: -5 })
    });
    assert.strictEqual(badPatch.status, 400);

    // Unlimited reset ("") and re-set back to 4
    const unlimPatch = await reqJson(base, `/api/products/${limitedPrdId}/stock`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + restTok },
      body: JSON.stringify({ stockQty: '' })
    });
    assert.strictEqual(unlimPatch.status, 200);
    assert.strictEqual(unlimPatch.body.product.stock_qty, null);

    await reqJson(base, `/api/products/${limitedPrdId}/stock`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + restTok },
      body: JSON.stringify({ stockQty: 4 })
    });
  });

  // QA-11: Polite sorry reply when customer orders more than available stock + one-tap "Haan" recovery
  await qaCase('QA-11: Customer ordering > available stock gets polite sorry reply & recovers via Haan/smaller qty', async () => {
    const j1 = '919900000011@s.whatsapp.net';
    await sendWa(restBiz, j1, 'Gulab Jamun');
    const overReply = await sendWa(restBiz, j1, '7');
    assert(
      overReply.lastReply.includes('Maaf kijiye') && overReply.lastReply.includes('4'),
      `Expected polite stock limit sorry mentioning 4, got: ${overReply.lastReply}`
    );

    // Customer agrees ("Haan") to take the remaining 4
    const addRem = await sendWa(restBiz, j1, 'Haan');
    assert(addRem.lastReply.includes('Gulab Jamun x 4') && addRem.lastReply.includes('Total: ₹160'), `Got: ${addRem.lastReply}`);

    // Trying to add 2 more Gulab Jamun must politely report all 4 are already in cart
    const extraOver = await sendWa(restBiz, j1, '2 Gulab Jamun');
    assert(extraOver.lastReply.includes('Maaf kijiye') && extraOver.lastReply.includes('already'), `Got: ${extraOver.lastReply}`);

    // Separate customer sending inline over-stock ("6 Gulab Jamun") from idle gets polite sorry too
    const j2 = '919900000012@s.whatsapp.net';
    const inlineOver = await sendWa(restBiz, j2, '6 Gulab Jamun');
    assert(inlineOver.lastReply.includes('Maaf kijiye') && inlineOver.lastReply.includes('4'), `Got: ${inlineOver.lastReply}`);
  });

  // QA-12: Staff acceptance atomically deducts stock, blocks conflicting 409 accept, & rejection restores stock
  await qaCase('QA-12: Staff accept atomically deducts stock, blocks overselling (409), & cancel/reject restores stock', async () => {
    const itemRes = await addItem({ name: 'Special Biryani', price: '250', category: 'BIRYANI', vegType: 'non-veg', stockQty: 5, available: true });
    const biryId = itemRes.body.product.id;

    // Customer 1 & Customer 2 both place valid pending orders of qty 3 each (5 total available)
    const place3 = async (jid, name, phone) => {
      await sendWa(restBiz, jid, '3 Special Biryani');
      await sendWa(restBiz, jid, 'Pickup');
      await sendWa(restBiz, jid, name);
      await sendWa(restBiz, jid, phone);
      return sendWa(restBiz, jid, 'YES');
    };
    const r1 = await place3('919900000021@s.whatsapp.net', 'Karan Roy', '9876500011');
    const r2 = await place3('919900000022@s.whatsapp.net', 'Neha Gupta', '9876500012');
    assert(r1.lastReply.includes('Order ID:') && r2.lastReply.includes('Order ID:'));

    const allOrders = (await reqJson(base, '/api/orders?status=pending', { headers: { authorization: 'Bearer ' + restTok } })).body.orders;
    const o1 = allOrders.find(o => o.customer_name === 'Karan Roy');
    const o2 = allOrders.find(o => o.customer_name === 'Neha Gupta');
    assert(o1 && o2);

    // Accept Order 1 -> stock drops 5 -> 2
    const acc1 = await reqJson(base, `/api/orders/${o1.id}/status`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + restTok },
      body: JSON.stringify({ status: 'accepted' })
    });
    assert.strictEqual(acc1.status, 200);

    let prods = (await reqJson(base, '/api/products', { headers: { authorization: 'Bearer ' + restTok } })).body.products;
    assert.strictEqual(prods.find(p => p.id === biryId).stock_qty, 2);

    // Accept Order 2 (needs 3, only 2 left) -> MUST return 409 Conflict!
    const acc2 = await reqJson(base, `/api/orders/${o2.id}/status`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + restTok },
      body: JSON.stringify({ status: 'accepted' })
    });
    assert.strictEqual(acc2.status, 409, `Oversold order must return 409, got ${acc2.status}`);

    // Cancel Order 1 -> restores stock 2 -> 5!
    const can1 = await reqJson(base, `/api/orders/${o1.id}/status`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + restTok },
      body: JSON.stringify({ status: 'cancelled' })
    });
    assert.strictEqual(can1.status, 200);

    prods = (await reqJson(base, '/api/products', { headers: { authorization: 'Bearer ' + restTok } })).body.products;
    assert.strictEqual(prods.find(p => p.id === biryId).stock_qty, 5, 'Cancelling accepted order must restore stock');
  });

  server.close();
  await db.closeDb();
  fs.rmSync(TEST_ROOT, { recursive: true, force: true });

  const failed = results.filter(r => !r.ok);
  console.log(`\nQA Engineer Suite Summary: ${results.length - failed.length} passed, ${failed.length} failed out of ${results.length}.`);
  if (failed.length) process.exit(1);
}

runQaSuite().catch(err => {
  console.error('QA SUITE FATAL:', err);
  process.exit(1);
});
