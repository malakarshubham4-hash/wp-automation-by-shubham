const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const env = require('../config/env');
const db = require('../db/client');
const repo = require('../db/repositories');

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

function signToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role_key,
      businessId: user.business_id || null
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

function resolveLegacyKey(supplied) {
  if (!supplied) return null;
  if (env.LEGACY_API_KEY && supplied === env.LEGACY_API_KEY) {
    return { userId: null, email: 'legacy-api-key', role: 'business_admin', businessId: 'default', isLegacyKey: true };
  }
  if (env.LEGACY_STAFF_API_KEY && supplied === env.LEGACY_STAFF_API_KEY) {
    return { userId: null, email: 'legacy-staff-key', role: 'staff', businessId: 'default', isLegacyKey: true };
  }
  if (env.LEGACY_VIEWER_API_KEY && supplied === env.LEGACY_VIEWER_API_KEY) {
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
        'SELECT id, business_id, email, name, role_key, active FROM users WHERE id = $1',
        [decoded.sub]
      );
      const user = userRes.rows[0];
      if (!user || !user.active) {
        return res.status(401).json({ ok: false, error: 'Account inactive or not found' });
      }

      if (user.business_id) {
        const biz = await repo.getBusinessById(user.business_id);
        if (!biz || biz.status !== 'active') {
          return res.status(403).json({ ok: false, error: 'Business account is inactive' });
        }
      }

      req.auth = {
        userId: user.id,
        email: user.email,
        name: user.name,
        role: user.role_key,
        businessId: user.business_id,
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
        `SELECT k.business_id, k.role_key, b.status as business_status
         FROM business_api_keys k
         JOIN businesses b ON b.id = k.business_id
         WHERE k.key_hash = $1 AND k.active = TRUE`,
        [keyHash]
      );

      if (keyRes.rows.length) {
        const k = keyRes.rows[0];
        if (k.business_status !== 'active') {
          return res.status(403).json({ ok: false, error: 'Business account is inactive' });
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
    if (req.auth.role === 'super_admin') {
      req.tenantId = requestedTenant ? String(requestedTenant) : (req.auth.businessId || 'default');
    } else {
      if (requestedTenant && String(requestedTenant) !== String(req.auth.businessId)) {
        return res.status(403).json({ ok: false, error: 'Forbidden: cross-tenant access denied' });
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
  signToken,
  requireAuth,
  requireRole,
  requireModule
};
