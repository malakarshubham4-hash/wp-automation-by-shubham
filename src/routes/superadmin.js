const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db/client');
const repo = require('../db/repositories');
const waManager = require('../whatsapp/manager');
const { requireAuth, requireRole } = require('../middleware/auth');
const { ALL_MODULES, DEFAULT_BUSINESS_CATEGORIES, BUSINESS_PRESETS } = require('../config/presets');
const {
  THEMES,
  getPlatformThemeSettings,
  defaultThemeIdForCategory,
  resolveBusinessTheme,
  isValidHexColor,
  isValidLogoUrl
} = require('../config/themes');
const { makeId } = require('../utils/text');

const router = express.Router();

router.use(requireAuth, requireRole('super_admin'));

function isValidEmail(email = '') {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

async function getPlatformConfig() {
  const r = await db.query("SELECT value FROM system_settings WHERE key = 'platform'");
  return r.rows[0]?.value || {};
}

async function notifyOwnerChange({ businessId, userId, email, subject, message }) {
  try {
    await db.query(
      `INSERT INTO owner_notifications (id, business_id, user_id, channel, recipient, subject, message, status)
       VALUES ($1,$2,$3,'system',$4,$5,$6,'recorded')`,
      [makeId('ntf'), businessId || null, userId || null, email || '', subject, message]
    );
  } catch (_) {}
}

// ==================================================
// 1. PLATFORM OVERVIEW (100% REAL DATABASE METRICS)
// ==================================================
router.get('/overview', async (req, res) => {
  try {
    const [
      bizRes,
      ownersRes,
      staffRes,
      msgRes,
      aptRes,
      ordRes,
      bkgRes,
      usrRes,
      failedJobsRes
    ] = await Promise.all([
      db.query('SELECT id, status, subscription_plan, subscription_status FROM businesses WHERE deleted_at IS NULL'),
      db.query("SELECT COUNT(*)::int AS cnt FROM users WHERE role_key = 'business_admin' AND deleted_at IS NULL"),
      db.query("SELECT COUNT(*)::int AS cnt FROM users WHERE role_key IN ('staff','viewer') AND deleted_at IS NULL"),
      db.query('SELECT COUNT(*)::int AS cnt FROM messages'),
      db.query("SELECT COUNT(*)::int AS cnt FROM appointments WHERE status = 'pending'"),
      db.query("SELECT COUNT(*)::int AS cnt FROM orders WHERE status = 'pending'"),
      db.query("SELECT COUNT(*)::int AS cnt FROM bookings WHERE status = 'pending'"),
      db.query('SELECT COUNT(*)::int AS cnt FROM users WHERE deleted_at IS NULL'),
      db.query("SELECT COUNT(*)::int AS cnt FROM job_queue WHERE status = 'failed'")
    ]);

    let connectedWa = 0;
    let disconnectedWa = 0;
    let waErrorIssues = 0;
    for (const b of bizRes.rows) {
      const st = waManager.getPublicStatus(b.id);
      if (st.connection === 'open') connectedWa++;
      else disconnectedWa++;
      if (b.status === 'active' && st.lastError) waErrorIssues++;
    }

    const byPlan = {};
    const bySubStatus = {};
    for (const b of bizRes.rows) {
      const p = b.subscription_plan || 'starter';
      const s = b.subscription_status || 'active';
      byPlan[p] = (byPlan[p] || 0) + 1;
      bySubStatus[s] = (bySubStatus[s] || 0) + 1;
    }

    const activeBusinesses = bizRes.rows.filter(b => b.status === 'active').length;
    const suspendedBusinesses = bizRes.rows.filter(b => ['suspended', 'inactive'].includes(b.status)).length;
    const failedJobs = failedJobsRes.rows[0]?.cnt || 0;

    return res.json({
      ok: true,
      overview: {
        totalBusinesses: bizRes.rows.length,
        activeBusinesses,
        suspendedBusinesses,
        totalBusinessOwners: ownersRes.rows[0]?.cnt || 0,
        totalStaff: staffRes.rows[0]?.cnt || 0,
        connectedWhatsapp: connectedWa,
        disconnectedWhatsapp: disconnectedWa,
        totalMessages: msgRes.rows[0]?.cnt || 0,
        pendingAppointments: aptRes.rows[0]?.cnt || 0,
        pendingOrders: ordRes.rows[0]?.cnt || 0,
        pendingBookings: bkgRes.rows[0]?.cnt || 0,
        totalUsers: usrRes.rows[0]?.cnt || 0,
        pendingSystemIssues: failedJobs + waErrorIssues,
        failedJobs,
        waErrorIssues,
        subscriptionStats: {
          byPlan,
          byStatus: bySubStatus
        },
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

// ==================================================
// 2. BUSINESSES MANAGEMENT (LIST, FILTER, PROFILE, CREATE, EDIT, SUSPEND, ACTIVATE, DELETE)
// ==================================================
router.get('/businesses', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    const category = String(req.query.category || '').trim().toLowerCase();
    const statusFilter = String(req.query.status || '').trim().toLowerCase();
    const planFilter = String(req.query.plan || '').trim().toLowerCase();
    const sortBy = String(req.query.sortBy || 'created_at');
    const sortDir = String(req.query.sortDir || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
    const page = Math.max(1, parseInt(req.query.page || '1', 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit || '100', 10) || 100));

    const sortColumnMap = {
      created_at: 'created_at',
      name: 'name',
      business_type: 'business_type',
      status: 'status',
      subscription_plan: 'subscription_plan'
    };
    const orderCol = sortColumnMap[sortBy] || 'created_at';

    const bizRes = await db.query(`SELECT * FROM businesses ORDER BY ${orderCol} ${sortDir}`);
    const platformConfig = await getPlatformConfig();
    const categories = [
      ...DEFAULT_BUSINESS_CATEGORIES,
      ...(Array.isArray(platformConfig.customCategories) ? platformConfig.customCategories : [])
    ];

    const enriched = [];
    for (const b of bizRes.rows) {
      if (statusFilter === 'deleted') {
        if (b.status !== 'deleted' && !b.deleted_at) continue;
      } else if (statusFilter && statusFilter !== 'all') {
        if (b.status !== statusFilter || b.deleted_at) continue;
      } else if (statusFilter !== 'all') {
        if (b.deleted_at || b.status === 'deleted') continue;
      }

      if (category && category !== 'all' && String(b.business_type).toLowerCase() !== category) continue;
      if (planFilter && planFilter !== 'all' && String(b.subscription_plan).toLowerCase() !== planFilter) continue;

      const [mods, usersRes, msgCount, aptCount, ordCount] = await Promise.all([
        repo.getBusinessModules(b.id),
        db.query(
          `SELECT id, email, login_id, name, role_key, active, mfa_enabled, last_login_at, created_at
           FROM users WHERE business_id = $1 AND deleted_at IS NULL ORDER BY created_at ASC`,
          [b.id]
        ),
        db.query('SELECT COUNT(*)::int AS cnt FROM messages WHERE business_id = $1', [b.id]),
        db.query('SELECT COUNT(*)::int AS cnt FROM appointments WHERE business_id = $1', [b.id]),
        db.query('SELECT COUNT(*)::int AS cnt FROM orders WHERE business_id = $1', [b.id])
      ]);

      const owner = usersRes.rows.find(u => u.id === b.assigned_owner_id)
        || usersRes.rows.find(u => u.role_key === 'business_admin')
        || null;

      if (q) {
        const hay = [
          b.id,
          b.name,
          b.slug,
          b.business_type,
          b.email,
          owner?.name || '',
          owner?.email || '',
          owner?.login_id || ''
        ].join(' ').toLowerCase();
        if (!hay.includes(q)) continue;
      }

      enriched.push({
        ...b,
        owner,
        modules: mods,
        users: usersRes.rows,
        whatsapp: waManager.getPublicStatus(b.id),
        counts: {
          messages: msgCount.rows[0]?.cnt || 0,
          appointments: aptCount.rows[0]?.cnt || 0,
          orders: ordCount.rows[0]?.cnt || 0,
          staff: usersRes.rows.filter(u => u.role_key !== 'business_admin').length
        }
      });
    }

    const total = enriched.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const paginated = req.query.page
      ? enriched.slice((safePage - 1) * limit, safePage * limit)
      : enriched;

    return res.json({
      ok: true,
      businesses: paginated,
      pagination: { page: safePage, limit, total, totalPages },
      availableModules: ALL_MODULES,
      categories
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/businesses/:id', async (req, res) => {
  try {
    const biz = await repo.getBusinessById(req.params.id);
    if (!biz) return res.status(404).json({ ok: false, error: 'Business not found' });

    const platformConfig = await getPlatformConfig();
    const [mods, usersRes, auditRes, notifRes, countsRes] = await Promise.all([
      repo.getBusinessModules(biz.id),
      db.query(
        `SELECT u.id, u.email, u.login_id, u.name, u.role_key, u.active, u.mfa_enabled,
                u.must_reset_password, u.last_login_at, u.created_at,
                (SELECT COUNT(*)::int FROM user_sessions s
                 WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > NOW()) AS active_sessions
         FROM users u WHERE u.business_id = $1 AND u.deleted_at IS NULL ORDER BY u.created_at ASC`,
        [biz.id]
      ),
      db.query('SELECT * FROM audit_logs WHERE business_id = $1 ORDER BY created_at DESC LIMIT 100', [biz.id]),
      db.query('SELECT * FROM owner_notifications WHERE business_id = $1 ORDER BY created_at DESC LIMIT 50', [biz.id]),
      Promise.all([
        db.query('SELECT COUNT(*)::int AS cnt FROM contacts WHERE business_id = $1', [biz.id]),
        db.query('SELECT COUNT(*)::int AS cnt FROM messages WHERE business_id = $1', [biz.id]),
        db.query('SELECT COUNT(*)::int AS cnt FROM orders WHERE business_id = $1', [biz.id]),
        db.query('SELECT COUNT(*)::int AS cnt FROM appointments WHERE business_id = $1', [biz.id]),
        db.query('SELECT COUNT(*)::int AS cnt FROM bookings WHERE business_id = $1', [biz.id])
      ])
    ]);

    const owner = usersRes.rows.find(u => u.id === biz.assigned_owner_id)
      || usersRes.rows.find(u => u.role_key === 'business_admin')
      || null;

    return res.json({
      ok: true,
      profile: {
        business: biz,
        owner,
        users: usersRes.rows,
        whatsapp: waManager.getPublicStatus(biz.id),
        modules: mods,
        availableModules: ALL_MODULES,
        subscription: {
          plan: biz.subscription_plan,
          status: biz.subscription_status,
          expiresAt: biz.subscription_expires_at
        },
        theme: resolveBusinessTheme(biz, platformConfig),
        availableThemes: Object.values(THEMES),
        counts: {
          contacts: countsRes[0].rows[0]?.cnt || 0,
          messages: countsRes[1].rows[0]?.cnt || 0,
          orders: countsRes[2].rows[0]?.cnt || 0,
          appointments: countsRes[3].rows[0]?.cnt || 0,
          bookings: countsRes[4].rows[0]?.cnt || 0
        },
        activityLogs: auditRes.rows,
        notifications: notifRes.rows
      }
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/businesses', async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const businessType = String(req.body?.businessType || 'freelancer').trim();
    const subscriptionPlan = String(req.body?.subscriptionPlan || 'pro').trim();
    const phone = String(req.body?.phone || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const address = String(req.body?.address || '').trim();
    const description = String(req.body?.description || '').trim();
    const timezone = String(req.body?.timezone || 'Asia/Kolkata').trim();
    if (!name) return res.status(400).json({ ok: false, error: 'Business name is required' });

    const adminEmail = req.body?.adminEmail ? String(req.body.adminEmail).trim().toLowerCase() : '';
    const adminLoginId = req.body?.adminLoginId ? String(req.body.adminLoginId).trim().toLowerCase() : null;
    const adminPassword = String(req.body?.adminPassword || '');
    if (adminEmail || adminPassword) {
      if (!isValidEmail(adminEmail) || adminPassword.length < 8) {
        return res.status(400).json({ ok: false, error: 'Valid admin email and password (min 8 chars) are required' });
      }
      const existing = await db.query(
        'SELECT id FROM users WHERE LOWER(email) = $1 OR ($2::text IS NOT NULL AND LOWER(login_id) = $2)',
        [adminEmail, adminLoginId]
      );
      if (existing.rows.length) {
        return res.status(409).json({ ok: false, error: 'Admin email or Login ID already exists' });
      }
    }

    const business = await repo.createBusiness({
      name,
      businessType,
      subscriptionPlan,
      phone,
      email: email || adminEmail,
      address,
      description,
      timezone
    });

    let adminUser = null;
    if (adminEmail && adminPassword) {
      const hash = await bcrypt.hash(adminPassword, 10);
      const userId = makeId('usr');
      const adminName = String(req.body.adminName || `${name} Owner`).trim();
      await db.query(
        `INSERT INTO users (id, business_id, email, login_id, name, password_hash, role_key, active)
         VALUES ($1,$2,$3,$4,$5,$6,'business_admin',TRUE)`,
        [userId, business.id, adminEmail, adminLoginId, adminName, hash]
      );
      await db.query('UPDATE businesses SET assigned_owner_id = $2 WHERE id = $1', [business.id, userId]);
      adminUser = { id: userId, email: adminEmail, loginId: adminLoginId || '', name: adminName, role: 'business_admin' };
    }

    await repo.writeAuditLog({
      businessId: business.id,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'superadmin.business.create',
      resourceType: 'business',
      resourceId: business.id,
      details: { name, businessType, subscriptionPlan, adminEmail: adminEmail || null },
      ipAddress: req.ip
    });

    const refreshed = await repo.getBusinessById(business.id);
    return res.status(201).json({ ok: true, business: refreshed, adminUser });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.put('/businesses/:id', async (req, res) => {
  try {
    const biz = await repo.getBusinessById(req.params.id);
    if (!biz) return res.status(404).json({ ok: false, error: 'Business not found' });

    const name = req.body?.name !== undefined ? String(req.body.name).trim() : biz.name;
    if (!name) return res.status(400).json({ ok: false, error: 'Business name cannot be empty' });

    const businessType = req.body?.businessType !== undefined ? String(req.body.businessType).trim() : biz.business_type;
    const status = req.body?.status !== undefined ? String(req.body.status).trim() : biz.status;
    if (!['active', 'suspended', 'inactive', 'deleted'].includes(status)) {
      return res.status(400).json({ ok: false, error: 'Invalid status value' });
    }

    const subscriptionPlan = req.body?.subscriptionPlan !== undefined ? String(req.body.subscriptionPlan) : biz.subscription_plan;
    const subscriptionStatus = req.body?.subscriptionStatus !== undefined ? String(req.body.subscriptionStatus) : biz.subscription_status;
    const subscriptionExpiresAt = req.body?.subscriptionExpiresAt !== undefined
      ? (req.body.subscriptionExpiresAt || null)
      : biz.subscription_expires_at;
    const phone = req.body?.phone !== undefined ? String(req.body.phone).trim() : (biz.phone || '');
    const email = req.body?.email !== undefined ? String(req.body.email).trim().toLowerCase() : (biz.email || '');
    const address = req.body?.address !== undefined ? String(req.body.address).trim() : (biz.address || '');
    const description = req.body?.description !== undefined ? String(req.body.description).trim() : (biz.description || '');
    const timezone = req.body?.timezone !== undefined ? String(req.body.timezone).trim() : (biz.timezone || 'Asia/Kolkata');

    let logoUrl = biz.logo_url || '';
    if (req.body?.logoUrl !== undefined) {
      const candLogo = String(req.body.logoUrl || '').trim();
      if (!isValidLogoUrl(candLogo)) {
        return res.status(400).json({ ok: false, error: 'Invalid logo URL or unsupported image format' });
      }
      logoUrl = candLogo;
    }

    let assignedOwnerId = biz.assigned_owner_id || null;
    if (req.body?.assignedOwnerId !== undefined) {
      const targetOwnerId = req.body.assignedOwnerId ? String(req.body.assignedOwnerId).trim() : null;
      if (targetOwnerId) {
        const ownRes = await db.query(
          'SELECT id FROM users WHERE id = $1 AND business_id = $2 AND deleted_at IS NULL',
          [targetOwnerId, biz.id]
        );
        if (!ownRes.rows.length) {
          return res.status(400).json({ ok: false, error: 'Assigned owner must belong to this business' });
        }
        await db.query("UPDATE users SET role_key = 'business_admin', updated_at = NOW() WHERE id = $1 AND business_id = $2", [targetOwnerId, biz.id]);
      }
      assignedOwnerId = targetOwnerId;
    }

    const currentSettings = biz.settings || {};
    const platformConfig = await getPlatformConfig();
    const nextThemeId = req.body?.themeId && THEMES[req.body.themeId]
      ? req.body.themeId
      : (req.body?.businessType !== undefined && req.body.businessType !== biz.business_type
          ? defaultThemeIdForCategory(businessType, platformConfig)
          : currentSettings.theme?.themeId || defaultThemeIdForCategory(businessType, platformConfig));

    const nextSettings = {
      ...currentSettings,
      businessName: name,
      businessType,
      businessAddress: address,
      timezone,
      ...(req.body?.botName !== undefined ? { botName: String(req.body.botName || '').trim() } : {}),
      ...(req.body?.googleMapsLink !== undefined ? { googleMapsLink: String(req.body.googleMapsLink || '').trim() } : {}),
      ...(req.body?.introText !== undefined ? { introText: String(req.body.introText || '').trim() } : {}),
      ...(req.body?.botIntroEnabled !== undefined ? { botIntroEnabled: !!req.body.botIntroEnabled } : {}),
      ...(req.body?.slotsEnabled !== undefined ? { slotsEnabled: !!req.body.slotsEnabled } : {}),
      ...(req.body?.aiEnabled !== undefined ? { aiEnabled: !!req.body.aiEnabled } : {}),
      theme: {
        ...(currentSettings.theme || {}),
        themeId: nextThemeId,
        mode: ['light', 'dark', 'system'].includes(req.body?.themeMode)
          ? req.body.themeMode
          : (currentSettings.theme?.mode || 'light'),
        displayName: currentSettings.theme?.displayName || name,
        logoUrl: req.body?.logoUrl !== undefined ? logoUrl : (currentSettings.theme?.logoUrl || logoUrl)
      }
    };

    const upd = await db.query(
      `UPDATE businesses SET
         name = $2,
         business_type = $3,
         status = $4,
         subscription_plan = $5,
         subscription_status = $6,
         subscription_expires_at = $7,
         phone = $8,
         email = $9,
         address = $10,
         description = $11,
         timezone = $12,
         logo_url = $13,
         assigned_owner_id = $14,
         deleted_at = CASE WHEN $4 = 'deleted' THEN COALESCE(deleted_at, NOW()) ELSE NULL END,
         settings = $15::jsonb,
         updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [
        req.params.id,
        name,
        businessType,
        status,
        subscriptionPlan,
        subscriptionStatus,
        subscriptionExpiresAt,
        phone,
        email,
        address,
        description,
        timezone,
        logoUrl,
        assignedOwnerId,
        JSON.stringify(nextSettings)
      ]
    );

    if (status !== 'active') {
      await waManager.teardownSocket(req.params.id, false);
    } else if (biz.status !== 'active' && status === 'active') {
      const authDir = waManager.getAuthDir(req.params.id);
      if (fs.existsSync(path.join(authDir, 'creds.json'))) {
        waManager.startBusiness(req.params.id).catch(() => {});
      }
    }

    await repo.writeAuditLog({
      businessId: req.params.id,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'superadmin.business.update',
      resourceType: 'business',
      resourceId: req.params.id,
      details: { name, businessType, status, subscriptionPlan, subscriptionStatus },
      ipAddress: req.ip
    });

    return res.json({ ok: true, business: upd.rows[0] });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/businesses/:id/suspend', async (req, res) => {
  try {
    const biz = await repo.getBusinessById(req.params.id);
    if (!biz) return res.status(404).json({ ok: false, error: 'Business not found' });
    const reason = String(req.body?.reason || 'Suspended by Super Admin').trim();

    const upd = await db.query(
      `UPDATE businesses SET status = 'suspended', updated_at = NOW() WHERE id = $1 RETURNING *`,
      [biz.id]
    );
    await waManager.teardownSocket(biz.id, false);

    if (req.body?.revokeSessions !== false) {
      await db.query('UPDATE users SET token_version = token_version + 1, updated_at = NOW() WHERE business_id = $1', [biz.id]);
      await db.query(
        `UPDATE user_sessions SET revoked_at = NOW()
         WHERE user_id IN (SELECT id FROM users WHERE business_id = $1) AND revoked_at IS NULL`,
        [biz.id]
      );
    }

    await repo.writeAuditLog({
      businessId: biz.id,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'superadmin.business.suspended',
      resourceType: 'business',
      resourceId: biz.id,
      details: { reason },
      ipAddress: req.ip
    });

    return res.json({ ok: true, business: upd.rows[0] });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/businesses/:id/activate', async (req, res) => {
  try {
    const biz = await repo.getBusinessById(req.params.id);
    if (!biz) return res.status(404).json({ ok: false, error: 'Business not found' });

    const upd = await db.query(
      `UPDATE businesses SET status = 'active', deleted_at = NULL, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [biz.id]
    );
    const authDir = waManager.getAuthDir(biz.id);
    if (fs.existsSync(path.join(authDir, 'creds.json'))) {
      waManager.startBusiness(biz.id).catch(() => {});
    }

    await repo.writeAuditLog({
      businessId: biz.id,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'superadmin.business.activated',
      resourceType: 'business',
      resourceId: biz.id,
      ipAddress: req.ip
    });

    return res.json({ ok: true, business: upd.rows[0] });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.delete('/businesses/:id', async (req, res) => {
  try {
    const biz = await repo.getBusinessById(req.params.id);
    if (!biz) return res.status(404).json({ ok: false, error: 'Business not found' });
    if (biz.id === 'default') {
      return res.status(400).json({ ok: false, error: 'The primary default workspace cannot be deleted; suspend it instead' });
    }

    const permanent = req.query.permanent === '1' || req.body?.permanent === true;
    await waManager.teardownSocket(biz.id, false);

    if (permanent) {
      if (!['suspended', 'inactive', 'deleted'].includes(biz.status) && !biz.deleted_at) {
        return res.status(400).json({ ok: false, error: 'Suspend or soft-delete the business before permanent deletion' });
      }
      if (String(req.body?.confirmName || '').trim() !== biz.name) {
        return res.status(400).json({ ok: false, error: 'Exact business name confirmation is required for permanent deletion' });
      }
      await db.query('DELETE FROM businesses WHERE id = $1', [biz.id]);
      await repo.writeAuditLog({
        businessId: null,
        userId: req.auth.userId,
        userEmail: req.auth.email,
        userRole: req.auth.role,
        action: 'superadmin.business.purged',
        resourceType: 'business',
        resourceId: biz.id,
        details: { businessName: biz.name },
        ipAddress: req.ip
      });
      return res.json({ ok: true, permanent: true });
    }

    const upd = await db.query(
      `UPDATE businesses SET status = 'deleted', deleted_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING *`,
      [biz.id]
    );
    await db.query('UPDATE users SET token_version = token_version + 1, updated_at = NOW() WHERE business_id = $1', [biz.id]);
    await repo.writeAuditLog({
      businessId: biz.id,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'superadmin.business.soft_deleted',
      resourceType: 'business',
      resourceId: biz.id,
      details: { businessName: biz.name },
      ipAddress: req.ip
    });

    return res.json({ ok: true, business: upd.rows[0], softDeleted: true });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// ==================================================
// 3. BUSINESS OWNER MANAGEMENT (STRICT ID + BUSINESS SCOPING)
// ==================================================
router.get('/owners', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    const businessId = String(req.query.businessId || '').trim();
    const status = String(req.query.status || '').trim().toLowerCase();

    const r = await db.query(
      `SELECT u.id, u.business_id, u.email, u.login_id, u.name, u.role_key, u.active,
              u.mfa_enabled, u.must_reset_password, u.last_login_at, u.created_at, u.updated_at,
              b.name AS business_name, b.business_type, b.status AS business_status, b.assigned_owner_id,
              (SELECT COUNT(*)::int FROM user_sessions s
               WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > NOW()) AS active_sessions
       FROM users u
       JOIN businesses b ON b.id = u.business_id
       WHERE u.role_key = 'business_admin' AND u.deleted_at IS NULL AND b.deleted_at IS NULL
       ORDER BY u.created_at DESC`
    );

    const owners = r.rows.filter(o => {
      if (businessId && o.business_id !== businessId) return false;
      if (status === 'active' && !o.active) return false;
      if (status === 'suspended' && o.active) return false;
      if (q) {
        const hay = `${o.id} ${o.name} ${o.email} ${o.login_id || ''} ${o.business_name} ${o.business_id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return res.json({ ok: true, owners });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/businesses/:id/assign-owner', async (req, res) => {
  try {
    const biz = await repo.getBusinessById(req.params.id);
    if (!biz) return res.status(404).json({ ok: false, error: 'Business not found' });

    const existingUserId = req.body?.userId ? String(req.body.userId).trim() : null;
    let ownerRow;

    if (existingUserId) {
      const usrRes = await db.query(
        'SELECT * FROM users WHERE id = $1 AND business_id = $2 AND deleted_at IS NULL',
        [existingUserId, biz.id]
      );
      if (!usrRes.rows.length) {
        return res.status(404).json({ ok: false, error: 'Target user not found in this business' });
      }
      const upd = await db.query(
        "UPDATE users SET role_key = 'business_admin', active = TRUE, updated_at = NOW() WHERE id = $1 AND business_id = $2 RETURNING id, business_id, email, login_id, name, role_key, active",
        [existingUserId, biz.id]
      );
      ownerRow = upd.rows[0];
    } else {
      const name = String(req.body?.name || '').trim();
      const email = String(req.body?.email || '').trim().toLowerCase();
      const loginId = req.body?.loginId ? String(req.body.loginId).trim().toLowerCase() : null;
      const password = String(req.body?.password || '');
      if (!name || !isValidEmail(email) || password.length < 8) {
        return res.status(400).json({ ok: false, error: 'Owner name, valid email, and password (min 8 chars) are required' });
      }
      const dup = await db.query(
        'SELECT id FROM users WHERE LOWER(email) = $1 OR ($2::text IS NOT NULL AND LOWER(login_id) = $2)',
        [email, loginId]
      );
      if (dup.rows.length) {
        return res.status(409).json({ ok: false, error: 'Email or Login ID already exists' });
      }
      const newId = makeId('usr');
      const hash = await bcrypt.hash(password, 10);
      const ins = await db.query(
        `INSERT INTO users (id, business_id, email, login_id, name, password_hash, role_key, active)
         VALUES ($1,$2,$3,$4,$5,$6,'business_admin',TRUE)
         RETURNING id, business_id, email, login_id, name, role_key, active`,
        [newId, biz.id, email, loginId, name, hash]
      );
      ownerRow = ins.rows[0];
    }

    await db.query('UPDATE businesses SET assigned_owner_id = $2, updated_at = NOW() WHERE id = $1', [biz.id, ownerRow.id]);

    await repo.writeAuditLog({
      businessId: biz.id,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'superadmin.owner.assigned',
      resourceType: 'user',
      resourceId: ownerRow.id,
      details: { businessId: biz.id, email: ownerRow.email },
      ipAddress: req.ip
    });

    return res.json({ ok: true, owner: ownerRow });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.put('/owners/:id', async (req, res) => {
  try {
    const ownRes = await db.query(
      "SELECT * FROM users WHERE id = $1 AND role_key = 'business_admin' AND deleted_at IS NULL",
      [req.params.id]
    );
    const owner = ownRes.rows[0];
    if (!owner) return res.status(404).json({ ok: false, error: 'Business owner account not found' });

    if (req.body?.businessId && String(req.body.businessId) !== String(owner.business_id)) {
      return res.status(409).json({ ok: false, error: 'Business ID mismatch: owner does not belong to specified business' });
    }

    const nextName = req.body?.name !== undefined ? String(req.body.name).trim() : owner.name;
    if (!nextName) return res.status(400).json({ ok: false, error: 'Owner name cannot be empty' });

    let nextEmail = owner.email;
    let emailChanged = false;
    if (req.body?.email !== undefined) {
      const candidateEmail = String(req.body.email).trim().toLowerCase();
      if (!isValidEmail(candidateEmail)) {
        return res.status(400).json({ ok: false, error: 'Valid email address is required' });
      }
      if (candidateEmail !== owner.email) {
        const dup = await db.query('SELECT id FROM users WHERE LOWER(email) = $1 AND id <> $2', [candidateEmail, owner.id]);
        if (dup.rows.length) {
          return res.status(409).json({ ok: false, error: 'Another account already uses this email address' });
        }
        nextEmail = candidateEmail;
        emailChanged = true;
      }
    }

    let nextLoginId = owner.login_id;
    let loginIdChanged = false;
    if (req.body?.loginId !== undefined) {
      const candLogin = req.body.loginId ? String(req.body.loginId).trim().toLowerCase() : null;
      if (candLogin && !/^[a-z0-9._-]{3,40}$/.test(candLogin)) {
        return res.status(400).json({ ok: false, error: 'Login ID must be 3-40 characters (letters, numbers, ., _, -)' });
      }
      if (candLogin !== owner.login_id) {
        if (candLogin) {
          const dup = await db.query('SELECT id FROM users WHERE LOWER(login_id) = $1 AND id <> $2', [candLogin, owner.id]);
          if (dup.rows.length) {
            return res.status(409).json({ ok: false, error: 'Login ID is already taken' });
          }
        }
        nextLoginId = candLogin;
        loginIdChanged = true;
      }
    }

    const nextActive = req.body?.active !== undefined ? !!req.body.active : owner.active;
    const statusChanged = nextActive !== owner.active;
    const bumpTokenVersion = (!nextActive || emailChanged || loginIdChanged) ? 1 : 0;

    const upd = await db.query(
      `UPDATE users SET
         name = $3,
         email = $4,
         login_id = $5,
         active = $6,
         token_version = token_version + $7,
         updated_at = NOW()
       WHERE id = $1 AND business_id = $2
       RETURNING id, business_id, email, login_id, name, role_key, active, last_login_at, updated_at`,
      [owner.id, owner.business_id, nextName, nextEmail, nextLoginId, nextActive, bumpTokenVersion]
    );

    if (!nextActive) {
      await db.query('UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [owner.id]);
    }

    if (emailChanged) {
      await notifyOwnerChange({
        businessId: owner.business_id,
        userId: owner.id,
        email: nextEmail,
        subject: 'ReplySetu Login Email Updated',
        message: `Your owner login email for business ${owner.business_id} was updated from ${owner.email} to ${nextEmail} by Super Admin (${req.auth.email}).`
      });
      await repo.writeAuditLog({
        businessId: owner.business_id,
        userId: req.auth.userId,
        userEmail: req.auth.email,
        userRole: req.auth.role,
        action: 'superadmin.owner.email_changed',
        resourceType: 'user',
        resourceId: owner.id,
        details: { oldEmail: owner.email, newEmail: nextEmail, targetBusinessId: owner.business_id },
        ipAddress: req.ip
      });
    }

    if (statusChanged) {
      await repo.writeAuditLog({
        businessId: owner.business_id,
        userId: req.auth.userId,
        userEmail: req.auth.email,
        userRole: req.auth.role,
        action: nextActive ? 'superadmin.owner.activated' : 'superadmin.owner.suspended',
        resourceType: 'user',
        resourceId: owner.id,
        details: { email: nextEmail, active: nextActive },
        ipAddress: req.ip
      });
    }

    if (!emailChanged && !statusChanged) {
      await repo.writeAuditLog({
        businessId: owner.business_id,
        userId: req.auth.userId,
        userEmail: req.auth.email,
        userRole: req.auth.role,
        action: 'superadmin.owner.updated',
        resourceType: 'user',
        resourceId: owner.id,
        details: { name: nextName, loginId: nextLoginId, loginIdChanged },
        ipAddress: req.ip
      });
    }

    return res.json({ ok: true, owner: upd.rows[0], notificationSent: emailChanged });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/owners/:id/reset-password', async (req, res) => {
  try {
    const ownRes = await db.query(
      'SELECT id, business_id, email, name, role_key FROM users WHERE id = $1 AND deleted_at IS NULL',
      [req.params.id]
    );
    const target = ownRes.rows[0];
    if (!target) return res.status(404).json({ ok: false, error: 'Owner/User account not found' });
    if (req.body?.businessId && String(req.body.businessId) !== String(target.business_id)) {
      return res.status(409).json({ ok: false, error: 'Business ID mismatch' });
    }

    const revokeSessions = req.body?.revokeSessions !== false;
    const generateTokenOnly = req.body?.generateToken === true && !req.body?.newPassword;

    if (generateTokenOnly) {
      const rawToken = crypto.randomBytes(24).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
      await db.query(
        `INSERT INTO password_reset_tokens (id, user_id, token_hash, created_by, expires_at)
         VALUES ($1,$2,$3,$4,NOW() + INTERVAL '24 hours')`,
        [makeId('rst'), target.id, tokenHash, req.auth.userId]
      );
      await notifyOwnerChange({
        businessId: target.business_id,
        userId: target.id,
        email: target.email,
        subject: 'Password Reset Link Issued',
        message: `A password reset token has been generated for ${target.email} by Super Admin.`
      });
      await repo.writeAuditLog({
        businessId: target.business_id,
        userId: req.auth.userId,
        userEmail: req.auth.email,
        userRole: req.auth.role,
        action: 'superadmin.owner.reset_token_issued',
        resourceType: 'user',
        resourceId: target.id,
        details: { targetEmail: target.email },
        ipAddress: req.ip
      });
      return res.json({
        ok: true,
        mode: 'token',
        resetToken: rawToken,
        expiresInHours: 24
      });
    }

    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 8) {
      return res.status(400).json({ ok: false, error: 'New password must be at least 8 characters' });
    }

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
         WHERE id = $1`,
        [target.id, hash, req.body?.requireChangeOnLogin !== false, revokeSessions ? 1 : 0]
      );
      if (revokeSessions) {
        await tx.query('UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [target.id]);
      }
    });

    await notifyOwnerChange({
      businessId: target.business_id,
      userId: target.id,
      email: target.email,
      subject: 'Account Password Reset',
      message: `Your ReplySetu password for ${target.email} was reset by Super Admin.${revokeSessions ? ' Active sessions were revoked.' : ''}`
    });

    await repo.writeAuditLog({
      businessId: target.business_id,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'superadmin.owner.password_reset',
      resourceType: 'user',
      resourceId: target.id,
      details: { targetEmail: target.email, revokeSessions },
      ipAddress: req.ip
    });

    return res.json({ ok: true, mode: 'direct', revokeSessions });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/owners/:id/revoke-sessions', async (req, res) => {
  try {
    const ownRes = await db.query('SELECT id, business_id, email FROM users WHERE id = $1 AND deleted_at IS NULL', [req.params.id]);
    const target = ownRes.rows[0];
    if (!target) return res.status(404).json({ ok: false, error: 'Account not found' });

    await db.withTransaction(async tx => {
      await tx.query('UPDATE users SET token_version = token_version + 1, updated_at = NOW() WHERE id = $1', [target.id]);
      await tx.query('UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [target.id]);
    });

    await repo.writeAuditLog({
      businessId: target.business_id,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'superadmin.owner.sessions_revoked',
      resourceType: 'user',
      resourceId: target.id,
      details: { targetEmail: target.email },
      ipAddress: req.ip
    });

    return res.json({ ok: true, message: 'All active sessions revoked' });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/owners/:id/activity', async (req, res) => {
  try {
    const ownRes = await db.query(
      `SELECT u.id, u.business_id, u.email, u.login_id, u.name, u.role_key, u.active, u.last_login_at, u.created_at,
              b.name AS business_name
       FROM users u LEFT JOIN businesses b ON b.id = u.business_id
       WHERE u.id = $1 AND u.deleted_at IS NULL`,
      [req.params.id]
    );
    if (!ownRes.rows.length) return res.status(404).json({ ok: false, error: 'Owner not found' });

    const [logsRes, sessionsRes, notifRes] = await Promise.all([
      db.query(
        'SELECT * FROM audit_logs WHERE user_id = $1 OR resource_id = $1 ORDER BY created_at DESC LIMIT 80',
        [req.params.id]
      ),
      db.query('SELECT id, jti, ip_address, user_agent, last_seen_at, expires_at, revoked_at, created_at FROM user_sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 25', [req.params.id]),
      db.query('SELECT * FROM owner_notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 25', [req.params.id])
    ]);

    return res.json({
      ok: true,
      owner: ownRes.rows[0],
      logs: logsRes.rows,
      sessions: sessionsRes.rows,
      notifications: notifRes.rows
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// ==================================================
// 4. PLATFORM-WIDE STAFF MANAGEMENT
// ==================================================
router.get('/staff', async (req, res) => {
  try {
    const businessId = String(req.query.businessId || '').trim();
    const q = String(req.query.q || '').trim().toLowerCase();
    const roleFilter = String(req.query.role || '').trim();

    const r = await db.query(
      `SELECT u.id, u.business_id, u.email, u.login_id, u.name, u.role_key, u.active,
              u.last_login_at, u.created_at, b.name AS business_name, b.business_type
       FROM users u
       JOIN businesses b ON b.id = u.business_id
       WHERE u.deleted_at IS NULL AND b.deleted_at IS NULL AND u.role_key <> 'super_admin'
       ORDER BY b.name ASC, u.role_key ASC, u.created_at DESC`
    );

    const staff = r.rows.filter(u => {
      if (businessId && u.business_id !== businessId) return false;
      if (roleFilter && u.role_key !== roleFilter) return false;
      if (q) {
        const hay = `${u.name} ${u.email} ${u.login_id || ''} ${u.business_name} ${u.role_key}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return res.json({ ok: true, staff });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/businesses/:id/admins', async (req, res) => {
  try {
    const biz = await repo.getBusinessById(req.params.id);
    if (!biz) return res.status(404).json({ ok: false, error: 'Business not found' });

    const email = String(req.body?.email || '').trim().toLowerCase();
    const loginId = req.body?.loginId ? String(req.body.loginId).trim().toLowerCase() : null;
    const name = String(req.body?.name || '').trim();
    const password = String(req.body?.password || '');
    const roleKey = ['business_admin', 'staff', 'viewer'].includes(req.body?.role) ? req.body.role : 'business_admin';

    if (!isValidEmail(email) || !name || password.length < 8) {
      return res.status(400).json({ ok: false, error: 'Valid email, name, and password (min 8 chars) are required' });
    }

    const exists = await db.query(
      'SELECT id FROM users WHERE LOWER(email) = $1 OR ($2::text IS NOT NULL AND LOWER(login_id) = $2)',
      [email, loginId]
    );
    if (exists.rows.length) return res.status(409).json({ ok: false, error: 'Email or Login ID already exists' });

    const id = makeId('usr');
    const hash = await bcrypt.hash(password, 10);
    await db.query(
      `INSERT INTO users (id, business_id, email, login_id, name, password_hash, role_key, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE)`,
      [id, req.params.id, email, loginId, name, hash, roleKey]
    );

    if (roleKey === 'business_admin' && !biz.assigned_owner_id) {
      await db.query('UPDATE businesses SET assigned_owner_id = $2 WHERE id = $1', [biz.id, id]);
    }

    await repo.writeAuditLog({
      businessId: req.params.id,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'superadmin.staff.created',
      resourceType: 'user',
      resourceId: id,
      details: { email, role: roleKey },
      ipAddress: req.ip
    });

    return res.status(201).json({ ok: true, user: { id, email, loginId: loginId || '', name, role: roleKey, businessId: req.params.id } });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.put('/staff/:id', async (req, res) => {
  try {
    const r = await db.query(
      "SELECT * FROM users WHERE id = $1 AND role_key <> 'super_admin' AND deleted_at IS NULL",
      [req.params.id]
    );
    const target = r.rows[0];
    if (!target) return res.status(404).json({ ok: false, error: 'User not found' });

    const nextRole = req.body?.role && ['business_admin', 'staff', 'viewer'].includes(req.body.role)
      ? req.body.role
      : target.role_key;
    const nextName = req.body?.name !== undefined ? String(req.body.name).trim() : target.name;
    const nextActive = req.body?.active !== undefined ? !!req.body.active : target.active;
    const bumpTv = !nextActive || nextRole !== target.role_key ? 1 : 0;

    const upd = await db.query(
      `UPDATE users SET name = $2, role_key = $3, active = $4, token_version = token_version + $5, updated_at = NOW()
       WHERE id = $1 RETURNING id, business_id, email, login_id, name, role_key, active`,
      [target.id, nextName || target.name, nextRole, nextActive, bumpTv]
    );
    if (!nextActive) {
      await db.query('UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [target.id]);
    }

    await repo.writeAuditLog({
      businessId: target.business_id,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'superadmin.staff.updated',
      resourceType: 'user',
      resourceId: target.id,
      details: { role: nextRole, active: nextActive },
      ipAddress: req.ip
    });

    return res.json({ ok: true, user: upd.rows[0] });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// ==================================================
// 5. MODULES & SUBSCRIPTIONS
// ==================================================
router.put('/businesses/:id/modules', async (req, res) => {
  try {
    const biz = await repo.getBusinessById(req.params.id);
    if (!biz) return res.status(404).json({ ok: false, error: 'Business not found' });

    const patch = req.body?.modules || {};
    const modules = await repo.setBusinessModules(req.params.id, patch);

    const changedKeys = Object.entries(patch);
    for (const [modKey, enabled] of changedKeys) {
      await repo.writeAuditLog({
        businessId: req.params.id,
        userId: req.auth.userId,
        userEmail: req.auth.email,
        userRole: req.auth.role,
        action: enabled ? 'superadmin.module.enabled' : 'superadmin.module.disabled',
        resourceType: 'business_modules',
        resourceId: `${req.params.id}:${modKey}`,
        details: { module: modKey, enabled: !!enabled },
        ipAddress: req.ip
      });
    }
    return res.json({ ok: true, modules });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/subscriptions', async (req, res) => {
  const r = await db.query(
    `SELECT id, name, business_type, status, subscription_plan, subscription_status, subscription_expires_at, created_at
     FROM businesses WHERE deleted_at IS NULL ORDER BY created_at DESC`
  );
  return res.json({ ok: true, subscriptions: r.rows });
});

router.put('/businesses/:id/subscription', async (req, res) => {
  try {
    const biz = await repo.getBusinessById(req.params.id);
    if (!biz) return res.status(404).json({ ok: false, error: 'Business not found' });

    const plan = String(req.body?.subscriptionPlan || biz.subscription_plan || 'pro');
    const subStatus = String(req.body?.subscriptionStatus || biz.subscription_status || 'active');
    const expiresAt = req.body?.subscriptionExpiresAt !== undefined
      ? (req.body.subscriptionExpiresAt || null)
      : biz.subscription_expires_at;

    const upd = await db.query(
      `UPDATE businesses SET subscription_plan = $2, subscription_status = $3, subscription_expires_at = $4, updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [biz.id, plan, subStatus, expiresAt]
    );

    await repo.writeAuditLog({
      businessId: biz.id,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'superadmin.subscription.updated',
      resourceType: 'business',
      resourceId: biz.id,
      details: { plan, status: subStatus, expiresAt },
      ipAddress: req.ip
    });

    return res.json({ ok: true, business: upd.rows[0] });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// ==================================================
// 6. WHATSAPP MONITORING (NO SECRETS OR QR KEYS EXPOSED)
// ==================================================
router.get('/whatsapp', async (req, res) => {
  const bizRes = await db.query(
    `SELECT b.id, b.name, b.business_type, b.status,
            ws.last_connected_at AS db_last_connected_at, ws.last_error AS db_last_error
     FROM businesses b
     LEFT JOIN whatsapp_sessions ws ON ws.business_id = b.id
     WHERE b.deleted_at IS NULL
     ORDER BY b.name`
  );
  const connections = bizRes.rows.map(b => {
    const live = waManager.getPublicStatus(b.id);
    return {
      businessId: b.id,
      businessName: b.name,
      businessType: b.business_type,
      businessStatus: b.status,
      connection: live.connection,
      phoneNumber: live.phoneNumber || '',
      lastConnectedAt: live.lastConnectedAt || b.db_last_connected_at || null,
      lastError: live.lastError || b.db_last_error || null,
      reconnectAttempts: live.reconnectAttempts || 0,
      reconnectStatus: live.reconnectStatus || 'idle',
      healthLogs: live.healthLogs || []
    };
  });
  return res.json({ ok: true, connections });
});

router.post('/whatsapp/:businessId/reconnect', async (req, res) => {
  try {
    const biz = await repo.getBusinessById(req.params.businessId);
    if (!biz || biz.deleted_at) return res.status(404).json({ ok: false, error: 'Business not found' });
    if (biz.status !== 'active') {
      return res.status(400).json({ ok: false, error: 'Activate the business before reconnecting WhatsApp' });
    }
    const status = await waManager.reconnect(biz.id, 'reconnect');
    await repo.writeAuditLog({
      businessId: biz.id,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'superadmin.whatsapp.reconnect',
      resourceType: 'whatsapp_session',
      resourceId: biz.id,
      ipAddress: req.ip
    });
    return res.json({ ok: true, status });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// ==================================================
// 7. PLATFORM THEMES, ANALYTICS & APPEND-ONLY AUDIT LOGS
// ==================================================
router.get('/themes', async (req, res) => {
  const platformConfig = await getPlatformConfig();
  const themeSettings = getPlatformThemeSettings(platformConfig);
  return res.json({
    ok: true,
    themes: Object.values(THEMES),
    ...themeSettings
  });
});

router.put('/themes', async (req, res) => {
  const current = await getPlatformConfig();
  const currentThemeSettings = getPlatformThemeSettings(current);

  const enabledThemes = { ...currentThemeSettings.enabledThemes };
  if (req.body?.enabledThemes && typeof req.body.enabledThemes === 'object') {
    for (const [k, v] of Object.entries(req.body.enabledThemes)) {
      if (THEMES[k]) enabledThemes[k] = !!v;
    }
  }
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

router.get('/analytics', async (req, res) => {
  try {
    const [bizRes, msgsRes, topRes] = await Promise.all([
      db.query('SELECT id, name, business_type, status, subscription_plan FROM businesses WHERE deleted_at IS NULL'),
      db.query('SELECT from_me, created_at FROM messages ORDER BY created_at DESC LIMIT 5000'),
      db.query(
        `SELECT b.id, b.name, b.business_type, b.status,
                (SELECT COUNT(*)::int FROM messages m WHERE m.business_id = b.id) AS messages,
                (SELECT COUNT(*)::int FROM orders o WHERE o.business_id = b.id) AS orders,
                (SELECT COUNT(*)::int FROM appointments a WHERE a.business_id = b.id) AS appointments
         FROM businesses b WHERE b.deleted_at IS NULL ORDER BY messages DESC LIMIT 20`
      )
    ]);

    const dailyMap = {};
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      dailyMap[d] = { date: d, inbound: 0, outbound: 0 };
    }
    for (const m of msgsRes.rows) {
      const d = new Date(m.created_at).toISOString().slice(0, 10);
      if (dailyMap[d]) {
        if (m.from_me) dailyMap[d].outbound++;
        else dailyMap[d].inbound++;
      }
    }

    const byCategory = {};
    for (const b of bizRes.rows) {
      byCategory[b.business_type] = (byCategory[b.business_type] || 0) + 1;
    }

    return res.json({
      ok: true,
      analytics: {
        dailyMessages: Object.values(dailyMap),
        byCategory,
        topBusinesses: topRes.rows
      }
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/audit-logs', async (req, res) => {
  try {
    const businessId = String(req.query.businessId || '').trim();
    const actionFilter = String(req.query.action || '').trim().toLowerCase();
    const actorFilter = String(req.query.actor || '').trim().toLowerCase();
    const limit = Math.min(300, Math.max(10, parseInt(req.query.limit || '120', 10) || 120));

    const params = [];
    const where = [];
    if (businessId) {
      params.push(businessId);
      where.push(`a.business_id = $${params.length}`);
    }
    if (actionFilter) {
      params.push(`%${actionFilter}%`);
      where.push(`LOWER(a.action) LIKE $${params.length}`);
    }
    if (actorFilter) {
      params.push(`%${actorFilter}%`);
      where.push(`LOWER(a.user_email) LIKE $${params.length}`);
    }

    params.push(limit);
    const sql = `
      SELECT a.*, b.name AS business_name
      FROM audit_logs a
      LEFT JOIN businesses b ON b.id = a.business_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY a.created_at DESC
      LIMIT $${params.length}`;

    const r = await db.query(sql, params);
    return res.json({ ok: true, logs: r.rows });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// ==================================================
// 8. CONTROLLED ADMINISTRATIVE BUSINESS ACCESS (TIME-LIMITED + AUDITED)
// ==================================================
router.post('/businesses/:id/access', async (req, res) => {
  try {
    const biz = await repo.getBusinessById(req.params.id);
    if (!biz || biz.deleted_at) return res.status(404).json({ ok: false, error: 'Business not found' });

    const reason = String(req.body?.reason || 'Super Admin troubleshooting & inspection').trim();
    const durationMinutes = Math.min(120, Math.max(5, parseInt(req.body?.durationMinutes || '30', 10) || 30));

    // Close any prior active administrative access sessions for this Super Admin
    await db.query(
      'UPDATE admin_access_sessions SET ended_at = NOW() WHERE super_admin_id = $1 AND ended_at IS NULL',
      [req.auth.userId]
    );

    const sessionId = makeId('admacc');
    const ins = await db.query(
      `INSERT INTO admin_access_sessions (id, super_admin_id, business_id, reason, expires_at)
       VALUES ($1,$2,$3,$4,NOW() + ($5 || ' minutes')::interval)
       RETURNING *`,
      [sessionId, req.auth.userId, biz.id, reason, String(durationMinutes)]
    );

    await repo.writeAuditLog({
      businessId: biz.id,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'superadmin.access.started',
      resourceType: 'admin_access_session',
      resourceId: sessionId,
      details: { reason, durationMinutes, businessName: biz.name },
      ipAddress: req.ip
    });

    return res.status(201).json({
      ok: true,
      session: {
        ...ins.rows[0],
        businessName: biz.name,
        businessType: biz.business_type
      }
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/access/active', async (req, res) => {
  const r = await db.query(
    `SELECT a.*, b.name AS business_name, b.business_type
     FROM admin_access_sessions a
     JOIN businesses b ON b.id = a.business_id
     WHERE a.super_admin_id = $1 AND a.ended_at IS NULL AND a.expires_at > NOW()
     ORDER BY a.started_at DESC LIMIT 1`,
    [req.auth.userId]
  );
  return res.json({ ok: true, session: r.rows[0] || null });
});

router.post('/access/end', async (req, res) => {
  try {
    const targetId = req.body?.sessionId ? String(req.body.sessionId).trim() : null;
    const ended = await db.query(
      targetId
        ? 'UPDATE admin_access_sessions SET ended_at = NOW() WHERE id = $1 AND super_admin_id = $2 AND ended_at IS NULL RETURNING *'
        : 'UPDATE admin_access_sessions SET ended_at = NOW() WHERE super_admin_id = $1 AND ended_at IS NULL RETURNING *',
      targetId ? [targetId, req.auth.userId] : [req.auth.userId]
    );

    for (const s of ended.rows) {
      await repo.writeAuditLog({
        businessId: s.business_id,
        userId: req.auth.userId,
        userEmail: req.auth.email,
        userRole: req.auth.role,
        action: 'superadmin.access.ended',
        resourceType: 'admin_access_session',
        resourceId: s.id,
        ipAddress: req.ip
      });
    }

    return res.json({ ok: true, endedCount: ended.rows.length });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// ==================================================
// 9. PLATFORM CONFIG & CUSTOM CATEGORIES
// ==================================================
const { sendMail, formatMailerError } = require('../utils/mailer');
const { encryptSecret, decryptSecret, getVaultStatus } = require('../utils/crypto-vault');
const env = require('../config/env');

function sanitizePlatformConfig(cfg = {}) {
  const safe = { ...cfg };
  const hasGoogleSecret = !!(safe.googleClientSecret || env.GOOGLE_CLIENT_SECRET);
  const hasSmtpPass = !!(safe.smtpPass || env.SMTP_PASS);
  const hasBrevoKey = !!(safe.brevoApiKey || process.env.BREVO_API_KEY);
  const hasResendKey = !!(safe.resendApiKey || process.env.RESEND_API_KEY);
  const dbVerifyTok = String((safe.metaVerifyTokenEnc ? decryptSecret(safe.metaVerifyTokenEnc) : '') || safe.metaVerifyToken || '').trim();
  const envVerifyTok = String(env.META_VERIFY_TOKEN || '').trim();
  const hasMetaVerifyToken = !!(dbVerifyTok || envVerifyTok);
  const metaVerifyTokenSource = dbVerifyTok ? 'dashboard' : (envVerifyTok ? 'env' : 'none');

  const dbAppSec = String((safe.metaAppSecretEnc ? decryptSecret(safe.metaAppSecretEnc) : '') || safe.metaAppSecret || '').trim();
  const envAppSec = String(env.META_APP_SECRET || '').trim();
  const hasMetaAppSecret = !!(dbAppSec || envAppSec);
  const metaAppSecretSource = dbAppSec ? 'dashboard' : (envAppSec ? 'env' : 'none');
  const vault = getVaultStatus();
  const effGoogleClientId = String(env.GOOGLE_CLIENT_ID || safe.googleClientId || '').trim();
  const effSmtpHost = String(safe.smtpHost || env.SMTP_HOST || '').trim();
  const effSmtpPort = Number(safe.smtpPort || env.SMTP_PORT || 587);
  const effSmtpUser = String(safe.smtpUser || env.SMTP_USER || '').trim();
  const effSmtpFrom = String(safe.smtpFrom || env.SMTP_FROM || effSmtpUser || '').trim();
  const effMetaGraphVersion = String(env.META_GRAPH_VERSION || safe.metaGraphVersion || 'v21.0').trim() || 'v21.0';

  delete safe.googleClientSecret;
  delete safe.smtpPass;
  delete safe.brevoApiKey;
  delete safe.resendApiKey;
  delete safe.metaVerifyToken;
  delete safe.metaVerifyTokenEnc;
  delete safe.metaAppSecret;
  delete safe.metaAppSecretEnc;

  const smtpOk = !!(effSmtpHost && effSmtpFrom && ((effSmtpUser && hasSmtpPass) || (!effSmtpUser && !hasSmtpPass)));
  const brevoOk = !!(hasBrevoKey && effSmtpFrom);
  const resendOk = !!(hasResendKey && effSmtpFrom);

  return {
    ...safe,
    googleClientId: safe.googleClientId || '',
    googleClientSecretSet: hasGoogleSecret,
    googleEnabled: !!effGoogleClientId,
    googleOAuthRedirectEnabled: !!(effGoogleClientId && hasGoogleSecret),
    smtpHost: safe.smtpHost || '',
    smtpPort: effSmtpPort,
    smtpUser: safe.smtpUser || '',
    smtpFrom: safe.smtpFrom || '',
    smtpPassSet: hasSmtpPass,
    brevoApiKeySet: hasBrevoKey,
    resendApiKeySet: hasResendKey,
    smtpConfigured: resendOk || brevoOk || smtpOk,
    vaultDedicatedKeySet: vault.dedicatedKeySet,
    vaultSource: vault.source,
    metaGraphVersion: effMetaGraphVersion,
    metaVerifyTokenSet: hasMetaVerifyToken,
    metaVerifyTokenSource,
    metaAppSecretSet: hasMetaAppSecret,
    metaAppSecretSource,
    metaConfigured: hasMetaVerifyToken,
    metaWebhookUrlPath: '/api/webhooks/whatsapp'
  };
}

router.get('/config', async (req, res) => {
  const cfg = await getPlatformConfig();
  return res.json({
    ok: true,
    config: sanitizePlatformConfig(cfg),
    defaultCategories: DEFAULT_BUSINESS_CATEGORIES
  });
});

router.put('/config', async (req, res) => {
  const current = await getPlatformConfig();
  const body = req.body || {};
  const next = { ...current, ...body, updatedAt: new Date().toISOString() };

  // Never overwrite existing secrets with blank inputs unless explicit clear flag is passed
  if (body.clearGoogleSecret) {
    next.googleClientSecret = '';
  } else if (!body.googleClientSecret || !String(body.googleClientSecret).trim()) {
    next.googleClientSecret = current.googleClientSecret || '';
  } else {
    next.googleClientSecret = String(body.googleClientSecret).trim();
  }

  if (body.clearSmtpPass) {
    next.smtpPass = '';
  } else if (!body.smtpPass || !String(body.smtpPass).trim()) {
    next.smtpPass = current.smtpPass || '';
  } else {
    next.smtpPass = String(body.smtpPass).trim();
  }

  if (body.clearBrevoKey) {
    next.brevoApiKey = '';
  } else if (!body.brevoApiKey || !String(body.brevoApiKey).trim()) {
    next.brevoApiKey = current.brevoApiKey || '';
  } else {
    next.brevoApiKey = String(body.brevoApiKey).trim();
  }

  if (body.clearResendKey) {
    next.resendApiKey = '';
  } else if (!body.resendApiKey || !String(body.resendApiKey).trim()) {
    next.resendApiKey = current.resendApiKey || '';
  } else {
    next.resendApiKey = String(body.resendApiKey).trim();
  }

  // Meta Cloud API platform settings (encrypted at rest via AES-256-GCM Vault)
  if (body.clearMetaVerifyToken) {
    next.metaVerifyTokenEnc = '';
    delete next.metaVerifyToken;
  } else if (body.metaVerifyToken && String(body.metaVerifyToken).trim()) {
    next.metaVerifyTokenEnc = encryptSecret(String(body.metaVerifyToken).trim());
    delete next.metaVerifyToken;
  } else {
    next.metaVerifyTokenEnc = current.metaVerifyTokenEnc || '';
  }

  if (body.clearMetaAppSecret) {
    next.metaAppSecretEnc = '';
    delete next.metaAppSecret;
  } else if (body.metaAppSecret && String(body.metaAppSecret).trim()) {
    next.metaAppSecretEnc = encryptSecret(String(body.metaAppSecret).trim());
    delete next.metaAppSecret;
  } else {
    next.metaAppSecretEnc = current.metaAppSecretEnc || '';
  }

  if (body.metaGraphVersion !== undefined) {
    const gv = String(body.metaGraphVersion || '').trim();
    next.metaGraphVersion = /^v\d+\.\d+$/.test(gv) ? gv : (current.metaGraphVersion || 'v21.0');
  }

  delete next.metaVerifyToken;
  delete next.metaAppSecret;
  delete next.clearGoogleSecret;
  delete next.clearSmtpPass;
  delete next.clearBrevoKey;
  delete next.clearResendKey;
  delete next.clearMetaVerifyToken;
  delete next.clearMetaAppSecret;

  if (next.smtpPort !== undefined) {
    next.smtpPort = Number(next.smtpPort) || 587;
  }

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
    action: 'superadmin.config.updated',
    resourceType: 'system_settings',
    resourceId: 'platform',
    details: {
      allowSelfSignup: next.allowSelfSignup,
      defaultPlan: next.defaultPlan,
      googleClientIdUpdated: body.googleClientId !== undefined,
      googleSecretUpdated: !!(body.googleClientSecret && String(body.googleClientSecret).trim()),
      smtpUpdated: body.smtpHost !== undefined || body.smtpUser !== undefined || !!(body.smtpPass && String(body.smtpPass).trim())
    },
    ipAddress: req.ip
  });
  return res.json({ ok: true, config: sanitizePlatformConfig(next) });
});

router.post('/config/generate-meta-token', async (req, res) => {
  const token = `rs_${crypto.randomBytes(16).toString('hex')}`;
  return res.json({ ok: true, token });
});

router.post('/config/test-email', async (req, res) => {
  try {
    const to = String(req.body?.to || req.auth.email || '').trim().toLowerCase();
    if (!isValidEmail(to)) {
      return res.status(400).json({ ok: false, error: 'Valid recipient email is required' });
    }
    const resMail = await sendMail({
      to,
      subject: `${env.APP_NAME} Email Delivery Test`,
      text: `Success! Email OTP delivery is working for ${env.APP_NAME}.`,
      html: `<div style="font-family:Arial,sans-serif;padding:20px;background:#0b111d;color:#f1f5f9;border-radius:10px"><h3 style="color:#38bdf8;margin-top:0">${env.APP_NAME}</h3><p>Success! Your Email OTP configuration is working properly.</p></div>`
    });
    return res.json({ ok: true, via: resMail?.via || 'smtp', message: `Test email sent to ${to} via ${resMail?.via || 'smtp'}` });
  } catch (err) {
    return res.status(400).json({ ok: false, error: formatMailerError(err) });
  }
});

module.exports = router;
