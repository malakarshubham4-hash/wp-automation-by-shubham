const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

// Configure isolated test environment BEFORE requiring server/env modules
const TEST_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-maharaj-suite-'));
process.env.SKIP_WA_START = '1';
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = TEST_ROOT;
process.env.JWT_SECRET = 'test-suite-jwt-secret-key-2026';
process.env.SUPER_ADMIN_EMAIL = 'superadmin@test.local';
process.env.SUPER_ADMIN_PASSWORD = 'SuperPassword!2026';
process.env.API_KEY = 'legacy-test-api-key';

const db = require('../src/db/client');
const { startServer } = require('../src/server');
const waManager = require('../src/whatsapp/manager');
const { parseDateText, parseTimeText, parseAppointmentDateTime, slotsForDate, clinicTodayISO } = require('../src/utils/datetime');
const { shouldIgnoreJid } = require('../src/utils/text');
const { extractMenuFromPdfBuffer } = require('../src/utils/pdf-menu');
const { migrateFromJson } = require('../src/db/migrate-json');

function buildMinimalValidPdf(lines = []) {
  const escaped = lines.map((l, idx) => `BT /F1 12 Tf 50 ${750 - idx * 20} Td (${String(l).replace(/[()\\]/g, '')}) Tj ET`).join('\n');
  const stream = escaped;
  const objs = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    `4 0 obj << /Length ${Buffer.byteLength(stream, 'utf8')} >> stream\n${stream}\nendstream endobj`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj'
  ];
  let body = '%PDF-1.4\n';
  const offsets = [0];
  for (const o of objs) {
    offsets.push(Buffer.byteLength(body, 'utf8'));
    body += o + '\n';
  }
  const xrefPos = Buffer.byteLength(body, 'utf8');
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) {
    body += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  body += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return Buffer.from(body, 'utf8');
}

async function reqJson(base, url, opts = {}) {
  const res = await fetch(base + url, opts);
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body };
}

