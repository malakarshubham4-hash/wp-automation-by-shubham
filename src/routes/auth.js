const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const db = require('../db/client');
const repo = require('../db/repositories');
const { signToken, requireAuth } = require('../middleware/auth');
const { authLimiter } = require('../middleware/security');
const { makeId } = require('../utils/text');
const { generateBase32Secret, verifyTotpCode, buildOtpAuthUri } = require('../utils/totp');
const { THEMES, resolveBusinessTheme, getPlatformThemeSettings } = require('../config/themes');
const { DEFAULT_BUSINESS_CATEGORIES } = require('../config/presets');

const router = express.Router();

const MAX_FAILED_LOGIN_ATTEMPTS = Number(process.env.MAX_FAILED_LOGIN_ATTEMPTS || 5);
const LOCKOUT_MINUTES = Number(process.env.LOGIN_LOCKOUT_MINUTES || 15);

async function createAndTrackSession(user, req) {
  const jti = makeId('ses');
  const token = signToken(user, { jti });
  await db.query(
    `INSERT INTO user_sessions (id, user_id, jti, ip_address, user_agent, expires_at)
     VALUES ($1, $2, $3, $4, $5, NOW() + INTERVAL '7 days')`,
    [
      makeId('us'),
      user.id,
      jti,
      String(req.ip || ''),
      String(req.headers['user-agent'] || '').slice(0, 240)
    ]
  );
  return { token, jti };
}

