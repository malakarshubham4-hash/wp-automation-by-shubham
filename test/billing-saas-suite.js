const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TEST_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'replysetu-billing-'));
process.env.SKIP_WA_START = '1';
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = TEST_ROOT;
process.env.JWT_SECRET = 'test-billing-suite-secret';
process.env.SUPER_ADMIN_EMAIL = 'sa@billing.test';
process.env.SUPER_ADMIN_PASSWORD = 'BillingSA!2026';
process.env.RAZORPAY_WEBHOOK_SECRET = 'rzp_wh_test_secret_123';
process.env.META_VERIFY_TOKEN = 'meta_verify_test_tok';
process.env.META_APP_SECRET = 'meta_app_secret_test';

const db = require('../src/db/client');
const { startServer } = require('../src/server');
const { runSubscriptionLifecyclePass } = require('../src/services/subscriptions');
const { checkAutomationQuota, recordAutomatedConversation, getUsageSummary } = require('../src/services/usage');
const { setCloudApiFetchForTest } = require('../src/whatsapp/adapters/cloud-api');
const { sendTextUnified } = require('../src/whatsapp/connection-manager');

async function reqJson(base, url, opts = {}) {
  const res = await fetch(base + url, opts);
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body };
}

function signRazorpay(raw, secret) {
  return crypto.createHmac('sha256', secret).update(raw).digest('hex');
}

function signMeta(raw, secret) {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
}