async function runSuite() {
  const results = [];
  const record = (name, fn) => results.push({ name, fn });

  // Capture simulated outbound WhatsApp messages per business+jid
  const outboundLog = [];
  waManager.testTransport = async (businessId, targetJid, text) => {
    const id = `mock_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    outboundLog.push({ businessId, to: targetJid, text, id, ts: Date.now() });
    return { id };
  };

  const { server, port } = await startServer({
    port: 0,
    skipSignalHandlers: true,
    dbOptions: { pgDataDir: ':memory:', forceEmbedded: true }
  });
  const base = `http://127.0.0.1:${port}`;

  let saToken = '';
  let bizAId = '';
  let bizAAdminToken = '';
  let bizAStaffToken = '';
  let bizAViewerToken = '';
  let bizBId = '';
  let bizBAdminToken = '';
  let pendingAptId1 = '';
  let pendingAptId2 = '';

  // 1. Server startup & sanitized health check
  record('1. Server startup & sanitized /health', async () => {
    const r = await reqJson(base, '/health');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.ok, true);
    assert.strictEqual(r.body.app, 'ReplySetu');
    assert.strictEqual(r.body.dataDir, undefined, 'Must not leak internal filesystem path');
  });

  // 2. Dashboard HTML/CSS/JS & ReplySetu branding
  record('2. Dashboard loading & ReplySetu branding', async () => {
    const html = await (await fetch(base + '/')).text();
    assert(html.includes('ReplySetu'));
    assert(html.includes('Aapka Business, Ab Smart!'));
    assert(!html.includes('WP AUTOMATION'), 'Old branding must be removed');
    assert(!html.includes('BOT MAHARAJ'), 'Previous branding must be replaced with ReplySetu');
    assert(!html.includes('Ritik'), 'Old author branding must be removed');
    assert((await fetch(base + '/styles.css')).ok);
    assert((await fetch(base + '/app.js')).ok);
    assert((await fetch(base + '/docs.html')).ok);
  });

  // 3. Authentication & Private QR Security
  record('3. Authentication, Super Admin login, & Private QR protection', async () => {
    const unauthQr = await fetch(base + '/qr.png');
    assert.strictEqual(unauthQr.status, 401, '/qr.png must NOT be publicly accessible');

    const badLogin = await reqJson(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'superadmin@test.local', password: 'wrong' })
    });
    assert.strictEqual(badLogin.status, 401);

    const saLogin = await reqJson(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'superadmin@test.local', password: 'SuperPassword!2026' })
    });
    assert.strictEqual(saLogin.status, 200);
    assert.strictEqual(saLogin.body.user.role, 'super_admin');
    saToken = saLogin.body.token;
  });

  // 4. Multi-tenant provisioning & Role permissions
  record('4. Multi-tenant business creation & Role-based access control', async () => {
    // Create Dental Clinic Tenant A
    const createA = await reqJson(base, '/api/superadmin/businesses', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
      body: JSON.stringify({
        name: 'Royal Smile Dental',
        businessType: 'doctor',
        subscriptionPlan: 'pro',
        adminEmail: 'owner@royalsmile.test',
        adminPassword: 'ClinicPassword!1'
      })
    });
    assert.strictEqual(createA.status, 201);
    bizAId = createA.body.business.id;

    // Create Restaurant Tenant B
    const createB = await reqJson(base, '/api/superadmin/businesses', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
      body: JSON.stringify({
        name: 'Maharaj Spice Kitchen',
        businessType: 'restaurant',
        subscriptionPlan: 'pro',
        adminEmail: 'owner@spicekitchen.test',
        adminPassword: 'RestoPassword!1'
      })
    });
    assert.strictEqual(createB.status, 201);
    bizBId = createB.body.business.id;

    bizAAdminToken = (await reqJson(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'owner@royalsmile.test', password: 'ClinicPassword!1' })
    })).body.token;

    bizBAdminToken = (await reqJson(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'owner@spicekitchen.test', password: 'RestoPassword!1' })
    })).body.token;

    // Business Admin creates Staff & Viewer
    await reqJson(base, '/api/staff', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + bizAAdminToken },
      body: JSON.stringify({ name: 'Reception Staff', email: 'staff@royalsmile.test', password: 'StaffPassword!1', role: 'staff' })
    });
    await reqJson(base, '/api/staff', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + bizAAdminToken },
      body: JSON.stringify({ name: 'Audit Viewer', email: 'viewer@royalsmile.test', password: 'ViewerPassword!1', role: 'viewer' })
    });

    bizAStaffToken = (await reqJson(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'staff@royalsmile.test', password: 'StaffPassword!1' })
    })).body.token;

    bizAViewerToken = (await reqJson(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'viewer@royalsmile.test', password: 'ViewerPassword!1' })
    })).body.token;

    // Permission checks
    const viewerWrite = await reqJson(base, '/api/contacts', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + bizAViewerToken },
      body: JSON.stringify({ phone: '919800000001', name: 'Blocked' })
    });
    assert.strictEqual(viewerWrite.status, 403, 'Viewer must not mutate contacts');

    const staffSettings = await reqJson(base, '/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + bizAStaffToken },
      body: JSON.stringify({ businessName: 'Hacked' })
    });
    assert.strictEqual(staffSettings.status, 403, 'Staff must not modify business settings');

    const bizAdminSuper = await reqJson(base, '/api/superadmin/businesses', {
      headers: { authorization: 'Bearer ' + bizAAdminToken }
    });
    assert.strictEqual(bizAdminSuper.status, 403, 'Business Admin must not access Super Admin console');
  });

  // 5. Strict Tenant Isolation
  record('5. Strict tenant isolation across businesses', async () => {
    await reqJson(base, '/api/contacts', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + bizAAdminToken },
      body: JSON.stringify({ phone: '919811112222', name: 'Dental Secret Patient' })
    });

    // Tenant B attempts to read contacts normally and via spoofed header
    const bContacts = await reqJson(base, '/api/contacts', {
      headers: { authorization: 'Bearer ' + bizBAdminToken }
    });
    assert.strictEqual(bContacts.body.contacts.length, 0, 'Tenant B must not see Tenant A contacts');

    const spoofAttempt = await reqJson(base, '/api/contacts', {
      headers: { authorization: 'Bearer ' + bizBAdminToken, 'x-business-id': bizAId }
    });
    assert.strictEqual(spoofAttempt.status, 403, 'Spoofing x-business-id must return 403');
  });

  // 6. Date, Time, Slot & Scope Bug Fixes
  record('6. Date/time parser scope fix & slot validation', async () => {
    assert.strictEqual(typeof parseAppointmentDateTime, 'function');
    assert.strictEqual(parseDateText('31/02/2026'), null, 'Invalid calendar date must be rejected');
    assert.strictEqual(parseDateText('01/01/2020'), null, 'Past date must be rejected');
    assert.ok(parseDateText('tomorrow'), 'Tomorrow must parse');
    assert.ok(parseDateText('parso'), 'Parso must parse');
    assert.ok(parseDateText('कल'), 'Hindi कल must parse');

    assert.strictEqual(parseTimeText('5 baje'), null, 'Ambiguous 5 baje must require Morning/Evening clarification');
    assert.strictEqual(parseTimeText('subah 10 baje'), '10:00');
    assert.strictEqual(parseTimeText('shaam 6 baje'), '18:00');

    const combo = parseAppointmentDateTime('kal subah 11 baje');
    assert.ok(combo.date);
    assert.strictEqual(combo.time, '11:00');

    // Weekend date must return weekend slots even if today is weekday
    const nextSat = parseDateText('saturday');
    const weekendSlots = slotsForDate({
      timezone: 'Asia/Kolkata',
      availableSlotsWeekday: ['10:00 AM', '6:00 PM'],
      availableSlotsWeekend: ['11:30 AM']
    }, nextSat, []);
    assert.deepStrictEqual(weekendSlots, ['11:30 AM']);
  });

  // 7. Group, Status, Broadcast, Newsletter Blocking + Deduplication
  record('7. Group/Status/Newsletter/@bot blocking, append sync skip & message deduplication', async () => {
    assert.strictEqual(shouldIgnoreJid('1203630123456@g.us'), true);
    assert.strictEqual(shouldIgnoreJid('status@broadcast'), true);
    assert.strictEqual(shouldIgnoreJid('12345@newsletter'), true);
    assert.strictEqual(shouldIgnoreJid('867051314767696@bot'), true);
    assert.strictEqual(shouldIgnoreJid('919876543210@s.whatsapp.net'), false);

    const beforeCount = outboundLog.length;
    const grpRes = await waManager.handleRawUpsertMessage(bizAId, {
      key: { remoteJid: '1203630123456@g.us', id: 'grp_1', fromMe: false },
      message: { conversation: 'appointment' }
    });
    assert.strictEqual(grpRes.ignored, true);

    const statusRes = await waManager.handleRawUpsertMessage(bizAId, {
      key: { remoteJid: 'status@broadcast', id: 'st_1', fromMe: false },
      message: { conversation: 'hi' }
    });
    assert.strictEqual(statusRes.ignored, true);

    const botRes = await waManager.handleRawUpsertMessage(bizAId, {
      key: { remoteJid: '867051314767696@bot', id: 'meta_ai_1', fromMe: false },
      message: { conversation: 'hi' }
    });
    assert.strictEqual(botRes.ignored, true, '@bot Meta AI messages must be ignored');

    const appendRes = await waManager.handleRawUpsertMessage(
      bizAId,
      {
        key: { remoteJid: '919700000099@s.whatsapp.net', id: 'append_sync_1', fromMe: false },
        message: { conversation: 'Hello old message' }
      },
      { upsertType: 'append' }
    );
    assert.strictEqual(appendRes.ignored, true, 'History sync append events must be ignored');
    assert.strictEqual(appendRes.reason, 'history_sync');
    assert.strictEqual(
      outboundLog.slice(beforeCount).filter(m => m.to === '919700000099@s.whatsapp.net').length,
      0,
      'Must never reply to append sync messages'
    );

    // Duplicate message ID test
    await waManager.handleRawUpsertMessage(bizAId, {
      key: { remoteJid: '919700000001@s.whatsapp.net', id: 'dup_msg_99', fromMe: false },
      message: { conversation: 'Hello' }
    });
    const dup2 = await waManager.handleRawUpsertMessage(bizAId, {
      key: { remoteJid: '919700000001@s.whatsapp.net', id: 'dup_msg_99', fromMe: false },
      message: { conversation: 'Hello' }
    });
    assert.strictEqual(dup2.ignored, true, 'Duplicate external ID must be skipped');
    const repliesForDup = outboundLog.slice(beforeCount).filter(m => m.to === '919700000001@s.whatsapp.net');
    assert.strictEqual(repliesForDup.length, 1, 'Customer must receive only 1 reply for duplicate event');
  });

  // 8. Dental Clinic 6-step flow + Customer Confirmation + PENDING + Medical Safety + Double Booking Protection
  record('8. Dental workflow, customer confirmation, pending status, safety & double-booking lock', async () => {
    const cust1 = '919711110001@s.whatsapp.net';
    const cust2 = '919711110002@s.whatsapp.net';
    const send = async (jid, text, suffix) => {
      await waManager.handleRawUpsertMessage(bizAId, {
        key: { remoteJid: jid, id: `d_${jid}_${suffix}`, fromMe: false },
        message: { conversation: text }
      });
    };
    const lastReply = jid => outboundLog.filter(x => x.businessId === bizAId && x.to === jid).slice(-1)[0]?.text || '';

    // Configure clinic address
    await reqJson(base, '/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + bizAAdminToken },
      body: JSON.stringify({ businessAddress: '22 Park Street, Kolkata', googleMapsLink: 'https://maps.google.com/?q=22+Park+Street' })
    });

    // Customer 1 completes full 6-step Dental flow
    await send(cust1, 'appointment', 1);
    assert(lastReply(cust1).toLowerCase().includes('name'));
    await send(cust1, 'Aarav Sen', 2);
    await send(cust1, '919711110001', 3);
    await send(cust1, 'tooth pain in molar', 4);
    await send(cust1, '28/12/2026', 5);
    await send(cust1, '11:00 AM', 6);
    await send(cust1, 'new', 7);

    // Must show COMPLETE SUMMARY & ask YES/NO before saving!
    const summaryMsg = lastReply(cust1);
    assert(summaryMsg.includes('Aarav Sen') && summaryMsg.includes('2026-12-28') && summaryMsg.includes('YES'), 'Must show booking summary before saving');

    // Verify NOT saved yet before customer confirms YES
    let apts = (await reqJson(base, '/api/appointments', { headers: { authorization: 'Bearer ' + bizAAdminToken } })).body.appointments;
    assert.strictEqual(apts.length, 0, 'Must NOT save appointment before customer confirms summary');

    // Customer 1 confirms summary -> saved as PENDING (never confirmed!)
    await send(cust1, 'YES', 8);
    const pendingMsg = lastReply(cust1);
    assert(pendingMsg.includes('PENDING'), 'Must tell patient status is PENDING');
    assert(!pendingMsg.includes('is now CONFIRMED'), 'Must NEVER confirm before staff approval');

    apts = (await reqJson(base, '/api/appointments', { headers: { authorization: 'Bearer ' + bizAAdminToken } })).body.appointments;
    assert.strictEqual(apts.length, 1);
    assert.strictEqual(apts[0].status, 'pending');
    pendingAptId1 = apts[0].id;

    // Customer 2 requests the SAME slot (still pending, not confirmed yet)
    await send(cust2, 'appointment', 1);
    await send(cust2, 'Riya Das', 2);
    await send(cust2, '919711110002', 3);
    await send(cust2, 'dental cleaning', 4);
    await send(cust2, '28/12/2026', 5);
    await send(cust2, '11:00 AM', 6);
    await send(cust2, 'existing', 7);
    await send(cust2, 'YES', 8);

    apts = (await reqJson(base, '/api/appointments', { headers: { authorization: 'Bearer ' + bizAAdminToken } })).body.appointments;
    pendingAptId2 = apts.find(a => a.patient_name === 'Riya Das').id;

    // Staff confirms Customer 1 -> SUCCEEDS (200) & sends WhatsApp confirmation with address!
    const conf1 = await reqJson(base, `/api/appointments/${pendingAptId1}/status`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + bizAStaffToken },
      body: JSON.stringify({ status: 'confirmed' })
    });
    assert.strictEqual(conf1.status, 200);
    assert.strictEqual(conf1.body.appointment.status, 'confirmed');
    assert(lastReply(cust1).includes('CONFIRMED') && lastReply(cust1).includes('22 Park Street'));

    // Staff tries to confirm Customer 2 for SAME date & slot -> DOUBLE BOOKING BLOCKED (409)!
    const conf2 = await reqJson(base, `/api/appointments/${pendingAptId2}/status`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + bizAStaffToken },
      body: JSON.stringify({ status: 'confirmed' })
    });
    assert.strictEqual(conf2.status, 409, 'Double booking must be blocked with 409 Conflict');

    // Medical emergency escalation
    const emergCust = '919711110099@s.whatsapp.net';
    await send(emergCust, 'I have severe bleeding and chest pain', 1);
    assert(lastReply(emergCust).toUpperCase().includes('EMERGENCY'), 'Emergency symptom must escalate immediately');
  });

  // 9. Multiple Simultaneous Customers + Human Takeover + Bot Pause/Resume
  record('9. Simultaneous customers & Human takeover / Bot pause-resume', async () => {
    const custA = '919722220001@s.whatsapp.net';
    const custB = '919722220002@s.whatsapp.net';
    const custC = '919722220003@s.whatsapp.net';

    // Pause bot for custA via Human Takeover
    const tk = await reqJson(base, `/api/inbox/conversations/${encodeURIComponent(custA)}/takeover`, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + bizAStaffToken }
    });
    assert.strictEqual(tk.status, 200);

    const beforeCount = outboundLog.length;
    // Send simultaneous messages from A (paused), B (active), C (active)
    await Promise.all([
      waManager.handleRawUpsertMessage(bizAId, { key: { remoteJid: custA, id: 'sim_A1', fromMe: false }, message: { conversation: 'Hello anyone there' } }),
      waManager.handleRawUpsertMessage(bizAId, { key: { remoteJid: custB, id: 'sim_B1', fromMe: false }, message: { conversation: 'timing' } }),
      waManager.handleRawUpsertMessage(bizAId, { key: { remoteJid: custC, id: 'sim_C1', fromMe: false }, message: { conversation: 'Hello' } })
    ]);

    const newMsgs = outboundLog.slice(beforeCount);
    assert.strictEqual(newMsgs.filter(m => m.to === custA).length, 0, 'Paused customer A must receive zero bot replies');
    assert.strictEqual(newMsgs.filter(m => m.to === custB).length, 1, 'Customer B must still receive bot reply');
    assert.strictEqual(newMsgs.filter(m => m.to === custC).length, 1, 'Customer C must still receive bot reply');

    // Staff sends manual reply to custA
    const staffReply = await reqJson(base, `/api/inbox/conversations/${encodeURIComponent(custA)}/reply`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + bizAStaffToken },
      body: JSON.stringify({ message: 'Hi, Dr. Priya here. How can I help?' })
    });
    assert.strictEqual(staffReply.status, 200);

    // Resume bot for custA
    await reqJson(base, `/api/inbox/conversations/${encodeURIComponent(custA)}/resume`, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + bizAStaffToken }
    });
    const beforeResume = outboundLog.length;
    await waManager.handleRawUpsertMessage(bizAId, { key: { remoteJid: custA, id: 'sim_A2', fromMe: false }, message: { conversation: 'timing' } });
    assert.strictEqual(outboundLog.slice(beforeResume).filter(m => m.to === custA).length, 1, 'Resumed customer A must receive bot reply again');
  });

  // 10. Restaurant PDF Extraction -> Review -> Owner Approval + Order Workflow
  record('10. Restaurant PDF menu extraction, owner approval & order workflow', async () => {
    const pdfBuf = buildMinimalValidPdf([
      'STARTERS',
      'Paneer Tikka - 240',
      'Chicken Seekh Kebab - 310',
      'MAIN COURSE',
      'Dal Makhani - 260'
    ]);

    const extracted = await extractMenuFromPdfBuffer(pdfBuf);
    assert(extracted.items.length >= 3, 'Should extract at least 3 menu items from valid PDF');
    assert.strictEqual(extracted.items[0].name, 'Paneer Tikka');
    assert.strictEqual(extracted.items[0].price, '240');

    // Upload via HTTP multipart API
    const fd = new FormData();
    fd.append('menuPdf', new Blob([pdfBuf], { type: 'application/pdf' }), 'menu.pdf');
    const upRes = await fetch(base + '/api/menu/pdf-upload', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + bizBAdminToken },
      body: fd
    });
    const upJson = await upRes.json();
    assert.strictEqual(upRes.status, 201);
    assert.strictEqual(upJson.extraction.status, 'pending_review');

    // Products table must still be empty until owner approves!
    const preProd = await reqJson(base, '/api/products', { headers: { authorization: 'Bearer ' + bizBAdminToken } });
    assert.strictEqual(preProd.body.products.length, 0, 'PDF items must NOT auto-publish before approval');

    // Owner edits & approves
    const appRes = await reqJson(base, `/api/menu/pdf-extractions/${upJson.extraction.id}/approve`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + bizBAdminToken },
      body: JSON.stringify({ items: upJson.extraction.extracted_items })
    });
    assert.strictEqual(appRes.status, 200);
    assert(appRes.body.savedCount >= 3);

    // Reject invalid non-PDF upload
    const badFd = new FormData();
    badFd.append('menuPdf', new Blob(['NOT A PDF'], { type: 'application/pdf' }), 'fake.pdf');
    const badUp = await fetch(base + '/api/menu/pdf-upload', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + bizBAdminToken },
      body: badFd
    });
    assert.strictEqual(badUp.status, 400, 'Fake PDF header must be rejected');

    // Restaurant WhatsApp Order Flow
    const rCust = '919733330001@s.whatsapp.net';
    const sendR = async (txt, i) => waManager.handleRawUpsertMessage(bizBId, {
      key: { remoteJid: rCust, id: `r_${i}`, fromMe: false },
      message: { conversation: txt }
    });
    await sendR('order', 1);
    await sendR('Vikram Rao', 2);
    await sendR('Paneer Tikka', 3);
    await sendR('2', 4);
    await sendR('delivery', 5);
    await sendR('45 MG Road, Sector 5', 6);
    await sendR('919733330001', 7);
    await sendR('YES', 8);

    const orders = (await reqJson(base, '/api/orders', { headers: { authorization: 'Bearer ' + bizBAdminToken } })).body.orders;
    assert.strictEqual(orders.length, 1);
    assert.strictEqual(orders[0].status, 'pending');

    // Staff accepts order (backward-compatible 'confirmed' maps to 'accepted')
    const ordConf = await reqJson(base, `/api/orders/${orders[0].id}/status`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + bizBAdminToken },
      body: JSON.stringify({ status: 'confirmed' })
    });
    assert.strictEqual(ordConf.status, 200);
    assert.strictEqual(ordConf.body.order.status, 'accepted');
  });

  // 11. Cancellation & Reschedule + JSON Migration
  record('11. Appointment reschedule/cancel & legacy JSON migration preservation', async () => {
    const cancelRes = await reqJson(base, `/api/appointments/${pendingAptId1}/status`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + bizAStaffToken },
      body: JSON.stringify({ status: 'cancelled' })
    });
    assert.strictEqual(cancelRes.status, 200);
    assert.strictEqual(cancelRes.body.appointment.status, 'cancelled');

    // Create sample legacy crm.json and migrate safely without deleting it
    const legacyPath = path.join(TEST_ROOT, 'legacy_crm.json');
    fs.writeFileSync(legacyPath, JSON.stringify({
      contacts: { '919744440001@s.whatsapp.net': { name: 'Legacy Lead', status: 'won', tags: ['vip'] } },
      messages: [{ id: 'leg_m1', jid: '919744440001@s.whatsapp.net', fromMe: false, text: 'Legacy msg' }],
      bookings: [{ id: 'leg_b1', flowId: 'clinic_appointment', type: 'Clinic Appointment', jid: '919744440001@s.whatsapp.net', name: 'Legacy Lead', date: '2026-12-30', time: '10:00 AM', status: 'new' }],
      products: [{ id: 'leg_p1', name: 'Legacy Item', price: '100', category: 'General' }]
    }));

    const migRes = await migrateFromJson({ jsonPath: legacyPath, businessId: 'default' });
    assert.strictEqual(migRes.ok, true);
    assert.strictEqual(migRes.migrated, true);
    assert.strictEqual(migRes.summary.contacts, 1);
    assert.strictEqual(fs.existsSync(legacyPath), true, 'Original JSON file MUST be preserved after migration');
  });

  let passed = 0;
  let failed = 0;
  for (const t of results) {
    try {
      await t.fn();
      console.log(`PASS: ${t.name}`);
      passed++;
    } catch (err) {
      console.error(`FAIL: ${t.name}\n  -> ${err.stack || err.message}`);
      failed++;
    }
  }

  server.close();
  await db.closeDb();
  fs.rmSync(TEST_ROOT, { recursive: true, force: true });

  console.log(`\nSummary: ${passed} passed, ${failed} failed out of ${results.length} test suites.`);
  if (failed > 0) process.exit(1);
}

runSuite().catch(err => {
  console.error('FATAL TEST RUNNER ERROR:', err);
  process.exit(1);
});
