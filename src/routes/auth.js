const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const db = require('../db/client');
const repo = require('../db/repositories');
const { signToken, requireAuth, parseCookies } = require('../middleware/auth');
const { authLimiter } = require('../middleware/security');
const { makeId, parseIndianMobile, parsePhoneText, cleanPhone } = require('../utils/text');
const { generateBase32Secret, verifyTotpCode, buildOtpAuthUri } = require('../utils/totp');
const { THEMES, resolveBusinessTheme, getPlatformThemeSettings } = require('../config/themes');
const { sendTextUnified } = require('../whatsapp/connection-manager');
const { DEFAULT_BUSINESS_CATEGORIES } = require('../config/presets');
const waManager = require('../whatsapp/manager');
const { isSmtpConfigured, sendOtpEmail } = require('../utils/mailer');

const router = express.Router();

function isSecureRequest(req) {
  if (process.env.COOKIE_SECURE === '1') return true;
  if (req?.secure) return true;
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

function buildCookieOpts(req, maxAge) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureRequest(req),
    maxAge
  };
}

const MAX_FAILED_LOGIN_ATTEMPTS = Number(process.env.MAX_FAILED_LOGIN_ATTEMPTS || 5);
const LOCKOUT_MINUTES = Number(process.env.LOGIN_LOCKOUT_MINUTES || 15);
const OTP_EXPIRY_MINUTES = 10;
const OTP_COOLDOWN_SECONDS = 30;
const OTP_MAX_ATTEMPTS = 5;

let _googleJwksCache = { fetchedAt: 0, keys: [] };
let _googleVerifierOverride = null;

function setGoogleVerifierForTest(fn) {
  _googleVerifierOverride = typeof fn === 'function' ? fn : null;
}

async function resolveGoogleAuthConfig() {
  const sysRes = await db.query("SELECT value FROM system_settings WHERE key = 'platform'").catch(() => ({ rows: [] }));
  const platform = sysRes.rows[0]?.value || {};
  const clientId = String(env.GOOGLE_CLIENT_ID || platform.googleClientId || '').trim();
  const clientSecret = String(env.GOOGLE_CLIENT_SECRET || platform.googleClientSecret || '').trim();
  const redirectUri = String(env.GOOGLE_REDIRECT_URI || platform.googleRedirectUri || '').trim();
  return {
    clientId,
    clientSecret,
    redirectUri,
    googleEnabled: !!clientId,
    googleOAuthRedirectEnabled: !!(clientId && clientSecret),
    platform
  };
}

function hashOtpCode(userId, code) {
  return crypto.createHash('sha256').update(`${code}::${env.JWT_SECRET}::${userId}`).digest('hex');
}

function normalizePhoneLookup(input = '') {
  const ind = parseIndianMobile(input);
  if (ind) return ind.replace(/\D/g, '');
  const p = parsePhoneText(input);
  return p || cleanPhone(input);
}

async function fetchGoogleJwksKeys() {
  if (_googleJwksCache.keys.length && Date.now() - _googleJwksCache.fetchedAt < 60 * 60 * 1000) {
    return _googleJwksCache.keys;
  }
  const resp = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  if (!resp.ok) throw new Error('Unable to fetch Google public certificates');
  const data = await resp.json();
  const keys = Array.isArray(data?.keys) ? data.keys : [];
  _googleJwksCache = { fetchedAt: Date.now(), keys };
  return keys;
}

async function verifyGoogleIdToken(idToken, expectedClientId) {
  if (_googleVerifierOverride) {
    return _googleVerifierOverride(idToken, expectedClientId);
  }
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw new Error('Invalid Google ID token format');

  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  if (header.alg !== 'RS256' || !header.kid) throw new Error('Unsupported Google token algorithm');

  const keys = await fetchGoogleJwksKeys();
  const jwk = keys.find(k => k.kid === header.kid);
  if (!jwk) throw new Error('Google signing certificate not found');

  const pubKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const sigValid = crypto.verify(
    'RSA-SHA256',
    Buffer.from(`${parts[0]}.${parts[1]}`),
    pubKey,
    Buffer.from(parts[2], 'base64url')
  );
  if (!sigValid) throw new Error('Invalid Google token signature');

  if (!expectedClientId || payload.aud !== expectedClientId) {
    throw new Error('Google token audience mismatch');
  }
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(payload.iss)) {
    throw new Error('Invalid Google token issuer');
  }
  if (!payload.exp || Number(payload.exp) * 1000 <= Date.now()) {
    throw new Error('Google token has expired');
  }
  if (!payload.email || !payload.email_verified || !payload.sub) {
    throw new Error('Google account email is not verified');
  }

  return {
    sub: String(payload.sub),
    email: String(payload.email).trim().toLowerCase(),
    name: String(payload.name || payload.email.split('@')[0]).trim(),
    picture: String(payload.picture || '').trim()
  };
}