router.post('/login', authLimiter, async (req, res) => {
  try {
    const identifier = String(req.body?.email || req.body?.identifier || req.body?.loginId || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const mfaCode = String(req.body?.mfaCode || req.body?.otp || '').trim();
    if (!identifier || !password) {
      return res.status(400).json({ ok: false, error: 'Email/Login ID and password are required' });
    }

    const userRes = await db.query(
      `SELECT * FROM users
       WHERE (LOWER(email) = $1 OR (login_id IS NOT NULL AND LOWER(login_id) = $1))
         AND deleted_at IS NULL
       LIMIT 1`,
      [identifier]
    );
    const user = userRes.rows[0];
    if (!user) {
      return res.status(401).json({ ok: false, error: 'Invalid credentials' });
    }

    if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
      const minsLeft = Math.max(1, Math.ceil((new Date(user.locked_until).getTime() - Date.now()) / 60000));
      await repo.writeAuditLog({
        businessId: user.business_id,
        userId: user.id,
        userEmail: user.email,
        userRole: user.role_key,
        action: 'auth.login.blocked_lockout',
        resourceType: 'user',
        resourceId: user.id,
        details: { minsLeft },
        ipAddress: req.ip
      });
      return res.status(429).json({
        ok: false,
        locked: true,
        error: `Account temporarily locked due to too many failed attempts. Try again in ${minsLeft} minute(s).`
      });
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      const nextFails = Number(user.failed_login_attempts || 0) + 1;
      const shouldLock = nextFails >= MAX_FAILED_LOGIN_ATTEMPTS;
      await db.query(
        `UPDATE users
         SET failed_login_attempts = $2,
             locked_until = CASE WHEN $3 THEN NOW() + ($4 || ' minutes')::interval ELSE locked_until END,
             updated_at = NOW()
         WHERE id = $1`,
        [user.id, nextFails, shouldLock, String(LOCKOUT_MINUTES)]
      );
      await repo.writeAuditLog({
        businessId: user.business_id,
        userId: user.id,
        userEmail: user.email,
        userRole: user.role_key,
        action: shouldLock ? 'auth.login.locked' : 'auth.login.failed',
        resourceType: 'user',
        resourceId: user.id,
        details: { attempts: nextFails },
        ipAddress: req.ip
      });
      return res.status(shouldLock ? 429 : 401).json({
        ok: false,
        locked: shouldLock,
        error: shouldLock
          ? `Too many failed login attempts. Account locked for ${LOCKOUT_MINUTES} minutes.`
          : 'Invalid email/login ID or password'
      });
    }

    if (!user.active) {
      return res.status(403).json({
        ok: false,
        error: 'Your user account has been suspended. Please contact your administrator.'
      });
    }

    if (user.mfa_enabled) {
      if (!mfaCode) {
        return res.status(401).json({
          ok: false,
          mfaRequired: true,
          error: 'Authenticator MFA code is required for this account'
        });
      }
      if (!verifyTotpCode(user.mfa_secret, mfaCode)) {
        await repo.writeAuditLog({
          businessId: user.business_id,
          userId: user.id,
          userEmail: user.email,
          userRole: user.role_key,
          action: 'auth.mfa.failed',
          resourceType: 'user',
          resourceId: user.id,
          ipAddress: req.ip
        });
        return res.status(401).json({ ok: false, mfaRequired: true, error: 'Invalid MFA verification code' });
      }
    }

    let business = null;
    let modules = {};
    if (user.business_id) {
      business = await repo.getBusinessById(user.business_id);
      if (!business || business.deleted_at || business.status !== 'active') {
        const msg = business?.status === 'suspended'
          ? 'This business account is currently suspended. Contact BOT MAHARAJ support.'
          : 'Business account is inactive or unavailable.';
        return res.status(403).json({ ok: false, error: msg });
      }
      modules = await repo.getBusinessModules(user.business_id);
    }

    await db.query(
      'UPDATE users SET last_login_at = NOW(), failed_login_attempts = 0, locked_until = NULL WHERE id = $1',
      [user.id]
    );

    const { token } = await createAndTrackSession(user, req);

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
      details: { via: identifier === user.login_id ? 'login_id' : 'email', mfa: !!user.mfa_enabled },
      ipAddress: req.ip
    });

    return res.json({
      ok: true,
      token,
      user: {
        id: user.id,
        email: user.email,
        loginId: user.login_id || '',
        name: user.name,
        role: user.role_key,
        businessId: user.business_id,
        mfaEnabled: !!user.mfa_enabled,
        mustResetPassword: !!user.must_reset_password
      },
      business: business ? {
        id: business.id,
        name: business.name,
        businessType: business.business_type,
        status: business.status,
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
    const loginId = req.body?.loginId ? String(req.body.loginId).trim().toLowerCase() : null;
    const password = String(req.body?.password || '');
    const businessName = String(req.body?.businessName || '').trim();
    const businessType = String(req.body?.businessType || 'freelancer').trim();

    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8 || !businessName) {
      return res.status(400).json({
        ok: false,
        error: 'Name, valid email, businessName, and password (min 8 chars) are required'
      });
    }

    const existing = await db.query(
      'SELECT id FROM users WHERE LOWER(email) = $1 OR ($2::text IS NOT NULL AND LOWER(login_id) = $2)',
      [email, loginId]
    );
    if (existing.rows.length) {
      return res.status(409).json({ ok: false, error: 'Email or Login ID already registered' });
    }

    const business = await repo.createBusiness({
      name: businessName,
      businessType,
      subscriptionPlan: platform.defaultPlan || 'starter',
      email
    });

    // Public signup is strictly scoped to business_admin (never super_admin)
    const userId = makeId('usr');
    const hash = await bcrypt.hash(password, 10);
    await db.query(
      `INSERT INTO users (id, business_id, email, login_id, name, password_hash, role_key, active)
       VALUES ($1, $2, $3, $4, $5, $6, 'business_admin', TRUE)`,
      [userId, business.id, email, loginId, name, hash]
    );
    await db.query('UPDATE businesses SET assigned_owner_id = $2 WHERE id = $1', [business.id, userId]);

    const user = { id: userId, email, login_id: loginId, name, role_key: 'business_admin', business_id: business.id, token_version: 1 };
    const { token } = await createAndTrackSession(user, req);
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
      user: { id: userId, email, loginId: loginId || '', name, role: 'business_admin', businessId: business.id },
      business: { id: business.id, name: business.name, businessType: business.business_type, status: business.status },
      modules
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/logout', async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || '');
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (bearer && bearer.split('.').length === 3) {
      try {
        const decoded = jwt.verify(bearer, env.JWT_SECRET);
        if (decoded?.jti) {
          await db.query('UPDATE user_sessions SET revoked_at = NOW() WHERE jti = $1', [decoded.jti]);
        }
      } catch (_) {}
    }
  } catch (_) {}
  res.clearCookie('bm_token');
  return res.json({ ok: true });
});

