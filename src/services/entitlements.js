const db = require('../db/client');
const { DEFAULT_TRIAL_CONVERSATION_LIMIT, formatInrFromPaise } = require('../config/plans');

async function getPlatformBillingSettings() {
  const r = await db.query("SELECT value FROM system_settings WHERE key = 'platform'").catch(() => ({ rows: [] }));
  const v = r.rows[0]?.value || {};
  return {
    trialDays: Number(v.trialDays || 7),
    graceDays: Number(v.graceDays || 3),
    trialConversationLimit: Number(v.trialConversationLimit || DEFAULT_TRIAL_CONVERSATION_LIMIT),
    taxRatePercent: Number(v.taxRatePercent !== undefined ? v.taxRatePercent : (process.env.GST_RATE_PERCENT || 0)),
    currency: 'INR'
  };
}

function hydratePlanRow(row, featureRows = []) {
  if (!row) return null;
  const features = {};
  for (const f of featureRows) {
    if (f.plan_id === row.id) features[f.feature_key] = !!f.enabled;
  }
  return {
    ...row,
    monthlyPriceInr: formatInrFromPaise(row.monthly_price_paise),
    annualPriceInr: formatInrFromPaise(row.annual_price_paise),
    setupFeeInr: formatInrFromPaise(row.setup_fee_paise),
    features
  };
}

async function listPlans({ publicOnly = false, includeInactive = false } = {}) {
  const conds = [];
  if (publicOnly) conds.push('is_public = TRUE');
  if (!includeInactive) conds.push('active = TRUE');
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const [pRes, fRes] = await Promise.all([
    db.query(`SELECT * FROM plans ${where} ORDER BY sort_order ASC, monthly_price_paise ASC`),
    db.query('SELECT plan_id, feature_key, enabled FROM plan_features')
  ]);
  return pRes.rows.map(r => hydratePlanRow(r, fRes.rows));
}

async function getPlanById(planId) {
  if (!planId) return null;
  const [pRes, fRes] = await Promise.all([
    db.query('SELECT * FROM plans WHERE id = $1 OR slug = $1 LIMIT 1', [String(planId)]),
    db.query('SELECT plan_id, feature_key, enabled FROM plan_features WHERE plan_id = $1', [String(planId)])
  ]);
  if (!pRes.rows.length) return null;
  return hydratePlanRow(pRes.rows[0], fRes.rows);
}

/**
 * Resolves the effective plan & entitlements for a business.
 * Rules:
 * - Trialing businesses get GROWTH-level features with configurable trial conversation limit.
 * - Both Baileys & Cloud API are enabled on Starter, Growth, Business, and Enterprise.
 */
async function getBusinessEntitlements(businessId) {
  if (!businessId) return null;
  const subRes = await db.query('SELECT * FROM subscriptions WHERE business_id = $1 LIMIT 1', [businessId]);
  const sub = subRes.rows[0] || null;

  let planId = sub?.plan_id || null;
  if (!planId) {
    // Backward compatibility for legacy businesses created before migration 007
    const bizRes = await db.query('SELECT subscription_plan FROM businesses WHERE id = $1', [businessId]);
    const legacy = String(bizRes.rows[0]?.subscription_plan || 'starter').toLowerCase();
    planId = ['starter', 'growth', 'business', 'enterprise'].includes(legacy)
      ? legacy
      : (legacy === 'pro' ? 'growth' : 'starter');
  }

  // Trialing gives Growth-level feature access per spec!
  const effectivePlanId = sub?.status === 'trialing' ? 'growth' : planId;
  const [plan, billingCfg] = await Promise.all([
    getPlanById(effectivePlanId).then(p => p || getPlanById('starter')),
    getPlatformBillingSettings()
  ]);

  const effectiveStatus = sub?.status || 'active';
  const automationAllowed = ['trialing', 'active', 'past_due'].includes(effectiveStatus)
    || (effectiveStatus === 'canceled' && sub?.current_period_end && new Date(sub.current_period_end).getTime() > Date.now());

  const conversationLimit = effectiveStatus === 'trialing'
    ? Number(sub?.trial_conversation_limit || billingCfg.trialConversationLimit || 200)
    : Number(plan?.conversation_limit || 500);

  return {
    businessId,
    subscription: sub,
    subscriptionStatus: effectiveStatus,
    planId,
    effectivePlanId: plan?.id || effectivePlanId,
    planName: plan?.name || effectivePlanId,
    automationAllowed: !!automationAllowed,
    humanInboxAllowed: true, // Always allow human inbox & billing access
    conversationLimit,
    maxWorkflows: Number(plan?.max_workflows || 3),
    maxStaffAccounts: Number(plan?.max_staff_accounts || 1),
    maxWhatsappConnections: Number(plan?.max_whatsapp_connections || 1),
    maxLocations: Number(plan?.max_locations || 1),
    allowBaileys: plan ? !!plan.allow_baileys : true,
    allowCloudApi: plan ? !!plan.allow_cloud_api : true,
    features: plan?.features || {}
  };
}

function requireFeature(featureKey) {
  return async (req, res, next) => {
    try {
      if (req.auth?.role === 'super_admin') return next();
      const ent = await getBusinessEntitlements(req.tenantId);
      if (!ent || !ent.features?.[featureKey]) {
        return res.status(403).json({
          ok: false,
          code: 'FEATURE_UPGRADE_REQUIRED',
          feature: featureKey,
          plan: ent?.planId || 'starter',
          error: `This feature (${featureKey}) requires a higher ReplySetu plan. Please upgrade in Billing.`
        });
      }
      req.entitlements = ent;
      return next();
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  };
}

module.exports = {
  getPlatformBillingSettings,
  listPlans,
  getPlanById,
  getBusinessEntitlements,
  requireFeature
};