async function issueAuthenticatedLogin(user, req, res, via = 'password', opts = {}) {
  if (!user.active) {
    return { status: 403, body: { ok: false, error: 'Your user account has been suspended. Please contact your administrator.' } };
  }

  let business = null;
  let modules = {};
  if (user.business_id) {
    business = await repo.getBusinessById(user.business_id);
    if (!business || business.deleted_at || business.status !== 'active') {
      const msg = business?.status === 'suspended'
        ? 'This business account is currently suspended. Contact ReplySetu support.'
        : 'Business account is inactive or unavailable.';
      return { status: 403, body: { ok: false, error: msg } };
    }
    modules = await repo.getBusinessModules(user.business_id);
  }

  await db.query(
    'UPDATE users SET last_login_at = NOW(), failed_login_attempts = 0, locked_until = NULL WHERE id = $1',
    [user.id]
  );

  const { token } = await createAndTrackSession(user, req);
  const rememberMe = opts.rememberMe !== false;
  const cookieOpts = {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureRequest(req)
  };
  if (rememberMe) {
    cookieOpts.maxAge = 30 * 24 * 60 * 60 * 1000; // 30 days
  }
  res.cookie('bm_token', token, cookieOpts);

  await repo.writeAuditLog({
    businessId: user.business_id,
    userId: user.id,
    userEmail: user.email,
    userRole: user.role_key,
    action: 'auth.login',
    resourceType: 'user',
    resourceId: user.id,
    details: { via, mfa: !!user.mfa_enabled },
    ipAddress: req.ip
  });

  return {
    status: 200,
    body: {
      ok: true,
      token,
      user: {
        id: user.id,
        email: user.email,
        loginId: user.login_id || '',
        name: user.name,
        phone: user.phone || '',
        googleLinked: !!user.google_sub,
        avatarUrl: user.avatar_url || '',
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
    }
  };
}

async function findUserForOtp(identifierRaw = '') {
  const raw = String(identifierRaw || '').trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();

  // 1. Direct email or login_id match
  const byEmailOrId = await db.query(
    `SELECT * FROM users
     WHERE (LOWER(email) = $1 OR (login_id IS NOT NULL AND LOWER(login_id) = $1))
       AND deleted_at IS NULL
     LIMIT 1`,
    [lower]
  );
  if (byEmailOrId.rows[0]) return byEmailOrId.rows[0];

  // 2. Normalized mobile phone match on users.phone
  const digits = normalizePhoneLookup(raw);
  if (digits && digits.length >= 8) {
    const last10 = digits.slice(-10);
    const byPhone = await db.query(
      `SELECT * FROM users
       WHERE deleted_at IS NULL AND phone <> ''
         AND (REGEXP_REPLACE(phone, '\\D', '', 'g') = $1 OR RIGHT(REGEXP_REPLACE(phone, '\\D', '', 'g'), 10) = $2)
       ORDER BY created_at ASC LIMIT 1`,
      [digits, last10]
    );
    if (byPhone.rows[0]) return byPhone.rows[0];

    // 3. Fallback: match unique active business phone or connected WhatsApp business owner phone
    const byBizOwner = await db.query(
      `SELECT u.* FROM users u
       JOIN businesses b ON b.id = u.business_id
       LEFT JOIN whatsapp_sessions ws ON ws.business_id = b.id
       WHERE u.deleted_at IS NULL AND u.role_key = 'business_admin'
         AND (
           (b.phone <> '' AND RIGHT(REGEXP_REPLACE(b.phone, '\\D', '', 'g'), 10) = $1)
           OR (ws.phone_number <> '' AND RIGHT(REGEXP_REPLACE(ws.phone_number, '\\D', '', 'g'), 10) = $1)
         )
       ORDER BY u.created_at ASC LIMIT 2`,
      [last10]
    );
    if (byBizOwner.rows.length === 1) return byBizOwner.rows[0];
  }

  return null;
}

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

    const rememberMe = req.body?.rememberMe !== false;
    const out = await issueAuthenticatedLogin(user, req, res, identifier === user.login_id ? 'login_id' : 'email', { rememberMe });
    return res.status(out.status).json(out.body);
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// === PUBLIC AUTH PROVIDERS DISCOVERY (No Secrets!) ===
router.get('/providers', async (req, res) => {
  const g = await resolveGoogleAuthConfig();
  return res.json({
    ok: true,
    googleEnabled: g.googleEnabled,
    googleClientId: g.clientId,
    googleOAuthRedirectEnabled: g.googleOAuthRedirectEnabled,
    otpChannels: ['whatsapp', 'email'],
    allowSelfSignup: g.platform?.allowSelfSignup !== false
  });
});

// === OTP LOGIN: REQUEST 6-DIGIT CODE ===
router.post('/otp/request', authLimiter, async (req, res) => {
  try {
    const identifier = String(req.body?.identifier || req.body?.email || req.body?.phone || '').trim();
    const channel = ['whatsapp', 'email'].includes(String(req.body?.channel || '').toLowerCase())
      ? String(req.body.channel).toLowerCase()
      : 'whatsapp';

    if (!identifier) {
      return res.status(400).json({ ok: false, error: 'Email, Login ID, or Mobile number is required' });
    }

    const user = await findUserForOtp(identifier);
    if (user && !user.active) {
      return res.status(403).json({ ok: false, error: 'Your user account has been suspended. Please contact your administrator.' });
    }

    // New user Email OTP onboarding (like Swiggy/Shopify/Razorpay):
    // When a brand-new valid email requests Email OTP and self-signup is enabled,
    // verify the email with a 6-digit OTP and guide them to register their business!
    if (!user) {
      const emailLower = identifier.toLowerCase();
      const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailLower);
      const sysRes = await db.query("SELECT value FROM system_settings WHERE key = 'platform'").catch(() => ({ rows: [] }));
      const allowSelfSignup = sysRes.rows[0]?.value?.allowSelfSignup !== false;

      if (!isEmail || channel !== 'email' || !allowSelfSignup) {
        return res.status(404).json({
          ok: false,
          needsRegister: true,
          error: isEmail && !allowSelfSignup
            ? 'Public business registration is currently disabled. Contact administrator.'
            : 'No active account found for that Mobile number / Login ID. Use Email OTP or "Create Business" to register.'
        });
      }

      const code = String(crypto.randomInt(100000, 1000000));
      const codeHash = hashOtpCode(`signup:${emailLower}`, code);
      let deliveredVia = null;

      if (await isSmtpConfigured()) {
        try {
          await sendOtpEmail({
            to: emailLower,
            code,
            expiresInMinutes: OTP_EXPIRY_MINUTES,
            userName: 'New User'
          });
          deliveredVia = 'email';
        } catch (mailErr) {
          console.error('[SMTP_SIGNUP_OTP_ERROR]', mailErr.message);
        }
      }

      if (!deliveredVia && env.NODE_ENV === 'production') {
        return res.status(503).json({
          ok: false,
          error: 'Email delivery is not configured on this server. Please use "Create Business" tab to register.'
        });
      }

      const signupChallenge = jwt.sign(
        { typ: 'otp_signup_challenge', email: emailLower, codeHash },
        env.JWT_SECRET,
        { expiresIn: `${OTP_EXPIRY_MINUTES}m` }
      );
      const maskedTarget = `${emailLower.slice(0, 2)}***@${emailLower.split('@')[1] || ''}`;

      return res.json({
        ok: true,
        mode: 'signup',
        channel: 'email',
        deliveryMethod: deliveredVia || 'dev_preview',
        maskedTarget,
        signupChallenge,
        expiresInMinutes: OTP_EXPIRY_MINUTES,
        ...(deliveredVia ? {} : { devOtp: code })
      });
    }

    if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
      const minsLeft = Math.max(1, Math.ceil((new Date(user.locked_until).getTime() - Date.now()) / 60000));
      return res.status(429).json({ ok: false, error: `Account temporarily locked. Try again in ${minsLeft} minute(s).` });
    }

    if (user.business_id) {
      const biz = await repo.getBusinessById(user.business_id);
      if (!biz || biz.deleted_at || biz.status !== 'active') {
        return res.status(403).json({ ok: false, error: 'Business account is suspended or inactive' });
      }
    }

    // Enforce cooldown to prevent OTP spam
    const recentRes = await db.query(
      `SELECT created_at FROM login_otps WHERE user_id = $1 AND used_at IS NULL ORDER BY created_at DESC LIMIT 1`,
      [user.id]
    );
    if (recentRes.rows[0]) {
      const elapsedSec = (Date.now() - new Date(recentRes.rows[0].created_at).getTime()) / 1000;
      if (elapsedSec < OTP_COOLDOWN_SECONDS) {
        const waitSec = Math.ceil(OTP_COOLDOWN_SECONDS - elapsedSec);
        return res.status(429).json({ ok: false, error: `Please wait ${waitSec}s before requesting another OTP.` });
      }
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const codeHash = hashOtpCode(user.id, code);
    const otpId = makeId('otp');

    // Determine target phone for WhatsApp delivery
    let waTargetPhone = normalizePhoneLookup(user.phone || '');
    if (!waTargetPhone && !user.phone && /^[\d+\-\s()]{8,18}$/.test(identifier)) {
      waTargetPhone = normalizePhoneLookup(identifier);
    }
    if (!waTargetPhone && user.business_id) {
      const biz = await repo.getBusinessById(user.business_id);
      waTargetPhone = normalizePhoneLookup(biz?.phone || '');
    }

    const targetDisplay = channel === 'whatsapp'
      ? (waTargetPhone || user.email)
      : user.email;

    await db.withTransaction(async tx => {
      await tx.query('UPDATE login_otps SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL', [user.id]);
      await tx.query(
        `INSERT INTO login_otps (id, user_id, channel, target, code_hash, expires_at, ip_address)
         VALUES ($1, $2, $3, $4, $5, NOW() + ($6 || ' minutes')::interval, $7)`,
        [otpId, user.id, channel, targetDisplay, codeHash, String(OTP_EXPIRY_MINUTES), String(req.ip || '')]
      );
    });

    let deliveredVia = null;
    if (channel === 'whatsapp' && waTargetPhone) {
      // Try the user's own connected business socket first, then any open connected socket on the server
      const candidateBizIds = [];
      if (user.business_id) candidateBizIds.push(user.business_id);
      for (const [bId, tState] of waManager.tenants.entries()) {
        if (!candidateBizIds.includes(bId) && tState?.connection === 'open') {
          candidateBizIds.push(bId);
        }
      }
      const otpMsg = `🔐 *ReplySetu Login OTP:* *${code}*\n\nYe code ${OTP_EXPIRY_MINUTES} minutes ke liye valid hai. Kisi ke saath share na karein.`;
      for (const bId of candidateBizIds) {
        try {
          const st = waManager.getTenantState(bId);
          if (st?.connection === 'open' || waManager.testTransport) {
            await sendTextUnified(bId, `${waTargetPhone}@s.whatsapp.net`, otpMsg, { senderType: 'system', bypassThrottle: true });
            deliveredVia = 'whatsapp';
            break;
          }
        } catch (_) {}
      }
    } else if (channel === 'email' && user.email) {
      if (await isSmtpConfigured()) {
        try {
          await sendOtpEmail({
            to: user.email,
            code,
            expiresInMinutes: OTP_EXPIRY_MINUTES,
            userName: user.name
          });
          deliveredVia = 'email';
        } catch (mailErr) {
          console.error('[SMTP_OTP_ERROR]', mailErr.message);
        }
      }
    }

    if (!deliveredVia && env.NODE_ENV === 'production') {
      await db.query('UPDATE login_otps SET used_at = NOW() WHERE id = $1', [otpId]);
      return res.status(503).json({
        ok: false,
        error: channel === 'whatsapp'
          ? 'No active WhatsApp connection or linked phone available to deliver OTP. Add your mobile number in Settings or sign in with password/Google.'
          : 'Email SMTP delivery is not configured on this server. Try WhatsApp OTP or password login.'
      });
    }

    await repo.writeAuditLog({
      businessId: user.business_id,
      userId: user.id,
      userEmail: user.email,
      userRole: user.role_key,
      action: 'auth.otp.requested',
      resourceType: 'user',
      resourceId: user.id,
      details: { channel, deliveredVia: deliveredVia || 'dev_preview' },
      ipAddress: req.ip
    });

    const maskedTarget = channel === 'whatsapp' && waTargetPhone
      ? `+***${waTargetPhone.slice(-4)}`
      : `${user.email.slice(0, 2)}***@${user.email.split('@')[1] || ''}`;

    return res.json({
      ok: true,
      channel,
      deliveryMethod: deliveredVia || 'dev_preview',
      maskedTarget,
      expiresInMinutes: OTP_EXPIRY_MINUTES,
      ...(deliveredVia ? {} : { devOtp: code })
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// === OTP LOGIN: VERIFY 6-DIGIT CODE ===
router.post('/otp/verify', authLimiter, async (req, res) => {
  try {
    const identifier = String(req.body?.identifier || req.body?.email || req.body?.phone || '').trim();
    const code = String(req.body?.otp || req.body?.code || '').trim();
    const mfaCode = String(req.body?.mfaCode || '').trim();
    const signupChallenge = String(req.body?.signupChallenge || '').trim();

    if (!identifier || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ ok: false, error: 'Identifier and 6-digit OTP code are required' });
    }

    const user = await findUserForOtp(identifier);
    if (!user) {
      if (signupChallenge) {
        let decoded;
        try {
          decoded = jwt.verify(signupChallenge, env.JWT_SECRET);
        } catch (_) {
          return res.status(401).json({ ok: false, error: 'Verification OTP expired. Please request a new OTP.' });
        }
        const emailLower = identifier.toLowerCase();
        if (decoded.typ !== 'otp_signup_challenge' || decoded.email !== emailLower) {
          return res.status(401).json({ ok: false, error: 'Invalid OTP verification challenge' });
        }
        const expectedBuf = Buffer.from(String(decoded.codeHash || ''), 'hex');
        const actualBuf = Buffer.from(hashOtpCode(`signup:${emailLower}`, code), 'hex');
        const okMatch = expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);
        if (!okMatch) {
          return res.status(401).json({ ok: false, error: 'Invalid 6-digit OTP code' });
        }
        const signupTicket = jwt.sign(
          { typ: 'otp_signup', email: emailLower },
          env.JWT_SECRET,
          { expiresIn: '15m' }
        );
        return res.json({
          ok: true,
          needsBusinessSetup: true,
          signupTicket,
          profile: { email: emailLower }
        });
      }
      return res.status(401).json({ ok: false, error: 'Invalid OTP or account' });
    }

    const otpRes = await db.query(
      `SELECT * FROM login_otps
       WHERE user_id = $1 AND used_at IS NULL AND expires_at > NOW()
       ORDER BY created_at DESC LIMIT 1`,
      [user.id]
    );
    const otpRow = otpRes.rows[0];
    if (!otpRow) {
      return res.status(401).json({ ok: false, error: 'OTP expired or not found. Please request a new OTP.' });
    }

    if (Number(otpRow.attempts || 0) >= OTP_MAX_ATTEMPTS) {
      await db.query('UPDATE login_otps SET used_at = NOW() WHERE id = $1', [otpRow.id]);
      return res.status(429).json({ ok: false, error: 'Too many invalid OTP attempts. Please request a new code.' });
    }

    const expectedBuf = Buffer.from(otpRow.code_hash, 'hex');
    const actualBuf = Buffer.from(hashOtpCode(user.id, code), 'hex');
    const match = expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);

    if (!match) {
      const nextAtt = Number(otpRow.attempts || 0) + 1;
      const exhausted = nextAtt >= OTP_MAX_ATTEMPTS;
      await db.query(
        `UPDATE login_otps SET attempts = $2::int, used_at = CASE WHEN $3::boolean THEN NOW() ELSE used_at END WHERE id = $1`,
        [otpRow.id, nextAtt, exhausted]
      );
      await repo.writeAuditLog({
        businessId: user.business_id,
        userId: user.id,
        userEmail: user.email,
        userRole: user.role_key,
        action: 'auth.otp.failed',
        resourceType: 'user',
        resourceId: user.id,
        details: { attempts: nextAtt },
        ipAddress: req.ip
      });
      return res.status(nextAtt >= OTP_MAX_ATTEMPTS ? 429 : 401).json({
        ok: false,
        error: nextAtt >= OTP_MAX_ATTEMPTS ? 'Too many invalid OTP attempts. Request a new code.' : 'Invalid OTP code'
      });
    }

    if (user.mfa_enabled) {
      if (!mfaCode) {
        return res.status(401).json({ ok: false, mfaRequired: true, error: 'Authenticator MFA code is required for this account' });
      }
      if (!verifyTotpCode(user.mfa_secret, mfaCode)) {
        return res.status(401).json({ ok: false, mfaRequired: true, error: 'Invalid MFA verification code' });
      }
    }

    await db.query('UPDATE login_otps SET used_at = NOW() WHERE id = $1', [otpRow.id]);
    const out = await issueAuthenticatedLogin(user, req, res, `otp_${otpRow.channel}`);
    return res.status(out.status).json(out.body);
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// === EMAIL OTP: COMPLETE NEW BUSINESS REGISTRATION ===
router.post('/otp/complete-signup', authLimiter, async (req, res) => {
  try {
    const signupTicket = String(req.body?.signupTicket || '').trim();
    const businessName = String(req.body?.businessName || '').trim();
    const businessType = String(req.body?.businessType || 'freelancer').trim();
    const ownerName = String(req.body?.name || '').trim();
    const phoneRaw = String(req.body?.phone || '').trim();
    const optionalPassword = String(req.body?.password || '');

    if (!signupTicket || !businessName || !ownerName) {
      return res.status(400).json({ ok: false, error: 'Verified ticket, owner name, and business name are required' });
    }
    if (optionalPassword && optionalPassword.length < 8) {
      return res.status(400).json({ ok: false, error: 'Password must be at least 8 characters' });
    }

    let decoded;
    try {
      decoded = jwt.verify(signupTicket, env.JWT_SECRET);
    } catch (_) {
      return res.status(401).json({ ok: false, error: 'Email verification expired. Please request a new OTP.' });
    }
    if (decoded.typ !== 'otp_signup' || !decoded.email) {
      return res.status(401).json({ ok: false, error: 'Invalid signup ticket' });
    }

    const emailLower = String(decoded.email).trim().toLowerCase();
    const exists = await db.query('SELECT id FROM users WHERE LOWER(email) = $1', [emailLower]);
    if (exists.rows.length) {
      return res.status(409).json({ ok: false, error: 'An account with this email already exists. Please sign in.' });
    }

    const sysRes = await db.query("SELECT value FROM system_settings WHERE key = 'platform'");
    const platformConfig = sysRes.rows[0]?.value || {};
    if (platformConfig.allowSelfSignup === false) {
      return res.status(403).json({ ok: false, error: 'Public business registration is disabled' });
    }

    const normPhone = phoneRaw ? normalizePhoneLookup(phoneRaw) : '';
    const business = await repo.createBusiness({
      name: businessName,
      businessType,
      subscriptionPlan: platformConfig.defaultPlan || 'starter'
    });

    const userId = makeId('usr');
    const rawPass = optionalPassword || crypto.randomBytes(24).toString('hex');
    const hash = await bcrypt.hash(rawPass, 10);
    await db.query(
      `INSERT INTO users (id, business_id, email, name, phone, password_hash, role_key, active)
       VALUES ($1, $2, $3, $4, $5, $6, 'business_admin', TRUE)`,
      [userId, business.id, emailLower, ownerName, normPhone, hash]
    );
    await db.query('UPDATE businesses SET assigned_owner_id = $2 WHERE id = $1', [business.id, userId]);

    const userRow = (await db.query('SELECT * FROM users WHERE id = $1', [userId])).rows[0];
    const out = await issueAuthenticatedLogin(userRow, req, res, 'otp_signup');
    return res.status(out.status === 200 ? 201 : out.status).json(out.body);
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// === GOOGLE SIGN-IN / CONNECT ===
router.post('/google', authLimiter, async (req, res) => {
  try {
    const credential = String(req.body?.credential || req.body?.idToken || '').trim();
    const mfaCode = String(req.body?.mfaCode || '').trim();
    if (!credential) {
      return res.status(400).json({ ok: false, error: 'Google ID credential token is required' });
    }

    const gCfg = await resolveGoogleAuthConfig();
    if (!gCfg.googleEnabled) {
      return res.status(503).json({ ok: false, error: 'Google Sign-In is not configured yet (set GOOGLE_CLIENT_ID in .env or Super Admin System Settings)' });
    }

    const gProfile = await verifyGoogleIdToken(credential, gCfg.clientId);

    const userRes = await db.query(
      `SELECT * FROM users
       WHERE deleted_at IS NULL AND (google_sub = $1 OR LOWER(email) = $2)
       ORDER BY CASE WHEN google_sub = $1 THEN 0 ELSE 1 END LIMIT 1`,
      [gProfile.sub, gProfile.email]
    );
    const user = userRes.rows[0];

    if (!user) {
      if (gCfg.platform?.allowSelfSignup === false) {
        return res.status(403).json({ ok: false, error: 'No existing account found for this Google email and self-signup is disabled.' });
      }
      const signupTicket = jwt.sign(
        { purpose: 'google_signup', sub: gProfile.sub, email: gProfile.email, name: gProfile.name, picture: gProfile.picture },
        env.JWT_SECRET,
        { expiresIn: '15m' }
      );
      return res.json({
        ok: true,
        needsBusinessSetup: true,
        signupTicket,
        profile: { email: gProfile.email, name: gProfile.name, picture: gProfile.picture }
      });
    }

    if (!user.active) {
      return res.status(403).json({ ok: false, error: 'Your user account has been suspended. Please contact your administrator.' });
    }

    if (user.mfa_enabled) {
      if (!mfaCode) {
        return res.status(401).json({ ok: false, mfaRequired: true, error: 'Authenticator MFA code is required for this account' });
      }
      if (!verifyTotpCode(user.mfa_secret, mfaCode)) {
        return res.status(401).json({ ok: false, mfaRequired: true, error: 'Invalid MFA verification code' });
      }
    }

    // Bind google_sub & avatar if matching by verified email
    if (!user.google_sub || (gProfile.picture && user.avatar_url !== gProfile.picture)) {
      await db.query(
        `UPDATE users SET google_sub = COALESCE(NULLIF(google_sub, ''), $2), avatar_url = $3, updated_at = NOW() WHERE id = $1`,
        [user.id, gProfile.sub, gProfile.picture || user.avatar_url || '']
      );
      user.google_sub = user.google_sub || gProfile.sub;
      user.avatar_url = gProfile.picture || user.avatar_url || '';
    }

    const out = await issueAuthenticatedLogin(user, req, res, 'google');
    return res.status(out.status).json(out.body);
  } catch (err) {
    return res.status(401).json({ ok: false, error: err.message || 'Google authentication failed' });
  }
});

router.post('/google/complete-signup', authLimiter, async (req, res) => {
  try {
    const ticket = String(req.body?.signupTicket || '').trim();
    const businessName = String(req.body?.businessName || '').trim();
    const businessType = String(req.body?.businessType || 'freelancer').trim();
    const phoneRaw = String(req.body?.phone || '').trim();

    let decoded;
    try {
      const cookies = parseCookies(req.headers.cookie || '');
      const rawTicket = ticket || cookies.bm_g_signup || '';
      decoded = jwt.verify(rawTicket, env.JWT_SECRET);
    } catch (_) {
      return res.status(401).json({ ok: false, error: 'Google signup ticket invalid or expired' });
    }
    if (decoded?.purpose !== 'google_signup' || !decoded.email || !decoded.sub) {
      return res.status(400).json({ ok: false, error: 'Invalid Google signup ticket payload' });
    }
    if (!businessName) {
      return res.status(400).json({ ok: false, error: 'Business Name is required' });
    }

    const existing = await db.query(
      'SELECT id FROM users WHERE LOWER(email) = $1 OR google_sub = $2',
      [decoded.email.toLowerCase(), decoded.sub]
    );
    if (existing.rows.length) {
      return res.status(409).json({ ok: false, error: 'An account with this Google profile already exists' });
    }

    const sysRes = await db.query("SELECT value FROM system_settings WHERE key = 'platform'");
    const platform = sysRes.rows[0]?.value || {};
    if (platform.allowSelfSignup === false) {
      return res.status(403).json({ ok: false, error: 'Self-registration is disabled by Super Admin' });
    }

    const phone = normalizePhoneLookup(phoneRaw);
    const business = await repo.createBusiness({
      name: businessName,
      businessType,
      subscriptionPlan: platform.defaultPlan || 'starter',
      email: decoded.email.toLowerCase(),
      phone
    });

    const userId = makeId('usr');
    const randomPwHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
    const insertRes = await db.query(
      `INSERT INTO users (id, business_id, email, name, phone, google_sub, avatar_url, password_hash, role_key, active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'business_admin', TRUE)
       RETURNING *`,
      [userId, business.id, decoded.email.toLowerCase(), decoded.name || businessName, phone, decoded.sub, decoded.picture || '', randomPwHash]
    );
    await db.query('UPDATE businesses SET assigned_owner_id = $2 WHERE id = $1', [business.id, userId]);
    res.clearCookie('bm_g_signup');

    await repo.writeAuditLog({
      businessId: business.id,
      userId,
      userEmail: decoded.email.toLowerCase(),
      userRole: 'business_admin',
      action: 'auth.google.register',
      resourceType: 'business',
      resourceId: business.id,
      ipAddress: req.ip
    });

    const out = await issueAuthenticatedLogin(insertRes.rows[0], req, res, 'google_signup');
    return res.status(out.status === 200 ? 201 : out.status).json(out.body);
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/google/pending-signup', (req, res) => {
  try {
    const cookies = parseCookies(req.headers.cookie || '');
    const raw = cookies.bm_g_signup || '';
    if (!raw) return res.json({ ok: false });
    const decoded = jwt.verify(raw, env.JWT_SECRET);
    if (decoded?.purpose !== 'google_signup') return res.json({ ok: false });
    return res.json({
      ok: true,
      signupTicket: raw,
      profile: { email: decoded.email, name: decoded.name, picture: decoded.picture }
    });
  } catch (_) {
    return res.json({ ok: false });
  }
});

// Standard Google OAuth 2.0 Server Redirect Flow (for full hosted domains / VPS)
router.get('/google/start', authLimiter, async (req, res) => {
  try {
    const gCfg = await resolveGoogleAuthConfig();
    if (!gCfg.googleOAuthRedirectEnabled) {
      return res.redirect('/?auth_error=' + encodeURIComponent('Google OAuth Redirect requires both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET'));
    }
    const stateStr = crypto.randomBytes(24).toString('hex');
    const redirectUri = gCfg.redirectUri || `${req.protocol}://${req.get('host')}/api/auth/google/callback`;
    res.cookie('bm_g_state', stateStr, { httpOnly: true, sameSite: 'lax', secure: isSecureRequest(req), maxAge: 10 * 60 * 1000 });
    const params = new URLSearchParams({
      client_id: gCfg.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state: stateStr,
      prompt: 'select_account'
    });
    return res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  } catch (err) {
    return res.redirect('/?auth_error=' + encodeURIComponent(err.message));
  }
});

router.get('/google/callback', authLimiter, async (req, res) => {
  try {
    const code = String(req.query.code || '');
    const stateParam = String(req.query.state || '');
    const cookies = parseCookies(req.headers.cookie || '');
    res.clearCookie('bm_g_state');

    if (!code || !stateParam || !cookies.bm_g_state || stateParam.length !== cookies.bm_g_state.length ||
      !crypto.timingSafeEqual(Buffer.from(stateParam), Buffer.from(cookies.bm_g_state))) {
      return res.redirect('/?auth_error=' + encodeURIComponent('Invalid Google OAuth state'));
    }

    const gCfg = await resolveGoogleAuthConfig();
    const redirectUri = gCfg.redirectUri || `${req.protocol}://${req.get('host')}/api/auth/google/callback`;
    const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: gCfg.clientId,
        client_secret: gCfg.clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code'
      }).toString()
    });
    const tokData = await tokenResp.json();
    if (!tokenResp.ok || !tokData.id_token) {
      throw new Error(tokData.error_description || 'Google code exchange failed');
    }

    const gProfile = await verifyGoogleIdToken(tokData.id_token, gCfg.clientId);
    const userRes = await db.query(
      `SELECT * FROM users WHERE deleted_at IS NULL AND (google_sub = $1 OR LOWER(email) = $2) LIMIT 1`,
      [gProfile.sub, gProfile.email]
    );
    const user = userRes.rows[0];
    if (!user) {
      if (gCfg.platform?.allowSelfSignup === false) {
        return res.redirect('/?auth_error=' + encodeURIComponent('Self-registration is disabled'));
      }
      const signupTicket = jwt.sign(
        { purpose: 'google_signup', sub: gProfile.sub, email: gProfile.email, name: gProfile.name, picture: gProfile.picture },
        env.JWT_SECRET,
        { expiresIn: '15m' }
      );
      res.cookie('bm_g_signup', signupTicket, { httpOnly: true, sameSite: 'lax', secure: isSecureRequest(req), maxAge: 15 * 60 * 1000 });
      return res.redirect('/?google_signup=1');
    }

    if (!user.google_sub) {
      await db.query('UPDATE users SET google_sub = $2, avatar_url = $3, updated_at = NOW() WHERE id = $1', [user.id, gProfile.sub, gProfile.picture || '']);
      user.google_sub = gProfile.sub;
    }

    const out = await issueAuthenticatedLogin(user, req, res, 'google_oauth');
    if (out.status !== 200) {
      return res.redirect('/?auth_error=' + encodeURIComponent(out.body.error || 'Access denied'));
    }
    return res.redirect('/?auth=google_ok');
  } catch (err) {
    return res.redirect('/?auth_error=' + encodeURIComponent(err.message));
  }
});

// Link / Unlink Google to currently authenticated account
router.post('/google/link', requireAuth, async (req, res) => {
  try {
    if (!req.auth.userId) return res.status(400).json({ ok: false, error: 'User account required' });
    const credential = String(req.body?.credential || req.body?.idToken || '').trim();
    const gCfg = await resolveGoogleAuthConfig();
    if (!gCfg.googleEnabled) return res.status(503).json({ ok: false, error: 'Google Sign-In is not configured' });

    const gProfile = await verifyGoogleIdToken(credential, gCfg.clientId);
    const conflict = await db.query('SELECT id FROM users WHERE google_sub = $1 AND id <> $2', [gProfile.sub, req.auth.userId]);
    if (conflict.rows.length) return res.status(409).json({ ok: false, error: 'This Google account is already linked to another user' });

    await db.query('UPDATE users SET google_sub = $2, avatar_url = $3, updated_at = NOW() WHERE id = $1', [req.auth.userId, gProfile.sub, gProfile.picture || '']);
    await repo.writeAuditLog({
      businessId: req.auth.businessId,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'auth.google.linked',
      resourceType: 'user',
      resourceId: req.auth.userId,
      details: { googleEmail: gProfile.email },
      ipAddress: req.ip
    });
    return res.json({ ok: true, googleLinked: true, googleEmail: gProfile.email });
  } catch (err) {
    return res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/google/unlink', requireAuth, async (req, res) => {
  if (!req.auth.userId) return res.status(400).json({ ok: false, error: 'User account required' });
  await db.query('UPDATE users SET google_sub = NULL, updated_at = NOW() WHERE id = $1', [req.auth.userId]);
  await repo.writeAuditLog({
    businessId: req.auth.businessId,
    userId: req.auth.userId,
    userEmail: req.auth.email,
    userRole: req.auth.role,
    action: 'auth.google.unlinked',
    resourceType: 'user',
    resourceId: req.auth.userId,
    ipAddress: req.ip
  });
  return res.json({ ok: true, googleLinked: false });
});

router.put('/profile', requireAuth, async (req, res) => {
  if (!req.auth.userId) return res.status(400).json({ ok: false, error: 'User account required' });
  const name = req.body?.name !== undefined ? String(req.body.name).trim() : req.auth.name;
  const phone = req.body?.phone !== undefined ? normalizePhoneLookup(req.body.phone) : req.auth.phone;
  if (!name) return res.status(400).json({ ok: false, error: 'Name is required' });
  await db.query('UPDATE users SET name = $2, phone = $3, updated_at = NOW() WHERE id = $1', [req.auth.userId, name, phone || '']);
  return res.json({ ok: true, name, phone: phone || '' });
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

    const phone = normalizePhoneLookup(req.body?.phone || '');
    const business = await repo.createBusiness({
      name: businessName,
      businessType,
      subscriptionPlan: platform.defaultPlan || 'starter',
      email,
      phone
    });

    // Public signup is strictly scoped to business_admin (never super_admin)
    const userId = makeId('usr');
    const hash = await bcrypt.hash(password, 10);
    await db.query(
      `INSERT INTO users (id, business_id, email, login_id, name, phone, password_hash, role_key, active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'business_admin', TRUE)`,
      [userId, business.id, email, loginId, name, phone, hash]
    );
    await db.query('UPDATE businesses SET assigned_owner_id = $2 WHERE id = $1', [business.id, userId]);

    const user = { id: userId, email, login_id: loginId, name, role_key: 'business_admin', business_id: business.id, token_version: 1 };
    const { token } = await createAndTrackSession(user, req);
    const modules = await repo.getBusinessModules(business.id);

    res.cookie('bm_token', token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isSecureRequest(req),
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

// === FORGOT PASSWORD (SELF-SERVICE 6-DIGIT EMAIL RESET CODE) ===
router.post('/forgot-password/request', authLimiter, async (req, res) => {
  try {
    const identifier = String(req.body?.identifier || req.body?.email || '').trim();
    if (!identifier) {
      return res.status(400).json({ ok: false, error: 'Please enter your registered Email, Login ID, or Mobile number' });
    }

    const user = await findUserForOtp(identifier);
    // Anti-enumeration: never reveal whether an arbitrary email exists
    if (!user || !user.active || user.deleted_at) {
      return res.json({
        ok: true,
        message: 'If an active account exists for that email, a 6-digit password reset code has been sent.'
      });
    }

    const recentRes = await db.query(
      `SELECT created_at FROM login_otps
       WHERE user_id = $1 AND channel = 'password_reset' AND used_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
      [user.id]
    );
    if (recentRes.rows[0]) {
      const elapsedSec = (Date.now() - new Date(recentRes.rows[0].created_at).getTime()) / 1000;
      if (elapsedSec < OTP_COOLDOWN_SECONDS) {
        const waitSec = Math.ceil(OTP_COOLDOWN_SECONDS - elapsedSec);
        return res.status(429).json({ ok: false, error: `Please wait ${waitSec}s before requesting another reset code.` });
      }
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const codeHash = hashOtpCode(`reset:${user.id}`, code);
    const otpId = makeId('otp');

    await db.withTransaction(async tx => {
      await tx.query("UPDATE login_otps SET used_at = NOW() WHERE user_id = $1 AND channel = 'password_reset' AND used_at IS NULL", [user.id]);
      await tx.query(
        `INSERT INTO login_otps (id, user_id, channel, target, code_hash, expires_at, ip_address)
         VALUES ($1, $2, 'password_reset', $3, $4, NOW() + ($5 || ' minutes')::interval, $6)`,
        [otpId, user.id, user.email, codeHash, String(OTP_EXPIRY_MINUTES), String(req.ip || '')]
      );
    });

    let deliveredVia = null;
    if (user.email && await isSmtpConfigured()) {
      try {
        await sendOtpEmail({
          to: user.email,
          code,
          expiresInMinutes: OTP_EXPIRY_MINUTES,
          userName: user.name
        });
        deliveredVia = 'email';
      } catch (mailErr) {
        console.error('[FORGOT_PW_EMAIL_ERROR]', mailErr.message);
      }
    }

    if (!deliveredVia && env.NODE_ENV === 'production') {
      await db.query('UPDATE login_otps SET used_at = NOW() WHERE id = $1', [otpId]);
      return res.status(503).json({
        ok: false,
        error: 'Email delivery is not configured on this server. Contact Super Admin for a reset token.'
      });
    }

    await repo.writeAuditLog({
      businessId: user.business_id,
      userId: user.id,
      userEmail: user.email,
      userRole: user.role_key,
      action: 'auth.forgot_password.requested',
      resourceType: 'user',
      resourceId: user.id,
      details: { deliveredVia: deliveredVia || 'dev_preview' },
      ipAddress: req.ip
    });

    const maskedTarget = `${user.email.slice(0, 2)}***@${user.email.split('@')[1] || ''}`;
    return res.json({
      ok: true,
      deliveryMethod: deliveredVia || 'dev_preview',
      maskedTarget,
      expiresInMinutes: OTP_EXPIRY_MINUTES,
      message: `6-digit reset code sent to ${maskedTarget}.`,
      ...(deliveredVia ? {} : { devOtp: code })
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/forgot-password/confirm', authLimiter, async (req, res) => {
  try {
    const identifier = String(req.body?.identifier || req.body?.email || '').trim();
    const code = String(req.body?.otp || req.body?.code || '').trim();
    const newPassword = String(req.body?.newPassword || '');

    if (!identifier || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ ok: false, error: 'Email/Login ID and 6-digit reset code are required' });
    }
    if (newPassword.length < 8) {
      return res.status(400).json({ ok: false, error: 'New password must be at least 8 characters' });
    }

    const user = await findUserForOtp(identifier);
    if (!user || !user.active || user.deleted_at) {
      return res.status(401).json({ ok: false, error: 'Invalid or expired reset code' });
    }

    const otpRes = await db.query(
      `SELECT * FROM login_otps
       WHERE user_id = $1 AND channel = 'password_reset' AND used_at IS NULL AND expires_at > NOW()
       ORDER BY created_at DESC LIMIT 1`,
      [user.id]
    );
    const otpRow = otpRes.rows[0];
    if (!otpRow) {
      return res.status(401).json({ ok: false, error: 'Reset code expired or not found. Please request a new code.' });
    }

    if (Number(otpRow.attempts || 0) >= OTP_MAX_ATTEMPTS) {
      await db.query('UPDATE login_otps SET used_at = NOW() WHERE id = $1', [otpRow.id]);
      return res.status(429).json({ ok: false, error: 'Too many invalid attempts. Please request a new reset code.' });
    }

    const expectedBuf = Buffer.from(otpRow.code_hash, 'hex');
    const actualBuf = Buffer.from(hashOtpCode(`reset:${user.id}`, code), 'hex');
    const match = expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);

    if (!match) {
      const nextAtt = Number(otpRow.attempts || 0) + 1;
      const exhausted = nextAtt >= OTP_MAX_ATTEMPTS;
      await db.query(
        `UPDATE login_otps SET attempts = $2::int, used_at = CASE WHEN $3::boolean THEN NOW() ELSE used_at END WHERE id = $1`,
        [otpRow.id, nextAtt, exhausted]
      );
      return res.status(exhausted ? 429 : 401).json({
        ok: false,
        error: exhausted ? 'Too many invalid attempts. Request a new code.' : 'Invalid 6-digit reset code'
      });
    }

    const hash = await bcrypt.hash(newPassword, 10);
    await db.withTransaction(async tx => {
      await tx.query(
        `UPDATE users SET
           password_hash = $2,
           must_reset_password = FALSE,
           failed_login_attempts = 0,
           locked_until = NULL,
           token_version = token_version + 1,
           updated_at = NOW()
         WHERE id = $1`,
        [user.id, hash]
      );
      await tx.query('UPDATE login_otps SET used_at = NOW() WHERE id = $1', [otpRow.id]);
      await tx.query('UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [user.id]);
    });

    await repo.writeAuditLog({
      businessId: user.business_id,
      userId: user.id,
      userEmail: user.email,
      userRole: user.role_key,
      action: 'auth.forgot_password.completed',
      resourceType: 'user',
      resourceId: user.id,
      ipAddress: req.ip
    });

    return res.json({ ok: true, message: 'Password updated! Please sign in with your new password.' });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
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
      phone: req.auth.phone || '',
      googleLinked: !!req.auth.googleLinked,
      avatarUrl: req.auth.avatarUrl || '',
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
  if (!['super_admin', 'business_admin'].includes(req.auth.role)) {
    return res.status(403).json({ ok: false, error: 'Forbidden: only Business Owner or Super Admin can edit passwords' });
  }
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
    otpauthUri: buildOtpAuthUri({ secret, email: req.auth.email, issuer: 'ReplySetu' })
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

router.setGoogleVerifierForTest = setGoogleVerifierForTest;
module.exports = router;