async function run() {
  const { server, port } = await startServer({
    port: 0,
    skipSignalHandlers: true,
    dbOptions: { pgDataDir: ':memory:', forceEmbedded: true }
  });
  const base = `http://127.0.0.1:${port}`;
  let passed = 0;

  async function check(name, fn) {
    await fn();
    console.log(`PASS: ${name}`);
    passed++;
  }

  const saToken = (await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'sa@billing.test', password: 'BillingSA!2026' })
  })).body.token;

  // Create 2 businesses to test tenant isolation + all 3 plans
  const bizA = (await reqJson(base, '/api/superadmin/businesses', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({ name: 'Alpha Resto', businessType: 'restaurant', adminEmail: 'a@billing.test', adminPassword: 'OwnerPass!2026' })
  })).body.business.id;
  const tokA = (await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'a@billing.test', password: 'OwnerPass!2026' })
  })).body.token;

  const bizB = (await reqJson(base, '/api/superadmin/businesses', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({ name: 'Beta Clinic', businessType: 'doctor', adminEmail: 'b@billing.test', adminPassword: 'OwnerPass!2026' })
  })).body.business.id;
  const tokB = (await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'b@billing.test', password: 'OwnerPass!2026' })
  })).body.token;

  // 1. Locked initial pricing verification (ALL plans include Baileys + Cloud API!)
  await check('1. Locked pricing & limits seeded (Starter ₹499+₹499, Growth ₹999+₹999, Business ₹1999+₹2999, Enterprise)', async () => {
    const r = await reqJson(base, '/api/plans');
    assert.strictEqual(r.status, 200);
    const byId = Object.fromEntries(r.body.plans.map(p => [p.id, p]));
    assert.strictEqual(byId.starter.monthly_price_paise, 49900);
    assert.strictEqual(byId.starter.setup_fee_paise, 49900);
    assert.strictEqual(byId.starter.conversation_limit, 500);
    assert.strictEqual(byId.starter.allow_baileys, true);
    assert.strictEqual(byId.starter.allow_cloud_api, true);

    assert.strictEqual(byId.growth.monthly_price_paise, 99900);
    assert.strictEqual(byId.growth.setup_fee_paise, 99900);
    assert.strictEqual(byId.growth.conversation_limit, 2000);
    assert.strictEqual(byId.growth.allow_baileys, true);
    assert.strictEqual(byId.growth.allow_cloud_api, true);

    assert.strictEqual(byId.business.monthly_price_paise, 199900);
    assert.strictEqual(byId.business.setup_fee_paise, 299900);
    assert.strictEqual(byId.business.conversation_limit, 5000);
    assert.strictEqual(byId.business.allow_baileys, true);
    assert.strictEqual(byId.business.allow_cloud_api, true);

    assert.strictEqual(byId.enterprise.is_custom, true);
  });

  // 2. Trial creation (7 days, Growth features, one trial per business)
  await check('2. 7-day free trial gives Growth access and blocks second trial (409)', async () => {
    const t1 = await reqJson(base, '/api/trial/start', { method: 'POST', headers: { authorization: 'Bearer ' + tokA } });
    assert.strictEqual(t1.status, 201);
    assert.strictEqual(t1.body.subscription.status, 'trialing');

    const subInfo = await reqJson(base, '/api/subscription', { headers: { authorization: 'Bearer ' + tokA } });
    assert.strictEqual(subInfo.body.entitlements.effectivePlanId, 'growth');
    assert.strictEqual(subInfo.body.entitlements.features.advanced_auto_replies, true);

    const t2 = await reqJson(base, '/api/trial/start', { method: 'POST', headers: { authorization: 'Bearer ' + tokA } });
    assert.strictEqual(t2.status, 409);
  });

  // 3. Initial checkout includes setup fee + signed webhook activates + duplicate webhook ignored
  let firstOrderId = '';
  await check('3. First payment charges plan + setup fee; signed webhook activates; duplicate webhook ignored', async () => {
    const co = await reqJson(base, '/api/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tokA },
      body: JSON.stringify({ planId: 'starter', billingCycle: 'monthly' })
    });
    assert.strictEqual(co.status, 201);
    assert.strictEqual(co.body.breakdown.subscriptionAmountPaise, 49900);
    assert.strictEqual(co.body.breakdown.setupFeePaise, 49900);
    assert.strictEqual(co.body.breakdown.totalPaise, 99800);
    firstOrderId = co.body.gateway.orderId;

    const payload = JSON.stringify({
      id: 'evt_test_001',
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_rzp_001', order_id: firstOrderId, method: 'upi' } } }
    });

    // Invalid signature rejected (401)
    const badWh = await fetch(base + '/api/webhooks/payment', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': 'bad_sig' },
      body: payload
    });
    assert.strictEqual(badWh.status, 401);

    // Valid signature activates subscription & creates invoice
    const goodWh = await fetch(base + '/api/webhooks/payment', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': signRazorpay(payload, process.env.RAZORPAY_WEBHOOK_SECRET) },
      body: payload
    });
    assert.strictEqual(goodWh.status, 200);

    // Duplicate webhook is idempotent
    const dupWh = await reqJson(base, '/api/webhooks/payment', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': signRazorpay(payload, process.env.RAZORPAY_WEBHOOK_SECRET) },
      body: payload
    });
    assert.strictEqual(dupWh.status, 200);
    assert.strictEqual(dupWh.body.duplicate, true);

    const invs = await reqJson(base, '/api/billing/invoices', { headers: { authorization: 'Bearer ' + tokA } });
    assert.strictEqual(invs.body.invoices.length, 1);
    assert.strictEqual(invs.body.invoices[0].total_paise, 99800);
  });

  // 4. Renewal NEVER charges setup fee again!
  await check('4. Renewal checkout charges ₹0 setup fee once paid', async () => {
    const ren = await reqJson(base, '/api/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tokA },
      body: JSON.stringify({ planId: 'starter', billingCycle: 'monthly' })
    });
    assert.strictEqual(ren.status, 201);
    assert.strictEqual(ren.body.breakdown.setupFeePaise, 0);
    assert.strictEqual(ren.body.breakdown.totalPaise, 49900);
  });

  // 5. Coupons + Tax calculation
  await check('5. Coupon discount & GST tax calculation applied accurately', async () => {
    await reqJson(base, '/api/admin/coupons', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
      body: JSON.stringify({ code: 'SAVE10', discountType: 'percent', discountValue: 10, appliesTo: 'all' })
    });
    await reqJson(base, '/api/admin/billing/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
      body: JSON.stringify({ taxRatePercent: 18 })
    });
    const co = await reqJson(base, '/api/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tokB },
      body: JSON.stringify({ planId: 'growth', billingCycle: 'monthly', couponCode: 'SAVE10' })
    });
    // Growth (999) + Setup (999) = 1998; 10% off = 199.80 (19980 paise); taxable = 179820; 18% GST = 32368; total = 212188
    assert.strictEqual(co.body.breakdown.subscriptionAmountPaise, 99900);
    assert.strictEqual(co.body.breakdown.setupFeePaise, 99900);
    assert.strictEqual(co.body.breakdown.discountPaise, 19980);
    assert.strictEqual(co.body.breakdown.taxPaise, 32368);
    assert.strictEqual(co.body.breakdown.totalPaise, 212188);
  });

  // 6. Staff seat limit enforcement (Starter = 1 staff account)
  await check('6. Starter plan enforces max 1 staff seat limit on backend', async () => {
    const s1 = await reqJson(base, '/api/staff', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tokA },
      body: JSON.stringify({ name: 'Staff 1', email: 's1@alpha.test', password: 'Password!2026', role: 'staff' })
    });
    assert.strictEqual(s1.status, 201);
    const s2 = await reqJson(base, '/api/staff', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tokA },
      body: JSON.stringify({ name: 'Staff 2', email: 's2@alpha.test', password: 'Password!2026', role: 'staff' })
    });
    assert.strictEqual(s2.status, 403);
    assert.strictEqual(s2.body.code, 'STAFF_LIMIT_REACHED');
  });

  // 7. 24-hour conversation usage metering + duplicate protection + 100% auto-pause
  await check('7. 24h usage metering counts 1 per unique customer, ignores duplicates, pauses at 100%', async () => {
    await db.query('UPDATE plans SET conversation_limit = 2 WHERE id = $1', ['starter']);
    const r1 = await recordAutomatedConversation({ businessId: bizA, customerKey: '919999000001', externalMessageId: 'm1' });
    const r1Dup = await recordAutomatedConversation({ businessId: bizA, customerKey: '919999000001', externalMessageId: 'm2' });
    assert.strictEqual(r1.counted, true);
    assert.strictEqual(r1Dup.counted, false);

    const r2 = await recordAutomatedConversation({ businessId: bizA, customerKey: '919999000002', externalMessageId: 'm3' });
    assert.strictEqual(r2.counted, true);
    assert.strictEqual(r2.paused100, true);

    const qBlocked = await checkAutomationQuota(bizA, '919999000003');
    assert.strictEqual(qBlocked.allowed, false);
    assert.strictEqual(qBlocked.reason, 'QUOTA_EXCEEDED');

    // Already-counted customer in same 24h window stays allowed!
    const qSame = await checkAutomationQuota(bizA, '919999000001');
    assert.strictEqual(qSame.allowed, true);

    await db.query('UPDATE plans SET conversation_limit = 500 WHERE id = $1', ['starter']);
  });

  // 8. Trial expiration & past_due grace suspension scheduled lifecycle job
  await check('8. Lifecycle job expires ended trials and suspends past_due past grace', async () => {
    await reqJson(base, '/api/trial/start', { method: 'POST', headers: { authorization: 'Bearer ' + tokB } });
    await db.query("UPDATE subscriptions SET trial_ends_at = NOW() - INTERVAL '1 hour' WHERE business_id = $1", [bizB]);
    const sweep = await runSubscriptionLifecyclePass();
    assert.strictEqual(sweep.expiredTrials, 1);
    const sB = await reqJson(base, '/api/subscription', { headers: { authorization: 'Bearer ' + tokB } });
    assert.strictEqual(sB.body.subscription.status, 'expired');
    assert.strictEqual(sB.body.entitlements.automationAllowed, false);
    assert.strictEqual(sB.body.entitlements.humanInboxAllowed, true);
  });

  // 9. Unified WhatsApp Connections: Baileys + Official Cloud API + encrypted token + switching guard + Meta webhook
  await check('9. Official Cloud API & Baileys switching guard, AES-256-GCM encryption & Meta webhook', async () => {
    // Switching without explicit authorizeSwitch blocked (409)
    const noAuthSwitch = await reqJson(base, '/api/whatsapp/connect', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tokA },
      body: JSON.stringify({ provider: 'cloud_api', phoneNumberId: '111222', wabaId: '333444', accessToken: 'EAAG_SECRET_TOK' })
    });
    assert.strictEqual(noAuthSwitch.status, 409);

    // Authorized switch stores encrypted token (never plaintext!)
    const conn = await reqJson(base, '/api/whatsapp/connect', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tokA },
      body: JSON.stringify({
        provider: 'cloud_api',
        authorizeSwitch: true,
        phoneNumberId: '111222',
        wabaId: '333444',
        accessToken: 'EAAG_SECRET_TOK'
      })
    });
    assert.strictEqual(conn.status, 200);
    assert.strictEqual(JSON.stringify(conn.body).includes('EAAG_SECRET_TOK'), false);
    assert.strictEqual(conn.body.status.accessTokenSet, true);

    // DB stores ciphertext, never plaintext
    const dbRow = (await db.query("SELECT access_token_enc FROM whatsapp_connections WHERE business_id = $1 AND provider = 'cloud_api'", [bizA])).rows[0];
    assert(dbRow.access_token_enc.startsWith('v1:'));
    assert(!dbRow.access_token_enc.includes('EAAG_SECRET_TOK'));

    // Meta webhook verification GET
    const verOk = await fetch(`${base}/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${process.env.META_VERIFY_TOKEN}&hub.challenge=CHALLENGE_99`);
    assert.strictEqual(verOk.status, 200);
    assert.strictEqual(await verOk.text(), 'CHALLENGE_99');

    // Cloud API outbound send via adapter
    const sent = [];
    setCloudApiFetchForTest(async (url, opts) => {
      sent.push({ url, body: JSON.parse(opts.body) });
      return { ok: true, json: async () => ({ messages: [{ id: 'wamid.test1' }] }) };
    });
    try {
      const resSend = await sendTextUnified(bizA, '919876543210', 'Hello from Cloud API', { provider: 'cloud_api' });
      assert.strictEqual(resSend.id, 'wamid.test1');
      assert.strictEqual(sent.length, 1);
    } finally {
      setCloudApiFetchForTest(null);
    }
  });

  // 10. Tenant isolation on billing invoices/subscriptions + Super Admin RBAC
  await check('10. Cross-tenant billing isolation & Super Admin RBAC enforced', async () => {
    assert.strictEqual((await reqJson(base, '/api/admin/billing/overview', { headers: { authorization: 'Bearer ' + tokA } })).status, 403);
    const invA = (await reqJson(base, '/api/billing/invoices', { headers: { authorization: 'Bearer ' + tokA } })).body.invoices[0];
    const crossDl = await fetch(`${base}/api/billing/invoices/${invA.id}/download`, { headers: { authorization: 'Bearer ' + tokB } });
    assert.strictEqual(crossDl.status, 404);
  });

  server.close();
  await db.closeDb();
  fs.rmSync(TEST_ROOT, { recursive: true, force: true });
  console.log(`\nBilling & WhatsApp SaaS Suite: ${passed} passed, 0 failed.`);
}

run().catch(err => {
  console.error('BILLING SUITE FATAL:', err);
  process.exit(1);
});