router.post('/password-reset/confirm', authLimiter, async (req, res) => {
  try {
    const tokenRaw = String(req.body?.resetToken || req.body?.token || '').trim();
    const newPassword = String(req.body?.newPassword || '');
    if (!tokenRaw || newPassword.length < 8) {
      return res.status(400).json({ ok: false, error: 'Valid reset token and new password (min 8 chars) are required' });
    }
    const tokenHash = crypto.createHash('sha256').update(tokenRaw).digest('hex');
    const tokRes = await db.query(
      `SELECT t.*, u.email, u.business_id, u.role_key
       FROM password_reset_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = $1 AND t.used_at IS NULL AND t.expires_at > NOW()`,
      [tokenHash]
    );
    const rec = tokRes.rows[0];
    if (!rec) {
      return res.status(400).json({ ok: false, error: 'Reset token is invalid or has expired' });
    }

    const hash = await bcrypt.hash(newPassword, 10);
    await db.withTransaction(async tx => {
      await tx.query(
        `UPDATE users SET password_hash = $2, must_reset_password = FALSE, token_version = token_version + 1,
         failed_login_attempts = 0, locked_until = NULL, updated_at = NOW() WHERE id = $1`,
        [rec.user_id, hash]
      );
      await tx.query('UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1', [rec.id]);
      await tx.query('UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [rec.user_id]);
    });

    await repo.writeAuditLog({
      businessId: rec.business_id,
      userId: rec.user_id,
      userEmail: rec.email,
      userRole: rec.role_key,
      action: 'auth.password_reset.completed',
      resourceType: 'user',
      resourceId: rec.user_id,
      ipAddress: req.ip
    });

    return res.json({ ok: true, message: 'Password updated and previous sessions revoked. You can now sign in.' });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/me', requireAuth, async (req, res) => {
  const business = req.tenantId ? await repo.getBusinessById(req.tenantId) : null;
  const modules = req.tenantId ? await repo.getBusinessModules(req.tenantId) : {};
  const sysRes = await db.query("SELECT value FROM system_settings WHERE key = 'platform'");
  const platformConfig = sysRes.rows[0]?.value || {};
  const themeSettings = getPlatformThemeSettings(platformConfig);
  const resolvedTheme = resolveBusinessTheme(business, platformConfig);
  const enabledCatalog = Object.values(THEMES).filter(t => themeSettings.enabledThemes[t.id] !== false);
  const customCategories = Array.isArray(platformConfig.customCategories) ? platformConfig.customCategories : [];
  const categories = [...DEFAULT_BUSINESS_CATEGORIES, ...customCategories];

  return res.json({
    ok: true,
    user: {
      id: req.auth.userId,
      email: req.auth.email,
      loginId: req.auth.loginId || '',
      name: req.auth.name,
      role: req.auth.role,
      businessId: req.auth.businessId,
      activeTenantId: req.tenantId,
      mfaEnabled: !!req.auth.mfaEnabled,
      mustResetPassword: !!req.auth.mustResetPassword
    },
    adminAccessSession: req.adminAccessSession ? {
      id: req.adminAccessSession.id,
      businessId: req.adminAccessSession.business_id,
      businessName: req.adminAccessSession.business_name,
      reason: req.adminAccessSession.reason,
      startedAt: req.adminAccessSession.started_at,
      expiresAt: req.adminAccessSession.expires_at
    } : null,
    business: business ? {
      id: business.id,
      name: business.name,
      businessType: business.business_type,
      status: business.status,
      subscriptionPlan: business.subscription_plan,
      subscriptionStatus: business.subscription_status,
      subscriptionExpiresAt: business.subscription_expires_at,
      phone: business.phone || '',
      email: business.email || '',
      address: business.address || '',
      description: business.description || '',
      timezone: business.timezone || business.settings?.timezone || 'Asia/Kolkata'
    } : null,
    modules,
    theme: resolvedTheme,
    availableThemes: enabledCatalog,
    categories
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
  await db.query(
    'UPDATE users SET password_hash = $2, must_reset_password = FALSE, updated_at = NOW() WHERE id = $1',
    [req.auth.userId, hash]
  );
  await repo.writeAuditLog({
    businessId: req.auth.businessId,
    userId: req.auth.userId,
    userEmail: req.auth.email,
    userRole: req.auth.role,
    action: 'auth.password.change',
    resourceType: 'user',
    resourceId: req.auth.userId,
    ipAddress: req.ip
  });
  return res.json({ ok: true });
});

router.get('/sessions', requireAuth, async (req, res) => {
  if (!req.auth.userId) return res.json({ ok: true, sessions: [] });
  const r = await db.query(
    `SELECT id, jti, ip_address, user_agent, last_seen_at, expires_at, revoked_at, created_at
     FROM user_sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 25`,
    [req.auth.userId]
  );
  return res.json({ ok: true, sessions: r.rows, currentJti: req.auth.jti || null });
});

router.post('/sessions/revoke-all', requireAuth, async (req, res) => {
  if (!req.auth.userId) return res.status(400).json({ ok: false, error: 'User session required' });
  await db.withTransaction(async tx => {
    await tx.query('UPDATE users SET token_version = token_version + 1, updated_at = NOW() WHERE id = $1', [req.auth.userId]);
    await tx.query('UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [req.auth.userId]);
  });
  return res.json({ ok: true, message: 'All active sessions revoked' });
});

router.post('/mfa/setup', requireAuth, async (req, res) => {
  if (!req.auth.userId) return res.status(400).json({ ok: false, error: 'User account required' });
  const secret = generateBase32Secret(20);
  await db.query('UPDATE users SET mfa_secret = $2, updated_at = NOW() WHERE id = $1', [req.auth.userId, secret]);
  return res.json({
    ok: true,
    secret,
    otpauthUri: buildOtpAuthUri({ secret, email: req.auth.email, issuer: 'BOT MAHARAJ' })
  });
});

router.post('/mfa/enable', requireAuth, async (req, res) => {
  if (!req.auth.userId) return res.status(400).json({ ok: false, error: 'User account required' });
  const code = String(req.body?.code || '').trim();
  const r = await db.query('SELECT mfa_secret FROM users WHERE id = $1', [req.auth.userId]);
  const secret = r.rows[0]?.mfa_secret || '';
  if (!secret || !verifyTotpCode(secret, code)) {
    return res.status(400).json({ ok: false, error: 'Invalid 6-digit authenticator verification code' });
  }
  await db.query('UPDATE users SET mfa_enabled = TRUE, updated_at = NOW() WHERE id = $1', [req.auth.userId]);
  await repo.writeAuditLog({
    businessId: req.auth.businessId,
    userId: req.auth.userId,
    userEmail: req.auth.email,
    userRole: req.auth.role,
    action: 'auth.mfa.enabled',
    resourceType: 'user',
    resourceId: req.auth.userId,
    ipAddress: req.ip
  });
  return res.json({ ok: true, mfaEnabled: true });
});

router.post('/mfa/disable', requireAuth, async (req, res) => {
  if (!req.auth.userId) return res.status(400).json({ ok: false, error: 'User account required' });
  const password = String(req.body?.password || '');
  const r = await db.query('SELECT password_hash FROM users WHERE id = $1', [req.auth.userId]);
  if (!r.rows.length || !(await bcrypt.compare(password, r.rows[0].password_hash))) {
    return res.status(401).json({ ok: false, error: 'Valid password required to disable MFA' });
  }
  await db.query("UPDATE users SET mfa_enabled = FALSE, mfa_secret = '', updated_at = NOW() WHERE id = $1", [req.auth.userId]);
  await repo.writeAuditLog({
    businessId: req.auth.businessId,
    userId: req.auth.userId,
    userEmail: req.auth.email,
    userRole: req.auth.role,
    action: 'auth.mfa.disabled',
    resourceType: 'user',
    resourceId: req.auth.userId,
    ipAddress: req.ip
  });
  return res.json({ ok: true, mfaEnabled: false });
});

module.exports = router;
