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
