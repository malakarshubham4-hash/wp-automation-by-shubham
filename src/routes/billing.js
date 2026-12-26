const express = require('express');
const db = require('../db/client');
const repo = require('../db/repositories');
const { requireAuth, requireRole } = require('../middleware/auth');
const { makeId } = require('../utils/text');
const { formatInrFromPaise } = require('../config/plans');
const { listPlans, getPlanById, getPlatformBillingSettings } = require('../services/entitlements');
const { getSubscription, startTrial, cancelSubscription, activatePaidSubscription } = require('../services/subscriptions');
const { getUsageSummary } = require('../services/usage');
const {
  calculateCheckoutBreakdown,
  createCheckoutOrder,
  processPaymentWebhook,
  settleCapturedPayment,
  refundPayment
} = require('../services/billing');

const router = express.Router();

// ==================================================
// PUBLIC PRICING & PLANS
// ==================================================
router.get('/api/plans', async (req, res) => {
  try {
    const plans = await listPlans({ publicOnly: true, includeInactive: false });
    const billing = await getPlatformBillingSettings();
    return res.json({ ok: true, plans, billing });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// ==================================================
// PAYMENT WEBHOOK (Signed Razorpay HMAC-SHA256)
// ==================================================
router.post('/api/webhooks/payment', async (req, res) => {
  try {
    const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));
    const signature = req.headers['x-razorpay-signature'] || '';
    const payload = req.body || {};
    const eventType = String(payload.event || '');
    const eventId = String(req.headers['x-razorpay-event-id'] || payload.id || `${eventType}_${payload?.payload?.payment?.entity?.id || Date.now()}`);
    const out = await processPaymentWebhook({ eventId, eventType, rawBody, signature, payload });
    return res.status(out.status).json(out.body);
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// ==================================================
// BUSINESS BILLING, SUBSCRIPTION & USAGE APIS
// ==================================================
router.get('/api/subscription', requireAuth, async (req, res) => {
  try {
    const [subInfo, usage, setupRes] = await Promise.all([
      getSubscription(req.tenantId),
      getUsageSummary(req.tenantId),
      db.query('SELECT * FROM setup_charges WHERE business_id = $1 ORDER BY created_at DESC LIMIT 1', [req.tenantId])
    ]);
    return res.json({
      ok: true,
      ...subInfo,
      usage,
      setupCharge: setupRes.rows[0] || null
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/api/trial/start', requireAuth, requireRole('business_admin'), async (req, res) => {
  try {
    const sub = await startTrial({
      businessId: req.tenantId,
      actorUserId: req.auth.userId,
      planId: 'growth'
    });
    await repo.writeAuditLog({
      businessId: req.tenantId,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'subscription.trial_started',
      resourceType: 'subscription',
      resourceId: sub.id,
      details: { planId: sub.plan_id, trialEndsAt: sub.trial_ends_at },
      ipAddress: req.ip
    });
    return res.status(201).json({ ok: true, subscription: sub });
  } catch (err) {
    return res.status(err.status || 500).json({ ok: false, error: err.message });
  }
});

router.post('/api/checkout', requireAuth, requireRole('business_admin'), async (req, res) => {
  try {
    const planId = String(req.body?.planId || '').trim().toLowerCase();
    const billingCycle = req.body?.billingCycle === 'annual' ? 'annual' : 'monthly';
    const couponCode = String(req.body?.couponCode || '').trim();
    const idempotencyKey = req.body?.idempotencyKey ? String(req.body.idempotencyKey).trim() : null;

    if (!planId) return res.status(400).json({ ok: false, error: 'planId is required' });

    const out = await createCheckoutOrder({
      businessId: req.tenantId,
      planId,
      billingCycle,
      couponCode,
      idempotencyKey
    });
    return res.status(201).json({ ok: true, ...out });
  } catch (err) {
    return res.status(err.status || 500).json({ ok: false, error: err.message });
  }
});

router.post('/api/subscription/upgrade', requireAuth, requireRole('business_admin'), async (req, res) => {
  try {
    const planId = String(req.body?.planId || '').trim().toLowerCase();
    const billingCycle = req.body?.billingCycle === 'annual' ? 'annual' : 'monthly';
    const couponCode = String(req.body?.couponCode || '').trim();
    const out = await createCheckoutOrder({ businessId: req.tenantId, planId, billingCycle, couponCode });
    return res.json({ ok: true, ...out, message: 'Complete checkout payment to activate upgrade (verified via signed webhook).' });
  } catch (err) {
    return res.status(err.status || 500).json({ ok: false, error: err.message });
  }
});

router.post('/api/subscription/downgrade', requireAuth, requireRole('business_admin'), async (req, res) => {
  try {
    const planId = String(req.body?.planId || '').trim().toLowerCase();
    const plan = await getPlanById(planId);
    if (!plan || plan.is_custom) return res.status(400).json({ ok: false, error: 'Valid target plan required' });
    const out = await createCheckoutOrder({
      businessId: req.tenantId,
      planId,
      billingCycle: req.body?.billingCycle === 'annual' ? 'annual' : 'monthly',
      couponCode: String(req.body?.couponCode || '').trim()
    });
    return res.json({ ok: true, ...out, message: 'Downgrade checkout prepared. Plan switches after verified payment.' });
  } catch (err) {
    return res.status(err.status || 500).json({ ok: false, error: err.message });
  }
});

router.post('/api/subscription/cancel', requireAuth, requireRole('business_admin'), async (req, res) => {
  try {
    const sub = await cancelSubscription({
      businessId: req.tenantId,
      actorUserId: req.auth.userId,
      immediate: req.body?.immediate === true,
      reason: String(req.body?.reason || '').trim()
    });
    await repo.writeAuditLog({
      businessId: req.tenantId,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'subscription.canceled',
      resourceType: 'subscription',
      resourceId: sub.id,
      details: { cancelAtPeriodEnd: sub.cancel_at_period_end },
      ipAddress: req.ip
    });
    return res.json({ ok: true, subscription: sub });
  } catch (err) {
    return res.status(err.status || 500).json({ ok: false, error: err.message });
  }
});

router.get('/api/billing/history', requireAuth, async (req, res) => {
  const [payRes, setupRes] = await Promise.all([
    db.query('SELECT * FROM payments WHERE business_id = $1 ORDER BY created_at DESC LIMIT 100', [req.tenantId]),
    db.query('SELECT * FROM setup_charges WHERE business_id = $1 ORDER BY created_at DESC LIMIT 20', [req.tenantId])
  ]);
  return res.json({ ok: true, payments: payRes.rows, setupCharges: setupRes.rows });
});

router.get('/api/billing/invoices', requireAuth, async (req, res) => {
  const r = await db.query('SELECT * FROM invoices WHERE business_id = $1 ORDER BY issued_at DESC LIMIT 100', [req.tenantId]);
  return res.json({ ok: true, invoices: r.rows });
});

router.get('/api/billing/invoices/:id/download', requireAuth, async (req, res) => {
  const r = await db.query('SELECT * FROM invoices WHERE id = $1 AND business_id = $2 LIMIT 1', [req.params.id, req.tenantId]);
  const inv = r.rows[0];
  if (!inv) return res.status(404).json({ ok: false, error: 'Invoice not found' });

  const biz = await repo.getBusinessById(req.tenantId);
  const items = Array.isArray(inv.line_items) ? inv.line_items : [];
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Invoice ${inv.invoice_number}</title>
  <style>body{font-family:Arial,sans-serif;max-width:680px;margin:32px auto;color:#0f172a;padding:24px;border:1px solid #cbd5e1;border-radius:10px}
  table{width:100%;border-collapse:collapse;margin:18px 0}th,td{border-bottom:1px solid #e2e8f0;padding:10px;text-align:left}
  .right{text-align:right}</style></head><body>
  <h1 style="margin:0;color:#0284c7">ReplySetu</h1><p style="margin:4px 0 18px;color:#475569">Tax Invoice #${inv.invoice_number}</p>
  <p><strong>Billed To:</strong> ${biz?.name || req.tenantId}<br><strong>Date:</strong> ${new Date(inv.issued_at).toUTCString()}<br><strong>Status:</strong> ${inv.status.toUpperCase()}</p>
  <table><thead><tr><th>Description</th><th class="right">Amount</th></tr></thead><tbody>
  ${items.map(it => `<tr><td>${it.description}</td><td class="right">${formatInrFromPaise(it.amountPaise)}</td></tr>`).join('')}
  <tr><td>Discount</td><td class="right">-${formatInrFromPaise(inv.discount_paise)}</td></tr>
  <tr><td>GST (${inv.tax_rate_percent}%)</td><td class="right">${formatInrFromPaise(inv.tax_paise)}</td></tr>
  <tr><th>Total Paid</th><th class="right">${formatInrFromPaise(inv.total_paise)}</th></tr>
  </tbody></table><p style="font-size:12px;color:#64748b">Generated by ReplySetu SaaS Billing.</p></body></html>`;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="invoice-${inv.invoice_number}.html"`);
  return res.send(html);
});

router.get('/api/usage', requireAuth, async (req, res) => {
  try {
    const usage = await getUsageSummary(req.tenantId);
    return res.json({ ok: true, usage });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// ==================================================
// SUPER ADMIN BILLING APIS (/api/admin/*)
// ==================================================
const adminRouter = express.Router();
adminRouter.use(requireAuth, requireRole('super_admin'));

adminRouter.get('/billing/overview', async (req, res) => {
  const [bizCnt, subRes, payRes, planDistRes] = await Promise.all([
    db.query('SELECT COUNT(*)::int AS cnt FROM businesses WHERE deleted_at IS NULL'),
    db.query(`SELECT s.status, s.plan_id, s.billing_cycle, p.monthly_price_paise, p.annual_price_paise
              FROM subscriptions s JOIN plans p ON p.id = s.plan_id`),
    db.query(`SELECT status, COUNT(*)::int AS cnt, COALESCE(SUM(total_paise),0)::bigint AS sum_paise FROM payments GROUP BY status`),
    db.query(`SELECT plan_id, COUNT(*)::int AS cnt FROM subscriptions GROUP BY plan_id`)
  ]);

  let mrrPaise = 0;
  const byStatus = { trialing: 0, active: 0, past_due: 0, suspended: 0, canceled: 0, expired: 0 };
  for (const s of subRes.rows) {
    byStatus[s.status] = (byStatus[s.status] || 0) + 1;
    if (s.status === 'active') {
      mrrPaise += s.billing_cycle === 'annual'
        ? Math.round(Number(s.annual_price_paise || 0) / 12)
        : Number(s.monthly_price_paise || 0);
    }
  }
  const payStats = {};
  for (const p of payRes.rows) payStats[p.status] = { count: p.cnt, amountPaise: Number(p.sum_paise) };

  return res.json({
    ok: true,
    overview: {
      totalBusinesses: bizCnt.rows[0]?.cnt || 0,
      subscriptionsByStatus: byStatus,
      activeSubscriptions: byStatus.active || 0,
      trialAccounts: byStatus.trialing || 0,
      expiredSubscriptions: byStatus.expired || 0,
      mrrPaise,
      mrrInr: formatInrFromPaise(mrrPaise),
      pendingPayments: payStats.created?.count || 0,
      failedPayments: payStats.failed?.count || 0,
      paidPayments: payStats.paid?.count || 0,
      totalCollectedPaise: payStats.paid?.amountPaise || 0,
      totalCollectedInr: formatInrFromPaise(payStats.paid?.amountPaise || 0),
      planDistribution: planDistRes.rows
    }
  });
});

adminRouter.get('/plans', async (req, res) => {
  const plans = await listPlans({ publicOnly: false, includeInactive: true });
  return res.json({ ok: true, plans });
});

adminRouter.post('/plans', async (req, res) => {
  try {
    const id = String(req.body?.id || req.body?.slug || makeId('pln')).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ ok: false, error: 'Plan name is required' });

    await db.query(
      `INSERT INTO plans (
         id, slug, name, tagline, monthly_price_paise, annual_price_paise, setup_fee_paise,
         currency, is_custom, is_public, active, sort_order,
         conversation_limit, max_workflows, max_staff_accounts, max_whatsapp_connections, max_locations,
         allow_baileys, allow_cloud_api
       ) VALUES ($1,$1,$2,$3,$4,$5,$6,'INR',$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [
        id, name, String(req.body?.tagline || ''),
        Number(req.body?.monthlyPricePaise || 0),
        Number(req.body?.annualPricePaise || 0),
        Number(req.body?.setupFeePaise || 0),
        !!req.body?.isCustom, req.body?.isPublic !== false, req.body?.active !== false,
        Number(req.body?.sortOrder || 10),
        Number(req.body?.conversationLimit || 500),
        Number(req.body?.maxWorkflows || 3),
        Number(req.body?.maxStaffAccounts || 1),
        Number(req.body?.maxWhatsappConnections || 1),
        Number(req.body?.maxLocations || 1),
        req.body?.allowBaileys !== false,
        req.body?.allowCloudApi !== false
      ]
    );
    const created = await getPlanById(id);
    return res.status(201).json({ ok: true, plan: created });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

adminRouter.patch('/plans/:id', async (req, res) => {
  try {
    const existing = await getPlanById(req.params.id);
    if (!existing) return res.status(404).json({ ok: false, error: 'Plan not found' });
    const b = req.body || {};

    await db.query(
      `UPDATE plans SET
         name = COALESCE($2, name),
         tagline = COALESCE($3, tagline),
         monthly_price_paise = COALESCE($4, monthly_price_paise),
         annual_price_paise = COALESCE($5, annual_price_paise),
         setup_fee_paise = COALESCE($6, setup_fee_paise),
         conversation_limit = COALESCE($7, conversation_limit),
         max_workflows = COALESCE($8, max_workflows),
         max_staff_accounts = COALESCE($9, max_staff_accounts),
         max_whatsapp_connections = COALESCE($10, max_whatsapp_connections),
         max_locations = COALESCE($11, max_locations),
         allow_baileys = COALESCE($12, allow_baileys),
         allow_cloud_api = COALESCE($13, allow_cloud_api),
         active = COALESCE($14, active),
         updated_at = NOW()
       WHERE id = $1`,
      [
        existing.id,
        b.name ?? null, b.tagline ?? null,
        b.monthlyPricePaise ?? null, b.annualPricePaise ?? null, b.setupFeePaise ?? null,
        b.conversationLimit ?? null, b.maxWorkflows ?? null, b.maxStaffAccounts ?? null,
        b.maxWhatsappConnections ?? null, b.maxLocations ?? null,
        b.allowBaileys ?? null, b.allowCloudApi ?? null, b.active ?? null
      ]
    );

    if (b.features && typeof b.features === 'object') {
      for (const [k, v] of Object.entries(b.features)) {
        await db.query(
          `INSERT INTO plan_features (plan_id, feature_key, enabled) VALUES ($1,$2,$3)
           ON CONFLICT (plan_id, feature_key) DO UPDATE SET enabled = EXCLUDED.enabled`,
          [existing.id, k, !!v]
        );
      }
    }

    await repo.writeAuditLog({
      businessId: null, userId: req.auth.userId, userEmail: req.auth.email, userRole: req.auth.role,
      action: 'admin.plan.updated', resourceType: 'plan', resourceId: existing.id, details: b, ipAddress: req.ip
    });

    return res.json({ ok: true, plan: await getPlanById(existing.id) });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

adminRouter.get('/subscriptions', async (req, res) => {
  const r = await db.query(
    `SELECT s.*, b.name AS business_name, b.business_type, p.name AS plan_name
     FROM subscriptions s
     JOIN businesses b ON b.id = s.business_id
     JOIN plans p ON p.id = s.plan_id
     ORDER BY s.updated_at DESC`
  );
  return res.json({ ok: true, subscriptions: r.rows });
});

adminRouter.patch('/subscriptions/:id', async (req, res) => {
  try {
    const r = await db.query('SELECT * FROM subscriptions WHERE id = $1 OR business_id = $1 LIMIT 1', [req.params.id]);
    const sub = r.rows[0];
    if (!sub) return res.status(404).json({ ok: false, error: 'Subscription not found' });
    const b = req.body || {};

    let nextEnd = b.currentPeriodEnd ? new Date(b.currentPeriodEnd) : new Date(sub.current_period_end);
    if (b.extendDays) {
      const baseMs = Math.max(Date.now(), nextEnd.getTime());
      nextEnd = new Date(baseMs + Number(b.extendDays) * 24 * 60 * 60 * 1000);
    }
    const nextStatus = b.status || sub.status;
    const nextPlan = b.planId || sub.plan_id;

    const upd = await db.query(
      `UPDATE subscriptions SET
         plan_id = $2, status = $3, current_period_end = $4,
         setup_fee_waived = COALESCE($5, setup_fee_waived),
         updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [sub.id, nextPlan, nextStatus, nextEnd.toISOString(), b.setupFeeWaived ?? null]
    );
    await db.query(
      `UPDATE businesses SET subscription_plan = $2, subscription_status = $3, subscription_expires_at = $4, updated_at = NOW()
       WHERE id = $1`,
      [sub.business_id, nextPlan, nextStatus, nextEnd.toISOString()]
    );
    await repo.writeAuditLog({
      businessId: sub.business_id, userId: req.auth.userId, userEmail: req.auth.email, userRole: req.auth.role,
      action: 'admin.subscription.updated', resourceType: 'subscription', resourceId: sub.id,
      details: { planId: nextPlan, status: nextStatus, extendDays: b.extendDays || 0 }, ipAddress: req.ip
    });
    return res.json({ ok: true, subscription: upd.rows[0] });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

adminRouter.get('/payments', async (req, res) => {
  const r = await db.query(
    `SELECT p.*, b.name AS business_name
     FROM payments p JOIN businesses b ON b.id = p.business_id
     ORDER BY p.created_at DESC LIMIT 200`
  );
  return res.json({ ok: true, payments: r.rows });
});

adminRouter.post('/payments/:id/settle', async (req, res) => {
  try {
    const pRes = await db.query('SELECT * FROM payments WHERE id = $1 LIMIT 1', [req.params.id]);
    const p = pRes.rows[0];
    if (!p) return res.status(404).json({ ok: false, error: 'Payment not found' });
    const out = await settleCapturedPayment({
      providerOrderId: p.provider_order_id,
      providerPaymentId: req.body?.providerPaymentId || `manual_${Date.now()}`,
      method: req.body?.method || 'manual_upi',
      actorUserId: req.auth.userId
    });
    return res.json(out);
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

adminRouter.post('/payments/:id/refund', async (req, res) => {
  try {
    const updated = await refundPayment({
      paymentId: req.params.id,
      amountPaise: req.body?.amountPaise || null,
      reason: req.body?.reason || 'Admin refund',
      actorUserId: req.auth.userId
    });
    await repo.writeAuditLog({
      businessId: updated.business_id, userId: req.auth.userId, userEmail: req.auth.email, userRole: req.auth.role,
      action: 'admin.payment.refunded', resourceType: 'payment', resourceId: updated.id,
      details: { refundedPaise: updated.refunded_paise, reason: updated.refund_reason }, ipAddress: req.ip
    });
    return res.json({ ok: true, payment: updated });
  } catch (err) {
    return res.status(err.status || 500).json({ ok: false, error: err.message });
  }
});

adminRouter.get('/usage', async (req, res) => {
  const r = await db.query(
    `SELECT u.*, b.name AS business_name, b.subscription_plan
     FROM usage_records u JOIN businesses b ON b.id = u.business_id
     ORDER BY u.period_end DESC, u.conversations_used DESC LIMIT 200`
  );
  return res.json({ ok: true, usageRecords: r.rows });
});

adminRouter.get('/coupons', async (req, res) => {
  const r = await db.query('SELECT * FROM coupons ORDER BY created_at DESC');
  return res.json({ ok: true, coupons: r.rows });
});

adminRouter.post('/coupons', async (req, res) => {
  try {
    const code = String(req.body?.code || '').trim().toUpperCase();
    if (!code) return res.status(400).json({ ok: false, error: 'Coupon code is required' });
    const ins = await db.query(
      `INSERT INTO coupons (id, code, description, discount_type, discount_value, applies_to, max_redemptions, expires_at, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,TRUE) RETURNING *`,
      [
        makeId('cpn'), code, String(req.body?.description || ''),
        req.body?.discountType === 'flat' ? 'flat' : 'percent',
        Number(req.body?.discountValue || 0),
        ['all', 'setup', 'subscription'].includes(req.body?.appliesTo) ? req.body.appliesTo : 'all',
        req.body?.maxRedemptions ? Number(req.body.maxRedemptions) : null,
        req.body?.expiresAt || null
      ]
    );
    return res.status(201).json({ ok: true, coupon: ins.rows[0] });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

adminRouter.get('/billing/settings', async (req, res) => {
  const sysRes = await db.query("SELECT value FROM system_settings WHERE key = 'platform'");
  const p = sysRes.rows[0]?.value || {};
  return res.json({
    ok: true,
    settings: {
      trialDays: Number(p.trialDays || 7),
      graceDays: Number(p.graceDays || 3),
      trialConversationLimit: Number(p.trialConversationLimit || 200),
      taxRatePercent: Number(p.taxRatePercent || 0),
      razorpayKeyId: p.razorpayKeyId || '',
      razorpayKeySecretSet: !!(p.razorpayKeySecret || process.env.RAZORPAY_KEY_SECRET),
      razorpayWebhookSecretSet: !!(p.razorpayWebhookSecret || process.env.RAZORPAY_WEBHOOK_SECRET)
    }
  });
});

adminRouter.put('/billing/settings', async (req, res) => {
  const sysRes = await db.query("SELECT value FROM system_settings WHERE key = 'platform'");
  const cur = sysRes.rows[0]?.value || {};
  const b = req.body || {};
  const next = {
    ...cur,
    trialDays: b.trialDays !== undefined ? Math.max(1, Number(b.trialDays)) : (cur.trialDays || 7),
    graceDays: b.graceDays !== undefined ? Math.max(0, Number(b.graceDays)) : (cur.graceDays || 3),
    trialConversationLimit: b.trialConversationLimit !== undefined ? Math.max(10, Number(b.trialConversationLimit)) : (cur.trialConversationLimit || 200),
    taxRatePercent: b.taxRatePercent !== undefined ? Math.min(50, Math.max(0, Number(b.taxRatePercent))) : Number(cur.taxRatePercent || 0),
    razorpayKeyId: b.razorpayKeyId !== undefined ? String(b.razorpayKeyId).trim() : (cur.razorpayKeyId || ''),
    razorpayKeySecret: b.razorpayKeySecret ? String(b.razorpayKeySecret).trim() : (cur.razorpayKeySecret || ''),
    razorpayWebhookSecret: b.razorpayWebhookSecret ? String(b.razorpayWebhookSecret).trim() : (cur.razorpayWebhookSecret || ''),
    updatedAt: new Date().toISOString()
  };
  await db.query(
    `INSERT INTO system_settings (key, value, updated_at) VALUES ('platform', $1::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [JSON.stringify(next)]
  );
  return res.json({ ok: true, message: 'Billing & gateway settings updated' });
});

router.use('/api/admin', adminRouter);

module.exports = router;
