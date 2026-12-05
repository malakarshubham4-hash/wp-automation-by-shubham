const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db/client');
const repo = require('../db/repositories');
const { signToken, requireAuth } = require('../middleware/auth');
const { authLimiter } = require('../middleware/security');
const { makeId } = require('../utils/text');
const { THEMES, resolveBusinessTheme, getPlatformThemeSettings } = require('../config/themes');

const router = express.Router();

router.post('/login', authLimiter, async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!email || !password) {
      return res.status(400).json({ ok: false, error: 'Email and password are required' });
    }

    const userRes = await db.query('SELECT * FROM users WHERE email = $1', [email]);
    const user = userRes.rows[0];
    if (!user || !user.active) {
      return res.status(401).json({ ok: false, error: 'Invalid email or password' });
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ ok: false, error: 'Invalid email or password' });
    }

    let business = null;
    let modules = {};
    if (user.business_id) {
      business = await repo.getBusinessById(user.business_id);
      if (!business || business.status !== 'active') {
        return res.status(403).json({ ok: false, error: 'Business account is inactive or suspended' });
      }
      modules = await repo.getBusinessModules(user.business_id);
    }

    await db.query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);
    const token = signToken(user);

    res.cookie('bm_token', token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production' && process.env.COOKIE_SECURE === '1',
      maxAge: 7 * 24 * 60 * 60 * 1000
    });

    await repo.writeAuditLog({
      businessId: user.business_id,
      userId: user.id,
      userEmail: user.email,
      userRole: user.role_key,
      action: 'auth.login',
      resourceType: 'user',
      resourceId: user.id,
      ipAddress: req.ip
    });

    return res.json({
      ok: true,
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role_key,
        businessId: user.business_id
      },
      business: business ? {
        id: business.id,
        name: business.name,
        businessType: business.business_type,
        subscriptionPlan: business.subscription_plan
      } : null,
      modules
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/register', authLimiter, async (req, res) => {
  try {
    const sysRes = await db.query("SELECT value FROM system_settings WHERE key = 'platform'");
    const platform = sysRes.rows[0]?.value || {};
    if (platform.allowSelfSignup === false) {
      return res.status(403).json({ ok: false, error: 'Self-registration is disabled by Super Admin' });
    }

    const name = String(req.body?.name || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const businessName = String(req.body?.businessName || '').trim();
    const businessType = String(req.body?.businessType || 'freelancer').trim();

    if (!name || !email || password.length < 8 || !businessName) {
      return res.status(400).json({
        ok: false,
        error: 'Name, valid email, businessName, and password (min 8 chars) are required'
      });
    }

    const existing = await db.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length) {
      return res.status(409).json({ ok: false, error: 'Email already registered' });
    }

    const business = await repo.createBusiness({
      name: businessName,
      businessType,
      subscriptionPlan: platform.defaultPlan || 'starter'
    });

    const userId = makeId('usr');
    const hash = await bcrypt.hash(password, 10);
    await db.query(
      `INSERT INTO users (id, business_id, email, name, password_hash, role_key, active)
       VALUES ($1, $2, $3, $4, $5, 'business_admin', TRUE)`,
      [userId, business.id, email, name, hash]
    );

    const user = { id: userId, email, name, role_key: 'business_admin', business_id: business.id };
    const token = signToken(user);
    const modules = await repo.getBusinessModules(business.id);

    res.cookie('bm_token', token, {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000
    });

    await repo.writeAuditLog({
      businessId: business.id,
      userId,
      userEmail: email,
      userRole: 'business_admin',
      action: 'auth.register',
      resourceType: 'business',
      resourceId: business.id,
      ipAddress: req.ip
    });

    return res.status(201).json({
      ok: true,
      token,
      user: { id: userId, email, name, role: 'business_admin', businessId: business.id },
      business: { id: business.id, name: business.name, businessType: business.business_type },
      modules
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/logout', (req, res) => {
  res.clearCookie('bm_token');
  return res.json({ ok: true });
});

router.get('/me', requireAuth, async (req, res) => {
  const business = req.tenantId ? await repo.getBusinessById(req.tenantId) : null;
  const modules = req.tenantId ? await repo.getBusinessModules(req.tenantId) : {};
  const sysRes = await db.query("SELECT value FROM system_settings WHERE key = 'platform'");
  const platformConfig = sysRes.rows[0]?.value || {};
  const themeSettings = getPlatformThemeSettings(platformConfig);
  const resolvedTheme = resolveBusinessTheme(business, platformConfig);
  const enabledCatalog = Object.values(THEMES).filter(t => themeSettings.enabledThemes[t.id] !== false);

  return res.json({
    ok: true,
    user: {
      id: req.auth.userId,
      email: req.auth.email,
      name: req.auth.name,
      role: req.auth.role,
      businessId: req.auth.businessId,
      activeTenantId: req.tenantId
    },
    business: business ? {
      id: business.id,
      name: business.name,
      businessType: business.business_type,
      status: business.status,
      subscriptionPlan: business.subscription_plan
    } : null,
    modules,
    theme: resolvedTheme,
    availableThemes: enabledCatalog
  });
});

router.put('/password', requireAuth, async (req, res) => {
  if (!req.auth.userId) {
    return res.status(400).json({ ok: false, error: 'Password change only supported for user accounts' });
  }
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');
  if (newPassword.length < 8) {
    return res.status(400).json({ ok: false, error: 'New password must be at least 8 characters' });
  }
  const userRes = await db.query('SELECT password_hash FROM users WHERE id = $1', [req.auth.userId]);
  if (!userRes.rows.length) return res.status(404).json({ ok: false, error: 'User not found' });

  const match = await bcrypt.compare(currentPassword, userRes.rows[0].password_hash);
  if (!match) return res.status(401).json({ ok: false, error: 'Current password is incorrect' });

  const hash = await bcrypt.hash(newPassword, 10);
  await db.query('UPDATE users SET password_hash = $2, updated_at = NOW() WHERE id = $1', [req.auth.userId, hash]);
  return res.json({ ok: true });
});

module.exports = router;
