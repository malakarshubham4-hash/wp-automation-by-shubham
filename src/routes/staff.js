const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db/client');
const repo = require('../db/repositories');
const { requireAuth, requireRole, requireModule } = require('../middleware/auth');
const { getBusinessEntitlements } = require('../services/entitlements');
const { makeId } = require('../utils/text');

const router = express.Router();

router.use(requireAuth, requireModule('staff'));

router.get('/', async (req, res) => {
  const r = await db.query(
    `SELECT id, email, login_id, name, role_key, active, last_login_at, created_at
     FROM users WHERE business_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC`,
    [req.tenantId]
  );
  return res.json({ ok: true, staff: r.rows });
});

router.post('/', requireRole('business_admin'), async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const loginId = req.body?.loginId ? String(req.body.loginId).trim().toLowerCase() : null;
    const name = String(req.body?.name || '').trim();
    const password = String(req.body?.password || '');
    const roleKey = ['staff', 'viewer', 'business_admin'].includes(req.body?.role) ? req.body.role : 'staff';

    if (!email || !name || password.length < 8) {
      return res.status(400).json({ ok: false, error: 'Name, valid email, and password (min 8 chars) are required' });
    }

    // Enforce plan-based staff seat limit for non-Super Admin owners
    if (req.auth.role !== 'super_admin' && roleKey !== 'business_admin') {
      const ent = await getBusinessEntitlements(req.tenantId);
      const cntRes = await db.query(
        "SELECT COUNT(*)::int AS cnt FROM users WHERE business_id = $1 AND role_key IN ('staff','viewer') AND deleted_at IS NULL",
        [req.tenantId]
      );
      if ((cntRes.rows[0]?.cnt || 0) >= Number(ent?.maxStaffAccounts || 1)) {
        return res.status(403).json({
          ok: false,
          code: 'STAFF_LIMIT_REACHED',
          error: `Your ${ent?.planName || 'current'} plan allows up to ${ent?.maxStaffAccounts || 1} staff account(s). Please upgrade in Billing to add more team members.`
        });
      }
    }

    const exists = await db.query(
      'SELECT id FROM users WHERE LOWER(email) = $1 OR ($2::text IS NOT NULL AND LOWER(login_id) = $2)',
      [email, loginId]
    );
    if (exists.rows.length) {
      return res.status(409).json({ ok: false, error: 'A user with this email or Login ID already exists' });
    }

    const id = makeId('usr');
    const hash = await bcrypt.hash(password, 10);
    await db.query(
      `INSERT INTO users (id, business_id, email, login_id, name, password_hash, role_key, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE)`,
      [id, req.tenantId, email, loginId, name, hash, roleKey]
    );

    await repo.writeAuditLog({
      businessId: req.tenantId,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'staff.create',
      resourceType: 'user',
      resourceId: id,
      details: { email, role: roleKey },
      ipAddress: req.ip
    });

    return res.status(201).json({ ok: true, user: { id, email, loginId: loginId || '', name, role_key: roleKey, active: true } });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.put('/:id', requireRole('business_admin'), async (req, res) => {
  const target = await db.query(
    "SELECT id, email, role_key, active FROM users WHERE id = $1 AND business_id = $2 AND role_key <> 'super_admin' AND deleted_at IS NULL",
    [req.params.id, req.tenantId]
  );
  if (!target.rows.length) return res.status(404).json({ ok: false, error: 'Staff member not found' });

  const nextRole = req.body?.role && ['staff', 'viewer', 'business_admin'].includes(req.body.role) ? req.body.role : null;
  const nextActive = req.body?.active !== undefined ? !!req.body.active : target.rows[0].active;
  const newPassword = req.body?.password !== undefined && req.body?.password !== '' ? String(req.body.password) : null;
  if (newPassword !== null && newPassword.length < 8) {
    return res.status(400).json({ ok: false, error: 'New password must be at least 8 characters' });
  }
  const passHash = newPassword ? await bcrypt.hash(newPassword, 10) : null;
  const bumpTv = !nextActive || !!passHash || (nextRole && nextRole !== target.rows[0].role_key) ? 1 : 0;

  const upd = await db.query(
    `UPDATE users SET
      name = COALESCE($3, name),
      role_key = COALESCE($4, role_key),
      active = COALESCE($5, active),
      password_hash = COALESCE($7, password_hash),
      must_reset_password = CASE WHEN $7 IS NOT NULL THEN FALSE ELSE must_reset_password END,
      failed_login_attempts = CASE WHEN $7 IS NOT NULL THEN 0 ELSE failed_login_attempts END,
      locked_until = CASE WHEN $7 IS NOT NULL THEN NULL ELSE locked_until END,
      token_version = token_version + $6,
      updated_at = NOW()
     WHERE id = $1 AND business_id = $2
     RETURNING id, email, login_id, name, role_key, active`,
    [req.params.id, req.tenantId, req.body?.name ?? null, nextRole, req.body?.active !== undefined ? !!req.body.active : null, bumpTv, passHash]
  );
  if (!nextActive || passHash) {
    await db.query('UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [req.params.id]);
  }
  await repo.writeAuditLog({
    businessId: req.tenantId,
    userId: req.auth.userId,
    userEmail: req.auth.email,
    userRole: req.auth.role,
    action: passHash ? 'staff.password_reset' : 'staff.update',
    resourceType: 'user',
    resourceId: req.params.id,
    details: { role: nextRole, active: nextActive, passwordUpdated: !!passHash },
    ipAddress: req.ip
  });
  return res.json({ ok: true, user: upd.rows[0] });
});

router.post('/:id/reset-password', requireRole('business_admin'), async (req, res) => {
  try {
    const targetRes = await db.query(
      "SELECT id, email, name, role_key FROM users WHERE id = $1 AND business_id = $2 AND role_key <> 'super_admin' AND deleted_at IS NULL",
      [req.params.id, req.tenantId]
    );
    const target = targetRes.rows[0];
    if (!target) {
      return res.status(404).json({ ok: false, error: 'Staff member not found in this business' });
    }

    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 8) {
      return res.status(400).json({ ok: false, error: 'New password must be at least 8 characters' });
    }
    const revokeSessions = req.body?.revokeSessions !== false;
    const hash = await bcrypt.hash(newPassword, 10);

    await db.withTransaction(async tx => {
      await tx.query(
        `UPDATE users SET
           password_hash = $2,
           must_reset_password = $3,
           failed_login_attempts = 0,
           locked_until = NULL,
           token_version = token_version + $4,
           updated_at = NOW()
         WHERE id = $1 AND business_id = $5`,
        [target.id, hash, req.body?.requireChangeOnLogin === true, revokeSessions ? 1 : 0, req.tenantId]
      );
      if (revokeSessions) {
        await tx.query('UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [target.id]);
      }
    });

    await repo.writeAuditLog({
      businessId: req.tenantId,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'staff.password_reset',
      resourceType: 'user',
      resourceId: target.id,
      details: { targetEmail: target.email, revokeSessions },
      ipAddress: req.ip
    });

    return res.json({ ok: true, message: 'Password updated cleanly', revokeSessions });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

module.exports = router;
