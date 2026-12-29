const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const env = require('../config/env');
const db = require('../db/client');
const repo = require('../db/repositories');
const { makeId } = require('../utils/text');

const ROLE_RANKS = {
  viewer: 1,
  staff: 2,
  business_admin: 3,
  admin: 3, // alias for backward compatibility
  super_admin: 4
};

function normalizeRole(role = 'viewer') {
  if (role === 'admin') return 'business_admin';
  return role;
}

function roleRank(role = 'viewer') {
  return ROLE_RANKS[normalizeRole(role)] || 0;
}

function hashApiKey(rawKey = '') {
  return crypto.createHash('sha256').update(String(rawKey)).digest('hex');
}

function signToken(user, opts = {}) {
  const jti = opts.jti || makeId('ses');
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role_key,
      businessId: user.business_id || null,
      tv: Number(user.token_version || 1),
      jti
    },
    env.JWT_SECRET,
    { expiresIn: env.JWT_EXPIRES_IN }
  );
}

function parseCookies(cookieHeader = '') {
  const out = {};
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = decodeURIComponent(part.slice(idx + 1).trim());
    if (k) out[k] = v;
  }
  return out;
}

function safeEqualStr(a, b) {
  const sa = Buffer.from(String(a || ''), 'utf8');
  const sb = Buffer.from(String(b || ''), 'utf8');
  if (!sa.length || sa.length !== sb.length) return false;
  return crypto.timingSafeEqual(sa, sb);
}

function resolveLegacyKey(supplied) {
  if (!supplied) return null;
  if (env.LEGACY_API_KEY && safeEqualStr(supplied, env.LEGACY_API_KEY)) {
    return { userId: null, email: 'legacy-api-key', role: 'business_admin', businessId: 'default', isLegacyKey: true };
  }
  if (env.LEGACY_STAFF_API_KEY && safeEqualStr(supplied, env.LEGACY_STAFF_API_KEY)) {
    return { userId: null, email: 'legacy-staff-key', role: 'staff', businessId: 'default', isLegacyKey: true };
  }
  if (env.LEGACY_VIEWER_API_KEY && safeEqualStr(supplied, env.LEGACY_VIEWER_API_KEY)) {
    return { userId: null, email: 'legacy-viewer-key', role: 'viewer', businessId: 'default', isLegacyKey: true };
  }
  return null;
}

