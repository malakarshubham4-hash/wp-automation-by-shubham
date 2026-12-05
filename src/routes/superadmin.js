const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db/client');
const repo = require('../db/repositories');
const waManager = require('../whatsapp/manager');
const { requireAuth, requireRole } = require('../middleware/auth');
const { ALL_MODULES } = require('../config/presets');
const { THEMES, getPlatformThemeSettings, resolveBusinessTheme, isValidHexColor } = require('../config/themes');
const { makeId } = require('../utils/text');

const router = express.Router();

router.use(requireAuth, requireRole('super_admin'));

router.get('/overview', async (req, res) => {
  try {
    const bizRes = await db.query('SELECT id, status FROM businesses');
    const msgRes = await db.query('SELECT COUNT(*)::int AS cnt FROM messages');
    const aptRes = await db.query("SELECT COUNT(*)::int AS cnt FROM appointments WHERE status = 'pending'");
    const ordRes = await db.query("SELECT COUNT(*)::int AS cnt FROM orders WHERE status = 'pending'");
    const bkgRes = await db.query("SELECT COUNT(*)::int AS cnt FROM bookings WHERE status = 'pending'");
    const usrRes = await db.query('SELECT COUNT(*)::int AS cnt FROM users');

    let connectedWa = 0;
    let disconnectedWa = 0;
    for (const b of bizRes.rows) {
      const st = waManager.getPublicStatus(b.id);
      if (st.connection === 'open') connectedWa++;
      else disconnectedWa++;
    }

    return res.json({
      ok: true,
      overview: {
        totalBusinesses: bizRes.rows.length,
        activeBusinesses: bizRes.rows.filter(b => b.status === 'active').length,
        connectedWhatsapp: connectedWa,
        disconnectedWhatsapp: disconnectedWa,
        totalMessages: msgRes.rows[0]?.cnt || 0,
        pendingAppointments: aptRes.rows[0]?.cnt || 0,
        pendingOrders: ordRes.rows[0]?.cnt || 0,
        pendingBookings: bkgRes.rows[0]?.cnt || 0,
        totalUsers: usrRes.rows[0]?.cnt || 0,
        systemHealth: {
          status: 'healthy',
          dbMode: db.getDbMode().mode,
          uptimeSec: Math.floor(process.uptime()),
          memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024)
        }
      }
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/businesses', async (req, res) => {
  try {
    const bizRes = await db.query('SELECT * FROM businesses ORDER BY created_at DESC');
    const out = [];
    for (const b of bizRes.rows) {
      const [mods, usersRes, msgCount, aptCount, ordCount] = await Promise.all([
        repo.getBusinessModules(b.id),
        db.query('SELECT id, email, name, role_key, active FROM users WHERE business_id = $1', [b.id]),
        db.query('SELECT COUNT(*)::int AS cnt FROM messages WHERE business_id = $1', [b.id]),
        db.query('SELECT COUNT(*)::int AS cnt FROM appointments WHERE business_id = $1', [b.id]),
        db.query('SELECT COUNT(*)::int AS cnt FROM orders WHERE business_id = $1', [b.id])
      ]);
      out.push({
        ...b,
        modules: mods,
        users: usersRes.rows,
        whatsapp: waManager.getPublicStatus(b.id),
        counts: {
          messages: msgCount.rows[0]?.cnt || 0,
          appointments: aptCount.rows[0]?.cnt || 0,
          orders: ordCount.rows[0]?.cnt || 0
        }
      });
    }
    return res.json({ ok: true, businesses: out, availableModules: ALL_MODULES });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/businesses', async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const businessType = String(req.body?.businessType || 'freelancer').trim();
    const subscriptionPlan = String(req.body?.subscriptionPlan || 'pro').trim();
    if (!name) return res.status(400).json({ ok: false, error: 'Business name is required' });

    const business = await repo.createBusiness({ name, businessType, subscriptionPlan });

    let adminUser = null;
    if (req.body?.adminEmail && req.body?.adminPassword) {
      const email = String(req.body.adminEmail).trim().toLowerCase();
      const password = String(req.body.adminPassword);
      if (password.length < 8) {
        return res.status(400).json({ ok: false, error: 'Admin password must be at least 8 characters' });
      }
      const existing = await db.query('SELECT id FROM users WHERE email = $1', [email]);
      if (existing.rows.length) {
        return res.status(409).json({ ok: false, error: 'Admin email already exists' });
      }
      const hash = await bcrypt.hash(password, 10);
      const userId = makeId('usr');
      await db.query(
        `INSERT INTO users (id, business_id, email, name, password_hash, role_key, active)
         VALUES ($1,$2,$3,$4,$5,'business_admin',TRUE)`,
        [userId, business.id, email, req.body.adminName || `${name} Admin`, hash]
      );
      adminUser = { id: userId, email, role: 'business_admin' };
    }

    await repo.writeAuditLog({
      businessId: business.id,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'superadmin.business.create',
      resourceType: 'business',
      resourceId: business.id,
      details: { name, businessType, subscriptionPlan },
      ipAddress: req.ip
    });

    return res.status(201).json({ ok: true, business, adminUser });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.put('/businesses/:id', async (req, res) => {
  try {
    const biz = await repo.getBusinessById(req.params.id);
    if (!biz) return res.status(404).json({ ok: false, error: 'Business not found' });

    const name = req.body?.name !== undefined ? String(req.body.name).trim() : biz.name;
    const status = req.body?.status !== undefined ? String(req.body.status) : biz.status;
    const subscriptionPlan = req.body?.subscriptionPlan !== undefined ? String(req.body.subscriptionPlan) : biz.subscription_plan;
    const subscriptionStatus = req.body?.subscriptionStatus !== undefined ? String(req.body.subscriptionStatus) : biz.subscription_status;

    const upd = await db.query(
      `UPDATE businesses SET name = $2, status = $3, subscription_plan = $4, subscription_status = $5, updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [req.params.id, name, status, subscriptionPlan, subscriptionStatus]
    );

    if (status !== 'active') {
      await waManager.teardownSocket(req.params.id, false);
    }

    await repo.writeAuditLog({
      businessId: req.params.id,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'superadmin.business.update',
      resourceType: 'business',
      resourceId: req.params.id,
      details: { status, subscriptionPlan, subscriptionStatus },
      ipAddress: req.ip
    });

    return res.json({ ok: true, business: upd.rows[0] });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.put('/businesses/:id/modules', async (req, res) => {
  try {
    const biz = await repo.getBusinessById(req.params.id);
    if (!biz) return res.status(404).json({ ok: false, error: 'Business not found' });

    const modules = await repo.setBusinessModules(req.params.id, req.body?.modules || {});
    await repo.writeAuditLog({
      businessId: req.params.id,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'superadmin.business.modules',
      resourceType: 'business_modules',
      resourceId: req.params.id,
      details: req.body?.modules || {},
      ipAddress: req.ip
    });
    return res.json({ ok: true, modules });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/businesses/:id/admins', async (req, res) => {
  try {
    const biz = await repo.getBusinessById(req.params.id);
    if (!biz) return res.status(404).json({ ok: false, error: 'Business not found' });

    const email = String(req.body?.email || '').trim().toLowerCase();
    const name = String(req.body?.name || '').trim();
    const password = String(req.body?.password || '');
    const roleKey = ['business_admin', 'staff', 'viewer'].includes(req.body?.role) ? req.body.role : 'business_admin';

    if (!email || !name || password.length < 8) {
      return res.status(400).json({ ok: false, error: 'Valid email, name, and password (min 8 chars) are required' });
    }

    const exists = await db.query('SELECT id FROM users WHERE email = $1', [email]);
    if (exists.rows.length) return res.status(409).json({ ok: false, error: 'Email already exists' });

    const id = makeId('usr');
    const hash = await bcrypt.hash(password, 10);
    await db.query(
      `INSERT INTO users (id, business_id, email, name, password_hash, role_key, active)
       VALUES ($1,$2,$3,$4,$5,$6,TRUE)`,
      [id, req.params.id, email, name, hash, roleKey]
    );

    return res.status(201).json({ ok: true, user: { id, email, name, role: roleKey, businessId: req.params.id } });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/whatsapp', async (req, res) => {
  const bizRes = await db.query('SELECT id, name, business_type, status FROM businesses ORDER BY name');
  const connections = bizRes.rows.map(b => ({
    businessId: b.id,
    businessName: b.name,
    businessType: b.business_type,
    businessStatus: b.status,
    ...waManager.getPublicStatus(b.id)
  }));
  return res.json({ ok: true, connections });
});

router.get('/themes', async (req, res) => {
  const r = await db.query("SELECT value FROM system_settings WHERE key = 'platform'");
  const platformConfig = r.rows[0]?.value || {};
  const themeSettings = getPlatformThemeSettings(platformConfig);
  return res.json({
    ok: true,
    themes: Object.values(THEMES),
    ...themeSettings
  });
});

router.put('/themes', async (req, res) => {
  const r = await db.query("SELECT value FROM system_settings WHERE key = 'platform'");
  const current = r.rows[0]?.value || {};
  const currentThemeSettings = getPlatformThemeSettings(current);

  const enabledThemes = { ...currentThemeSettings.enabledThemes };
  if (req.body?.enabledThemes && typeof req.body.enabledThemes === 'object') {
    for (const [k, v] of Object.entries(req.body.enabledThemes)) {
      if (THEMES[k]) enabledThemes[k] = !!v;
    }
  }
  // Never allow disabling every single theme
  if (!Object.values(enabledThemes).some(Boolean)) {
    enabledThemes.business = true;
  }

  const defaultThemeByCategory = { ...currentThemeSettings.defaultThemeByCategory };
  if (req.body?.defaultThemeByCategory && typeof req.body.defaultThemeByCategory === 'object') {
    for (const [cat, tid] of Object.entries(req.body.defaultThemeByCategory)) {
      if (THEMES[tid]) defaultThemeByCategory[cat] = tid;
    }
  }

  const defaultThemeMode = ['light', 'dark', 'system'].includes(req.body?.defaultMode)
    ? req.body.defaultMode
    : currentThemeSettings.defaultMode;

  const next = {
    ...current,
    enabledThemes,
    defaultThemeByCategory,
    defaultThemeMode,
    updatedAt: new Date().toISOString()
  };

  await db.query(
    `INSERT INTO system_settings (key, value, updated_at) VALUES ('platform', $1::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [JSON.stringify(next)]
  );

  await repo.writeAuditLog({
    businessId: null,
    userId: req.auth.userId,
    userEmail: req.auth.email,
    userRole: req.auth.role,
    action: 'superadmin.themes.update',
    resourceType: 'system_settings',
    resourceId: 'platform',
    details: { enabledThemes, defaultThemeByCategory, defaultThemeMode },
    ipAddress: req.ip
  });

  return res.json({
    ok: true,
    themes: Object.values(THEMES),
    ...getPlatformThemeSettings(next)
  });
});

router.get('/config', async (req, res) => {
  const r = await db.query("SELECT value FROM system_settings WHERE key = 'platform'");
  return res.json({ ok: true, config: r.rows[0]?.value || {} });
});

router.put('/config', async (req, res) => {
  const r = await db.query("SELECT value FROM system_settings WHERE key = 'platform'");
  const current = r.rows[0]?.value || {};
  const next = { ...current, ...(req.body || {}), updatedAt: new Date().toISOString() };
  await db.query(
    `INSERT INTO system_settings (key, value, updated_at) VALUES ('platform', $1::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [JSON.stringify(next)]
  );
  return res.json({ ok: true, config: next });
});

module.exports = router;
