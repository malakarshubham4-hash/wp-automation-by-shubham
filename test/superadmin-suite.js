const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TEST_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-maharaj-sa-'));
process.env.SKIP_WA_START = '1';
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = TEST_ROOT;
process.env.JWT_SECRET = 'test-superadmin-suite-secret';
process.env.SUPER_ADMIN_EMAIL = 'superadmin@maharaj.test';
process.env.SUPER_ADMIN_PASSWORD = 'Maharaj!Super2026';
process.env.MAX_FAILED_LOGIN_ATTEMPTS = '4';

const db = require('../src/db/client');
const { startServer } = require('../src/server');
const { generateTotpCode } = require('../src/utils/totp');
const { runBackup } = require('../scripts/backup');
const { runRestore } = require('../scripts/restore');

async function reqJson(base, url, opts = {}) {
  const res = await fetch(base + url, opts);
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body };
}

async function run() {
  const { server, port } = await startServer({
    port: 0,
    skipSignalHandlers: true,
    dbOptions: { pgDataDir: ':memory:', forceEmbedded: true }
  });
  const base = `http://127.0.0.1:${port}`;

  // 0. Brand asset verification
  const publicDir = path.join(__dirname, '..', 'public');
  assert(fs.existsSync(path.join(publicDir, 'assets', 'bot-maharaj-logo.jpg')), 'Official master logo missing');
  assert(fs.existsSync(path.join(publicDir, 'assets', 'bot-maharaj-logo-sm.png')), 'Small logo variant missing');
  assert(fs.existsSync(path.join(publicDir, 'assets', 'favicon-32x32.png')), 'Favicon 32x32 missing');
  assert(fs.existsSync(path.join(publicDir, 'favicon.ico')), 'favicon.ico missing');
  const logoRes = await fetch(base + '/assets/bot-maharaj-logo.jpg');
  assert.strictEqual(logoRes.status, 200);
  console.log('PASS: 0. Official BOT MAHARAJ logo master & favicon assets served');

  // 1. Super Admin Login & MFA + Login Attempt Lockout check
  const saLogin = await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'superadmin@maharaj.test', password: 'Maharaj!Super2026' })
  });
  assert.strictEqual(saLogin.status, 200);
  assert.strictEqual(saLogin.body.user.role, 'super_admin');
  const saToken = saLogin.body.token;
  console.log('PASS: 1. Super Admin authentication succeeded');

  // 2. Unauthorized Super Admin API access & public Super Admin signup rejection
  const unauthSa = await reqJson(base, '/api/superadmin/overview');
  assert.strictEqual(unauthSa.status, 401);
  const forgedReg = await reqJson(base, '/api/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      businessName: 'Hack Co',
      businessType: 'freelancer',
      name: 'Hacker',
      email: 'hacker@evil.test',
      password: 'Password123!',
      role: 'super_admin'
    })
  });
  assert.strictEqual(forgedReg.status, 201);
  assert.strictEqual(forgedReg.body.user.role, 'business_admin', 'Public signup must NEVER elevate to super_admin');
  const hackerSaCheck = await reqJson(base, '/api/superadmin/overview', {
    headers: { authorization: 'Bearer ' + forgedReg.body.token }
  });
  assert.strictEqual(hackerSaCheck.status, 403);
  console.log('PASS: 2. Unauthorized Super Admin API access & privilege escalation blocked');

  // 3. Create Dental Clinic + Restaurant via Super Admin
  const dentalCreate = await reqJson(base, '/api/superadmin/businesses', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({
      name: 'Maharaj Dental Clinic',
      businessType: 'dental_clinic',
      subscriptionPlan: 'pro',
      phone: '9876500001',
      address: 'Park Street, Kolkata',
      adminName: 'Dr. Rohit Sharma',
      adminEmail: 'rohit@maharajdental.test',
      adminLoginId: 'rohit_dental',
      adminPassword: 'DentalUser!2026'
    })
  });
  assert.strictEqual(dentalCreate.status, 201);
  const dentalId = dentalCreate.body.business.id;
  const dentalOwnerId = dentalCreate.body.adminUser.id;

  const restoCreate = await reqJson(base, '/api/superadmin/businesses', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({
      name: 'Shivam Restaurant',
      businessType: 'restaurant',
      subscriptionPlan: 'enterprise',
      phone: '9876500002',
      address: 'MG Road, Bengaluru',
      adminName: 'Shivam Verma',
      adminEmail: 'shivam@resto.test',
      adminLoginId: 'shivam_owner',
      adminPassword: 'RestoUser!2026'
    })
  });
  assert.strictEqual(restoCreate.status, 201);
  const restoId = restoCreate.body.business.id;
  const restoOwnerId = restoCreate.body.adminUser.id;
  console.log('PASS: 3. Multi-business provisioning (Dental Clinic + Restaurant)');

  // 4 & 5. Edit Dental & Restaurant profiles independently
  const editDental = await reqJson(base, `/api/superadmin/businesses/${dentalId}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({
      name: 'Maharaj Royal Dental Clinic',
      phone: '9876511111',
      timezone: 'Asia/Kolkata',
      description: 'Implant & cosmetic dentistry'
    })
  });
  assert.strictEqual(editDental.status, 200);
  assert.strictEqual(editDental.body.business.name, 'Maharaj Royal Dental Clinic');

  const editResto = await reqJson(base, `/api/superadmin/businesses/${restoId}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({
      name: 'Shivam Heritage Restaurant',
      phone: '9876522222',
      address: 'Indiranagar, Bengaluru'
    })
  });
  assert.strictEqual(editResto.status, 200);
  assert.strictEqual(editResto.body.business.name, 'Shivam Heritage Restaurant');
  console.log('PASS: 4 & 5. Dental and Restaurant business profiles edited cleanly without cross-impact');

  // 6 & 7. Owner Email & Login ID editing strictly scoped + uniqueness validation
  const dupEmailAttempt = await reqJson(base, `/api/superadmin/owners/${dentalOwnerId}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({ businessId: dentalId, email: 'shivam@resto.test' })
  });
  assert.strictEqual(dupEmailAttempt.status, 409, 'Duplicate owner email must be rejected');

  const mismatchAttempt = await reqJson(base, `/api/superadmin/owners/${dentalOwnerId}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({ businessId: restoId, email: 'wrong@scope.test' })
  });
  assert.strictEqual(mismatchAttempt.status, 409, 'Wrong businessId must be rejected cleanly');

  const editDentalOwner = await reqJson(base, `/api/superadmin/owners/${dentalOwnerId}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({ businessId: dentalId, name: 'Dr. Rohit S.', email: 'dr.rohit.new@maharajdental.test' })
  });
  assert.strictEqual(editDentalOwner.status, 200);
  assert.strictEqual(editDentalOwner.body.owner.email, 'dr.rohit.new@maharajdental.test');
  assert.strictEqual(editDentalOwner.body.notificationSent, true);

  const editRestoOwner = await reqJson(base, `/api/superadmin/owners/${restoOwnerId}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({ businessId: restoId, email: 'shivam.verma@resto.test', loginId: 'shivam_master' })
  });
  assert.strictEqual(editRestoOwner.status, 200);
  assert.strictEqual(editRestoOwner.body.owner.login_id, 'shivam_master');

  // Verify Dental owner did not change Restaurant owner & login via updated Login ID works
  const loginViaId = await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ loginId: 'shivam_master', password: 'RestoUser!2026' })
  });
  assert.strictEqual(loginViaId.status, 200);
  assert.strictEqual(loginViaId.body.user.email, 'shivam.verma@resto.test');
  let restoToken = loginViaId.body.token;
  console.log('PASS: 6 & 7. Owner emails & Login IDs edited safely per business + uniqueness enforced');

  // Seed a restaurant menu item & order while active
  const prodAdd = await reqJson(base, '/api/products', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + restoToken },
    body: JSON.stringify({ name: 'Paneer Tikka', price: '260', category: 'Starters' })
  });
  assert.strictEqual(prodAdd.status, 200);

  // 8 & 9. Password reset + immediate session revocation
  const dentalLogin1 = await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'dr.rohit.new@maharajdental.test', password: 'DentalUser!2026' })
  });
  assert.strictEqual(dentalLogin1.status, 200);
  const oldDentalToken = dentalLogin1.body.token;

  const resetTokRes = await reqJson(base, `/api/superadmin/owners/${dentalOwnerId}/reset-password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({ businessId: dentalId, generateToken: true, revokeSessions: true })
  });
  assert.strictEqual(resetTokRes.status, 200);
  assert(resetTokRes.body.resetToken);

  const confirmReset = await reqJson(base, '/api/auth/password-reset/confirm', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ resetToken: resetTokRes.body.resetToken, newPassword: 'NewDental!2026' })
  });
  assert.strictEqual(confirmReset.status, 200);

  // Old JWT must now fail immediately (token_version + session revoked)
  const revokedUse = await reqJson(base, '/api/auth/me', {
    headers: { authorization: 'Bearer ' + oldDentalToken }
  });
  assert.strictEqual(revokedUse.status, 401);

  const dentalLogin2 = await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'dr.rohit.new@maharajdental.test', password: 'NewDental!2026' })
  });
  assert.strictEqual(dentalLogin2.status, 200);
  const dentalToken = dentalLogin2.body.token;
  console.log('PASS: 8 & 9. Secure password reset token + instant session revocation');

  // 10. Owner suspension & reactivation + Lockout check
  const suspOwn = await reqJson(base, `/api/superadmin/owners/${dentalOwnerId}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({ active: false })
  });
  assert.strictEqual(suspOwn.status, 200);
  const suspendedLogin = await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'dr.rohit.new@maharajdental.test', password: 'NewDental!2026' })
  });
  assert.strictEqual(suspendedLogin.status, 403);

  await reqJson(base, `/api/superadmin/owners/${dentalOwnerId}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({ active: true })
  });
  const reactivatedLogin = await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'dr.rohit.new@maharajdental.test', password: 'NewDental!2026' })
  });
  assert.strictEqual(reactivatedLogin.status, 200);
  const activeDentalToken = reactivatedLogin.body.token;
  console.log('PASS: 10. Owner suspension & reactivation');

  // 11 & 12. Business suspension preserves data + blocks logins; activation restores everything
  const suspBiz = await reqJson(base, `/api/superadmin/businesses/${restoId}/suspend`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({ reason: 'Billing review' })
  });
  assert.strictEqual(suspBiz.status, 200);
  assert.strictEqual(suspBiz.body.business.status, 'suspended');

  const blockedRestoLogin = await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'shivam.verma@resto.test', password: 'RestoUser!2026' })
  });
  assert.strictEqual(blockedRestoLogin.status, 403);

  const actBiz = await reqJson(base, `/api/superadmin/businesses/${restoId}/activate`, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + saToken }
  });
  assert.strictEqual(actBiz.status, 200);
  const restoredLogin = await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'shivam.verma@resto.test', password: 'RestoUser!2026' })
  });
  assert.strictEqual(restoredLogin.status, 200);
  restoToken = restoredLogin.body.token;
  const prodCheck = await reqJson(base, '/api/products', {
    headers: { authorization: 'Bearer ' + restoToken }
  });
  assert.strictEqual(prodCheck.status, 200);
  assert(prodCheck.body.products.some(x => x.name === 'Paneer Tikka'), 'Menu data must be preserved after suspension');
  console.log('PASS: 11 & 12. Business suspension & activation with zero data loss');

  // 13. Module enable/disable preserves data and blocks disabled module routes
  await reqJson(base, `/api/superadmin/businesses/${restoId}/modules`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({ modules: { products: false } })
  });
  const modDisabledRes = await reqJson(base, '/api/products', {
    headers: { authorization: 'Bearer ' + restoToken }
  });
  assert.strictEqual(modDisabledRes.status, 403);

  await reqJson(base, `/api/superadmin/businesses/${restoId}/modules`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({ modules: { products: true } })
  });
  const modRestoredRes = await reqJson(base, '/api/products', {
    headers: { authorization: 'Bearer ' + restoToken }
  });
  assert.strictEqual(modRestoredRes.status, 200);
  assert(modRestoredRes.body.products.some(x => x.name === 'Paneer Tikka'));
  console.log('PASS: 13. Module toggling enforces access without deleting data');

  // 14. Theme assignment via Super Admin
  const thmUpd = await reqJson(base, `/api/superadmin/businesses/${dentalId}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({ themeId: 'healthcare', themeMode: 'dark' })
  });
  assert.strictEqual(thmUpd.status, 200);
  const dentalMe = await reqJson(base, '/api/auth/me', {
    headers: { authorization: 'Bearer ' + activeDentalToken }
  });
  assert.strictEqual(dentalMe.body.theme.themeId, 'healthcare');
  assert.strictEqual(dentalMe.body.theme.mode, 'dark');
  console.log('PASS: 14. Super Admin theme assignment verified');

  // 15. WhatsApp Fleet monitoring without exposing private creds
  const waFleet = await reqJson(base, '/api/superadmin/whatsapp', {
    headers: { authorization: 'Bearer ' + saToken }
  });
  assert.strictEqual(waFleet.status, 200);
  assert(waFleet.body.connections.some(c => c.businessId === restoId));
  assert.strictEqual(JSON.stringify(waFleet.body).includes('qrDataUrl'), false);
  console.log('PASS: 15. WhatsApp fleet monitor safe & accurate');

  // 16. Audit logs completeness
  const auditRes = await reqJson(base, '/api/superadmin/audit-logs', {
    headers: { authorization: 'Bearer ' + saToken }
  });
  assert.strictEqual(auditRes.status, 200);
  const actions = new Set(auditRes.body.logs.map(l => l.action));
  assert(actions.has('superadmin.business.create'));
  assert(actions.has('superadmin.owner.email_changed'));
  assert(actions.has('superadmin.owner.password_reset') || actions.has('superadmin.owner.reset_token_issued'));
  assert(actions.has('superadmin.business.suspended'));
  assert(actions.has('superadmin.business.activated'));
  assert(actions.has('superadmin.module.disabled'));
  console.log('PASS: 16. Audit logs capture all critical governance events');

  // 17 & 18. Strict tenant isolation + Staff / Viewer RBAC
  await reqJson(base, '/api/contacts', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + activeDentalToken },
    body: JSON.stringify({ phone: '919900112233', name: 'Dental Patient Only' })
  });
  const restoReadsDental = await reqJson(base, '/api/contacts', {
    headers: { authorization: 'Bearer ' + restoToken, 'x-business-id': dentalId }
  });
  assert.strictEqual(restoReadsDental.status, 403);

  const staffCreate = await reqJson(base, '/api/staff', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + activeDentalToken },
    body: JSON.stringify({ name: 'Dental Nurse', email: 'nurse@dental.test', password: 'NurseUser!2026', role: 'staff' })
  });
  assert.strictEqual(staffCreate.status, 201);
  const staffToken = (await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'nurse@dental.test', password: 'NurseUser!2026' })
  })).body.token;
  const staffBlocked = await reqJson(base, '/api/settings', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + staffToken },
    body: JSON.stringify({ botName: 'Illegal Edit' })
  });
  assert.strictEqual(staffBlocked.status, 403);
  console.log('PASS: 17 & 18. Cross-tenant isolation & staff RBAC enforced');

  // 19. Controlled Administrative Business Access + TOTP MFA + Lockout protection
  const startAcc = await reqJson(base, `/api/superadmin/businesses/${restoId}/access`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({ reason: 'Inspect menu config', durationMinutes: 30 })
  });
  assert.strictEqual(startAcc.status, 201);
  const accId = startAcc.body.session.id;

  const accMe = await reqJson(base, '/api/auth/me', {
    headers: { authorization: 'Bearer ' + saToken, 'x-admin-access-id': accId }
  });
  assert.strictEqual(accMe.status, 200);
  assert.strictEqual(accMe.body.adminAccessSession.businessId, restoId);
  assert.strictEqual(accMe.body.business.name, 'Shivam Heritage Restaurant');

  const endAcc = await reqJson(base, '/api/superadmin/access/end', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({ sessionId: accId })
  });
  assert.strictEqual(endAcc.status, 200);

  const expiredAccUse = await reqJson(base, '/api/auth/me', {
    headers: { authorization: 'Bearer ' + saToken, 'x-admin-access-id': accId }
  });
  assert.strictEqual(expiredAccUse.status, 403);

  // Test TOTP MFA enable & login challenge
  const mfaSetup = await reqJson(base, '/api/auth/mfa/setup', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + activeDentalToken }
  });
  assert.strictEqual(mfaSetup.status, 200);
  const code = generateTotpCode(mfaSetup.body.secret);
  const mfaEn = await reqJson(base, '/api/auth/mfa/enable', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + activeDentalToken },
    body: JSON.stringify({ code })
  });
  assert.strictEqual(mfaEn.status, 200);
  const mfaChallenge = await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'dr.rohit.new@maharajdental.test', password: 'NewDental!2026' })
  });
  assert.strictEqual(mfaChallenge.status, 401);
  assert.strictEqual(mfaChallenge.body.mfaRequired, true);
  const mfaPass = await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'dr.rohit.new@maharajdental.test', password: 'NewDental!2026', mfaCode: generateTotpCode(mfaSetup.body.secret) })
  });
  assert.strictEqual(mfaPass.status, 200);

  // Test login attempt lockout protection
  for (let i = 0; i < 4; i++) {
    await reqJson(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'shivam.verma@resto.test', password: 'WrongPassword!' })
    });
  }
  const lockedTry = await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'shivam.verma@resto.test', password: 'RestoUser!2026' })
  });
  assert.strictEqual(lockedTry.status, 429);
  assert.strictEqual(lockedTry.body.locked, true);

  // Overview KPIs check from real DB
  const ovRes = await reqJson(base, '/api/superadmin/overview', {
    headers: { authorization: 'Bearer ' + saToken }
  });
  assert.strictEqual(ovRes.status, 200);
  assert(ovRes.body.overview.totalBusinesses >= 3);
  assert(ovRes.body.overview.totalBusinessOwners >= 3);
  console.log('PASS: 19. Controlled Admin Access + TOTP MFA + Login Lockout + Real DB Overview');

  // 20. Module mutation enforcement (crm / leads / bookings.csv) + PDF magic bytes + Backup/Restore
  await reqJson(base, `/api/superadmin/businesses/${restoId}/modules`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({ modules: { crm: false, leads: false, bookings: false } })
  });
  assert.strictEqual((await reqJson(base, '/api/contacts', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + restoToken },
    body: JSON.stringify({ phone: '919988776655', name: 'Blocked CRM' })
  })).status, 403);
  assert.strictEqual((await reqJson(base, '/api/followups', {
    headers: { authorization: 'Bearer ' + restoToken }
  })).status, 403);
  assert.strictEqual((await fetch(base + '/api/bookings.csv', {
    headers: { authorization: 'Bearer ' + restoToken }
  })).status, 403);
  await reqJson(base, `/api/superadmin/businesses/${restoId}/modules`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
    body: JSON.stringify({ modules: { crm: true, leads: true, bookings: true } })
  });

  // PDF magic byte rejection (%PDF- check)
  const fakeFd = new FormData();
  fakeFd.append('menuPdf', new Blob(['<html>fake pdf</html>'], { type: 'application/pdf' }), 'menu.pdf');
  const fakePdfRes = await fetch(base + '/api/menu/pdf-upload', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + restoToken },
    body: fakeFd
  });
  assert.strictEqual(fakePdfRes.status, 400);

  // Backup + Restore verification
  fs.mkdirSync(path.join(TEST_ROOT, 'auth', restoId), { recursive: true });
  fs.writeFileSync(path.join(TEST_ROOT, 'auth', restoId, 'creds.json'), '{"ok":true}');
  const bak = await runBackup({ dataDir: TEST_ROOT });
  assert(fs.existsSync(path.join(bak.snapshotDir, 'manifest.json')));
  fs.unlinkSync(path.join(TEST_ROOT, 'auth', restoId, 'creds.json'));
  const rst = await runRestore({ snapshotDir: bak.snapshotDir, dataDir: TEST_ROOT });
  assert.strictEqual(rst.ok, true);
  assert(fs.existsSync(path.join(TEST_ROOT, 'auth', restoId, 'creds.json')));
  console.log('PASS: 20. Module mutation RBAC, PDF %PDF- validation & Backup/Restore round-trip');

  await new Promise(r => server.close(r));
  await db.closeDb();
  console.log('\nSuper Admin Security & SaaS Suite: 21 checks passed, 0 failed.');
}

run().catch(async err => {
  console.error('\nTEST FAILURE:', err);
  try { await db.closeDb(); } catch (_) {}
  process.exit(1);
});
