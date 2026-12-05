const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TEST_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-maharaj-theme-'));
process.env.SKIP_WA_START = '1';
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = TEST_ROOT;
process.env.JWT_SECRET = 'test-theme-suite-secret';
process.env.SUPER_ADMIN_EMAIL = 'sa@theme.test';
process.env.SUPER_ADMIN_PASSWORD = 'SuperTheme!2026';

const db = require('../src/db/client');
const { startServer } = require('../src/server');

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

  const saToken = (await reqJson(base, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'sa@theme.test', password: 'SuperTheme!2026' })
  })).body.token;

  let passed = 0;
  async function check(name, fn) {
    await fn();
    console.log(`PASS: ${name}`);
    passed++;
  }

  const created = {};
  const expectedMap = [
    ['restaurant', 'restaurant', 'Shivam Restaurant'],
    ['doctor', 'healthcare', 'ABC Dental Clinic'],
    ['salon', 'beauty', 'XYZ Beauty Studio'],
    ['realestate', 'property', 'Prime Estates'],
    ['tutor', 'education', 'Apex Coaching'],
    ['ecommerce', 'commerce', 'GreenMart Store'],
    ['freelancer', 'business', 'ConsultPro Services']
  ];

  await check('1. Auto-assign correct industry theme for all 7 business categories', async () => {
    for (const [bType, expectedThemeId, bizName] of expectedMap) {
      const email = `admin_${bType}@theme.test`;
      const res = await reqJson(base, '/api/superadmin/businesses', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
        body: JSON.stringify({
          name: bizName,
          businessType: bType,
          adminEmail: email,
          adminPassword: 'Password!2026'
        })
      });
      assert.strictEqual(res.status, 201);
      const tok = (await reqJson(base, '/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password: 'Password!2026' })
      })).body.token;

      const me = await reqJson(base, '/api/auth/me', { headers: { authorization: 'Bearer ' + tok } });
      assert.strictEqual(me.body.theme.themeId, expectedThemeId, `${bType} must get ${expectedThemeId}`);
      assert.strictEqual(me.body.theme.displayName, bizName);
      assert.strictEqual(me.body.theme.mode, 'light');
      created[bType] = { id: res.body.business.id, token: tok };
    }
  });

  await check('2. Business Admin customizes brand name, logo, colors & light/dark mode and persists', async () => {
    const { token } = created.restaurant;
    const upd = await reqJson(base, '/api/settings/theme', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify({
        themeId: 'restaurant',
        mode: 'dark',
        displayName: 'Shivam Royal Kitchen',
        logoUrl: 'https://example.com/logo.png',
        customColors: { primary: '#b93815', secondary: '#2c1810', accent: '#f59e0b' }
      })
    });
    assert.strictEqual(upd.status, 200);
    assert.strictEqual(upd.body.theme.mode, 'dark');
    assert.strictEqual(upd.body.theme.displayName, 'Shivam Royal Kitchen');
    assert.strictEqual(upd.body.theme.customColors.primary, '#b93815');

    // Verify persistence via /api/auth/me
    const me = await reqJson(base, '/api/auth/me', { headers: { authorization: 'Bearer ' + token } });
    assert.strictEqual(me.body.theme.mode, 'dark');
    assert.strictEqual(me.body.theme.displayName, 'Shivam Royal Kitchen');

    // Reset to default
    const rst = await reqJson(base, '/api/settings/theme', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify({ resetToDefault: true })
    });
    assert.strictEqual(rst.status, 200);
    assert.strictEqual(rst.body.theme.themeId, 'restaurant');
    assert.strictEqual(rst.body.theme.mode, 'light');
    assert.deepStrictEqual(rst.body.theme.customColors, {});
  });

  await check('3. Color & logo validation rejects invalid hex and unsafe URLs', async () => {
    const { token } = created.doctor;
    const badHex = await reqJson(base, '/api/settings/theme', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify({ customColors: { primary: 'not-a-hex' } })
    });
    assert.strictEqual(badHex.status, 400);

    const badLogo = await reqJson(base, '/api/settings/theme', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify({ logoUrl: 'javascript:alert(1)' })
    });
    assert.strictEqual(badLogo.status, 400);
  });

  await check('4. Tenant isolation & RBAC on theme endpoints', async () => {
    // Restaurant admin cannot spoof Clinic tenantId
    const crossTenant = await reqJson(base, '/api/settings/theme', {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + created.restaurant.token,
        'x-business-id': created.doctor.id
      },
      body: JSON.stringify({ mode: 'dark' })
    });
    assert.strictEqual(crossTenant.status, 403);

    // Staff cannot modify business theme
    await reqJson(base, '/api/staff', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + created.doctor.token },
      body: JSON.stringify({ name: 'Nurse', email: 'nurse@theme.test', password: 'NursePassword!1', role: 'staff' })
    });
    const staffTok = (await reqJson(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'nurse@theme.test', password: 'NursePassword!1' })
    })).body.token;
    const staffTheme = await reqJson(base, '/api/settings/theme', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + staffTok },
      body: JSON.stringify({ mode: 'dark' })
    });
    assert.strictEqual(staffTheme.status, 403);

    // Business Admin cannot access Super Admin theme governance
    const bizSa = await reqJson(base, '/api/superadmin/themes', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + created.doctor.token },
      body: JSON.stringify({ enabledThemes: { beauty: false } })
    });
    assert.strictEqual(bizSa.status, 403);
  });

  await check('5. Super Admin enables/disables themes & manages category defaults', async () => {
    const upd = await reqJson(base, '/api/superadmin/themes', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saToken },
      body: JSON.stringify({
        enabledThemes: { beauty: false },
        defaultThemeByCategory: { salon: 'business' }
      })
    });
    assert.strictEqual(upd.status, 200);
    assert.strictEqual(upd.body.enabledThemes.beauty, false);

    // Business admin cannot pick disabled theme
    const tryDisabled = await reqJson(base, '/api/settings/theme', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + created.salon.token },
      body: JSON.stringify({ themeId: 'beauty' })
    });
    assert.strictEqual(tryDisabled.status, 400);
  });

  server.close();
  await db.closeDb();
  fs.rmSync(TEST_ROOT, { recursive: true, force: true });
  console.log(`\nTheme Suite: ${passed} passed, 0 failed.`);
}

run().catch(err => {
  console.error('THEME SUITE FAILED:', err);
  process.exit(1);
});