async function requireAuth(req, res, next) {
  try {
    const authHeader = String(req.headers.authorization || '');
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const apiKeyHeader = String(req.headers['x-api-key'] || '').trim();
    const cookies = parseCookies(req.headers.cookie || '');
    const token = bearer || cookies.bm_token || '';

    // 1. Check JWT first
    if (token && token.split('.').length === 3) {
      let decoded;
      try {
        decoded = jwt.verify(token, env.JWT_SECRET);
      } catch (_) {
        return res.status(401).json({ ok: false, error: 'Invalid or expired session token' });
      }

      const userRes = await db.query(
        `SELECT id, business_id, email, login_id, name, phone, google_sub, avatar_url,
                role_key, active, token_version, mfa_enabled, must_reset_password, deleted_at
         FROM users WHERE id = $1`,
        [decoded.sub]
      );
      const user = userRes.rows[0];
      if (!user || !user.active || user.deleted_at) {
        return res.status(401).json({ ok: false, error: 'Account suspended, inactive, or not found' });
      }

      const tokenTv = Number(decoded.tv || 1);
      const userTv = Number(user.token_version || 1);
      if (tokenTv !== userTv) {
        return res.status(401).json({ ok: false, error: 'Session has been revoked. Please sign in again.' });
      }

      if (decoded.jti) {
        const sesRes = await db.query(
          `SELECT id, revoked_at, expires_at FROM user_sessions WHERE jti = $1 AND user_id = $2`,
          [decoded.jti, user.id]
        );
        if (sesRes.rows.length) {
          const ses = sesRes.rows[0];
          if (ses.revoked_at || new Date(ses.expires_at).getTime() <= Date.now()) {
            return res.status(401).json({ ok: false, error: 'Session revoked or expired. Please sign in again.' });
          }
          db.query('UPDATE user_sessions SET last_seen_at = NOW() WHERE id = $1', [ses.id]).catch(() => {});
        }
      }

      if (user.business_id) {
        const biz = await repo.getBusinessById(user.business_id);
        if (!biz || biz.deleted_at || biz.status !== 'active') {
          const msg = biz?.status === 'suspended'
            ? 'This business account has been temporarily suspended by platform administration.'
            : 'Business account is inactive or unavailable.';
          return res.status(403).json({ ok: false, error: msg });
        }
      }

      req.auth = {
        userId: user.id,
        email: user.email,
        loginId: user.login_id || '',
        name: user.name,
        phone: user.phone || '',
        googleLinked: !!user.google_sub,
        avatarUrl: user.avatar_url || '',
        role: user.role_key,
        businessId: user.business_id,
        jti: decoded.jti || null,
        mfaEnabled: !!user.mfa_enabled,
        mustResetPassword: !!user.must_reset_password,
        isLegacyKey: false
      };
    } else {
      // 2. Check scoped business_api_keys or legacy env API_KEY (strictly bound to 'default' tenant)
      const suppliedKey = apiKeyHeader || bearer;
      if (!suppliedKey) {
        return res.status(401).json({ ok: false, error: 'Authentication required' });
      }

      const keyHash = hashApiKey(suppliedKey);
      const keyRes = await db.query(
        `SELECT k.business_id, k.role_key, b.status as business_status, b.deleted_at as business_deleted_at
         FROM business_api_keys k
         JOIN businesses b ON b.id = k.business_id
         WHERE k.key_hash = $1 AND k.active = TRUE`,
        [keyHash]
      );

      if (keyRes.rows.length) {
        const k = keyRes.rows[0];
        if (k.business_deleted_at || k.business_status !== 'active') {
          return res.status(403).json({ ok: false, error: 'Business account is inactive or suspended' });
        }
        req.auth = {
          userId: null,
          email: 'scoped-api-key',
          name: 'API Key',
          role: k.role_key,
          businessId: k.business_id,
          isLegacyKey: true
        };
      } else {
        const legacy = resolveLegacyKey(suppliedKey);
        if (!legacy) {
          return res.status(401).json({ ok: false, error: 'Invalid credentials' });
        }
        req.auth = legacy;
      }
    }

    // STRICT TENANT ISOLATION:
    // Never trust tenant IDs supplied by the frontend without validating authenticated user's access.
    const requestedTenant = req.headers['x-business-id'] || req.query.businessId || null;
    const requestedAccessId = req.headers['x-admin-access-id'] || null;

    if (req.auth.role === 'super_admin') {
      if (requestedAccessId) {
        const accRes = await db.query(
          `SELECT a.*, b.name AS business_name, b.business_type, b.status AS business_status
           FROM admin_access_sessions a
           JOIN businesses b ON b.id = a.business_id
           WHERE a.id = $1 AND a.super_admin_id = $2 AND a.ended_at IS NULL AND a.expires_at > NOW()`,
          [String(requestedAccessId), req.auth.userId]
        );
        if (!accRes.rows.length) {
          return res.status(403).json({ ok: false, error: 'Administrative access session is invalid or expired' });
        }
        req.adminAccessSession = accRes.rows[0];
        req.tenantId = accRes.rows[0].business_id;
      } else {
        req.tenantId = requestedTenant ? String(requestedTenant) : (req.auth.businessId || 'default');
      }
    } else {
      if (requestedTenant && String(requestedTenant) !== String(req.auth.businessId)) {
        return res.status(403).json({ ok: false, error: 'Forbidden: cross-tenant access denied' });
      }
      if (requestedAccessId) {
        return res.status(403).json({ ok: false, error: 'Forbidden: Super Admin privilege required' });
      }
      req.tenantId = req.auth.businessId;
    }

    if (!req.tenantId && req.auth.role !== 'super_admin') {
      return res.status(403).json({ ok: false, error: 'No business assigned to user' });
    }

    req.userRole = req.auth.role; // backward compat helper
    return next();
  } catch (err) {
    console.error('[AUTH_ERROR]', err.message);
    return res.status(500).json({ ok: false, error: 'Authentication check failed' });
  }
}

function requireRole(minRole = 'viewer') {
  return (req, res, next) => {
    const role = req.auth?.role || 'viewer';
    if (roleRank(role) >= roleRank(minRole)) return next();
    return res.status(403).json({ ok: false, error: `Forbidden: ${minRole} role required` });
  };
}

function requireModule(moduleKey) {
  return async (req, res, next) => {
    try {
      if (req.auth?.role === 'super_admin') return next();
      const enabled = await repo.isModuleEnabled(req.tenantId, moduleKey);
      if (!enabled) {
        return res.status(403).json({ ok: false, error: `Module "${moduleKey}" is disabled for this business` });
      }
      return next();
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  };
}

module.exports = {
  roleRank,
  normalizeRole,
  hashApiKey,
  parseCookies,
  signToken,
  requireAuth,
  requireRole,
  requireModule
};
