const db = require('../db/client');
const repo = require('../db/repositories');
const { makeId } = require('../utils/text');
const { getPlanById, getPlatformBillingSettings, getBusinessEntitlements } = require('./entitlements');

async function recordSubEvent(tx, { subscriptionId, businessId, eventType, fromStatus, toStatus, fromPlanId, toPlanId, actorUserId = null, details = {} }) {
  await tx.query(
    `INSERT INTO subscription_events (
       id, subscription_id, business_id, event_type, from_status, to_status,
       from_plan_id, to_plan_id, actor_user_id, details
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)`,
    [makeId('sev'), subscriptionId || null, businessId, eventType, fromStatus || null, toStatus || null, fromPlanId || null, toPlanId || null, actorUserId || null, JSON.stringify(details || {})]
  );
}

async function syncBusinessColumns(tx, businessId, planId, status, periodEnd) {
  await tx.query(
    `UPDATE businesses SET
       subscription_plan = $2,
       subscription_status = $3,
       subscription_expires_at = $4,
       updated_at = NOW()
     WHERE id = $1`,
    [businessId, planId, status, periodEnd || null]
  );
}

async function getSubscription(businessId) {
  const r = await db.query('SELECT * FROM subscriptions WHERE business_id = $1 LIMIT 1', [businessId]);
  const sub = r.rows[0] || null;
  const entitlements = await getBusinessEntitlements(businessId);
  const plan = await getPlanById(entitlements.planId);
  return { subscription: sub, plan, entitlements };
}

/**
 * Starts a 7-day free trial (Growth-level features) with one-trial-per-business enforcement.
 */
async function startTrial({ businessId, actorUserId = null, planId = 'growth' }) {
  const existing = await db.query('SELECT * FROM subscriptions WHERE business_id = $1 LIMIT 1', [businessId]);
  if (existing.rows.length) {
    const cur = existing.rows[0];
    if (cur.trial_started_at) {
      const err = new Error('Free trial has already been used for this business. Please select a paid plan.');
      err.status = 409;
      throw err;
    }
    if (cur.status === 'active') {
      const err = new Error('Business already has an active paid subscription.');
      err.status = 409;
      throw err;
    }
  }

  const billingCfg = await getPlatformBillingSettings();
  const trialDays = billingCfg.trialDays || 7;
  const trialConvLimit = billingCfg.trialConversationLimit || 200;
  const now = new Date();
  const ends = new Date(now.getTime() + trialDays * 24 * 60 * 60 * 1000);
  const targetPlan = (await getPlanById(planId)) ? planId : 'growth';

  return db.withTransaction(async tx => {
    const subId = existing.rows[0]?.id || makeId('sub');
    let row;
    if (existing.rows.length) {
      const u = await tx.query(
        `UPDATE subscriptions SET
           plan_id = $2, status = 'trialing', billing_cycle = 'monthly',
           trial_started_at = $3, trial_ends_at = $4,
           current_period_start = $3, current_period_end = $4,
           trial_conversation_limit = $5, grace_ends_at = NULL,
           cancel_at_period_end = FALSE, canceled_at = NULL, suspended_at = NULL,
           updated_at = NOW()
         WHERE id = $1 RETURNING *`,
        [subId, targetPlan, now.toISOString(), ends.toISOString(), trialConvLimit]
      );
      row = u.rows[0];
    } else {
      const i = await tx.query(
        `INSERT INTO subscriptions (
           id, business_id, plan_id, status, billing_cycle,
           trial_started_at, trial_ends_at, current_period_start, current_period_end,
           trial_conversation_limit, setup_fee_paid
         ) VALUES ($1,$2,$3,'trialing','monthly',$4,$5,$4,$5,$6,FALSE)
         RETURNING *`,
        [subId, businessId, targetPlan, now.toISOString(), ends.toISOString(), trialConvLimit]
      );
      row = i.rows[0];
    }

    await syncBusinessColumns(tx, businessId, targetPlan, 'trialing', ends.toISOString());
    await recordSubEvent(tx, {
      subscriptionId: row.id,
      businessId,
      eventType: 'trial_started',
      fromStatus: existing.rows[0]?.status || null,
      toStatus: 'trialing',
      fromPlanId: existing.rows[0]?.plan_id || null,
      toPlanId: targetPlan,
      actorUserId,
      details: { trialDays, trialConversationLimit: trialConvLimit }
    });
    return row;
  });
}

async function activatePaidSubscription({ businessId, planId, billingCycle = 'monthly', provider = 'razorpay', providerSubscriptionId = null, providerCustomerId = null, setupPaid = false, actorUserId = null, periodDays = null }) {
  const days = periodDays || (billingCycle === 'annual' ? 365 : 30);
  const now = new Date();
  const existingRes = await db.query('SELECT * FROM subscriptions WHERE business_id = $1 LIMIT 1', [businessId]);
  const cur = existingRes.rows[0] || null;

  // Extend from current period end if renewing while still active in future
  const baseMs = (cur && cur.status === 'active' && cur.current_period_end && new Date(cur.current_period_end).getTime() > now.getTime() && cur.plan_id === planId)
    ? new Date(cur.current_period_end).getTime()
    : now.getTime();
  const periodEnd = new Date(baseMs + days * 24 * 60 * 60 * 1000);

  return db.withTransaction(async tx => {
    const subId = cur?.id || makeId('sub');
    const setupFlag = !!(cur?.setup_fee_paid || setupPaid);
    let row;
    if (cur) {
      const u = await tx.query(
        `UPDATE subscriptions SET
           plan_id = $2, status = 'active', billing_cycle = $3,
           provider = $4,
           provider_subscription_id = COALESCE($5, provider_subscription_id),
           provider_customer_id = COALESCE($6, provider_customer_id),
           current_period_start = $7, current_period_end = $8,
           grace_ends_at = NULL, cancel_at_period_end = FALSE, canceled_at = NULL, suspended_at = NULL,
           setup_fee_paid = $9, updated_at = NOW()
         WHERE id = $1 RETURNING *`,
        [subId, planId, billingCycle, provider, providerSubscriptionId, providerCustomerId, now.toISOString(), periodEnd.toISOString(), setupFlag]
      );
      row = u.rows[0];
    } else {
      const i = await tx.query(
        `INSERT INTO subscriptions (
           id, business_id, plan_id, status, billing_cycle, provider,
           provider_subscription_id, provider_customer_id,
           current_period_start, current_period_end, setup_fee_paid
         ) VALUES ($1,$2,$3,'active',$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [subId, businessId, planId, billingCycle, provider, providerSubscriptionId, providerCustomerId, now.toISOString(), periodEnd.toISOString(), setupFlag]
      );
      row = i.rows[0];
    }

    await syncBusinessColumns(tx, businessId, planId, 'active', periodEnd.toISOString());
    await recordSubEvent(tx, {
      subscriptionId: row.id,
      businessId,
      eventType: cur ? (cur.plan_id !== planId ? 'plan_changed' : 'renewed') : 'activated',
      fromStatus: cur?.status || null,
      toStatus: 'active',
      fromPlanId: cur?.plan_id || null,
      toPlanId: planId,
      actorUserId,
      details: { billingCycle, periodEnd: periodEnd.toISOString(), setupPaid }
    });
    return row;
  });
}

async function markPastDue({ businessId, reason = 'Payment failed', actorUserId = null }) {
  const billingCfg = await getPlatformBillingSettings();
  const graceDays = billingCfg.graceDays || 3;
  const graceEnds = new Date(Date.now() + graceDays * 24 * 60 * 60 * 1000);

  return db.withTransaction(async tx => {
    const curRes = await tx.query('SELECT * FROM subscriptions WHERE business_id = $1 LIMIT 1', [businessId]);
    const cur = curRes.rows[0];
    if (!cur) return null;
    const u = await tx.query(
      `UPDATE subscriptions SET status = 'past_due', grace_ends_at = $2, updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [cur.id, graceEnds.toISOString()]
    );
    await syncBusinessColumns(tx, businessId, cur.plan_id, 'past_due', cur.current_period_end);
    await recordSubEvent(tx, {
      subscriptionId: cur.id,
      businessId,
      eventType: 'past_due',
      fromStatus: cur.status,
      toStatus: 'past_due',
      fromPlanId: cur.plan_id,
      toPlanId: cur.plan_id,
      actorUserId,
      details: { reason, graceDays, graceEnds: graceEnds.toISOString() }
    });
    return u.rows[0];
  });
}

async function cancelSubscription({ businessId, actorUserId = null, immediate = false, reason = '' }) {
  return db.withTransaction(async tx => {
    const curRes = await tx.query('SELECT * FROM subscriptions WHERE business_id = $1 LIMIT 1', [businessId]);
    const cur = curRes.rows[0];
    if (!cur) {
      const err = new Error('No active subscription found');
      err.status = 404;
      throw err;
    }
    const nextStatus = immediate ? 'canceled' : (cur.status === 'trialing' ? 'canceled' : cur.status);
    const u = await tx.query(
      `UPDATE subscriptions SET
         status = $2,
         cancel_at_period_end = $3,
         canceled_at = NOW(),
         updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [cur.id, nextStatus, !immediate]
    );
    await syncBusinessColumns(tx, businessId, cur.plan_id, nextStatus, cur.current_period_end);
    await recordSubEvent(tx, {
      subscriptionId: cur.id,
      businessId,
      eventType: immediate ? 'canceled_immediate' : 'cancel_scheduled',
      fromStatus: cur.status,
      toStatus: nextStatus,
      fromPlanId: cur.plan_id,
      toPlanId: cur.plan_id,
      actorUserId,
      details: { reason }
    });
    return u.rows[0];
  });
}

/**
 * Scheduled lifecycle sweep:
 * - Expires ended trials (trialing + trial_ends_at <= now -> expired)
 * - Suspends past_due past grace_ends_at -> suspended
 * - Cancels or expires active subscriptions past current_period_end
 */
async function runSubscriptionLifecyclePass() {
  const summary = { expiredTrials: 0, suspendedPastDue: 0, expiredActive: 0 };
  const nowIso = new Date().toISOString();

  // 1. Ended trials -> expired
  const trials = await db.query(
    `SELECT * FROM subscriptions WHERE status = 'trialing' AND trial_ends_at IS NOT NULL AND trial_ends_at <= $1`,
    [nowIso]
  );
  for (const s of trials.rows) {
    await db.withTransaction(async tx => {
      await tx.query("UPDATE subscriptions SET status = 'expired', updated_at = NOW() WHERE id = $1", [s.id]);
      await syncBusinessColumns(tx, s.business_id, s.plan_id, 'expired', s.trial_ends_at);
      await recordSubEvent(tx, {
        subscriptionId: s.id,
        businessId: s.business_id,
        eventType: 'trial_expired',
        fromStatus: 'trialing',
        toStatus: 'expired',
        fromPlanId: s.plan_id,
        toPlanId: s.plan_id
      });
    });
    summary.expiredTrials++;
  }

  // 2. Past due past grace period -> suspended
  const pastDues = await db.query(
    `SELECT * FROM subscriptions WHERE status = 'past_due' AND grace_ends_at IS NOT NULL AND grace_ends_at <= $1`,
    [nowIso]
  );
  for (const s of pastDues.rows) {
    await db.withTransaction(async tx => {
      await tx.query("UPDATE subscriptions SET status = 'suspended', suspended_at = NOW(), updated_at = NOW() WHERE id = $1", [s.id]);
      await syncBusinessColumns(tx, s.business_id, s.plan_id, 'suspended', s.current_period_end);
      await recordSubEvent(tx, {
        subscriptionId: s.id,
        businessId: s.business_id,
        eventType: 'grace_expired_suspended',
        fromStatus: 'past_due',
        toStatus: 'suspended',
        fromPlanId: s.plan_id,
        toPlanId: s.plan_id
      });
    });
    summary.suspendedPastDue++;
  }

  // 3. Active ended periods (cancel_at_period_end -> canceled, else -> expired)
  const ended = await db.query(
    `SELECT * FROM subscriptions WHERE status = 'active' AND current_period_end IS NOT NULL AND current_period_end <= $1`,
    [nowIso]
  );
  for (const s of ended.rows) {
    const nextStatus = s.cancel_at_period_end ? 'canceled' : 'expired';
    await db.withTransaction(async tx => {
      await tx.query('UPDATE subscriptions SET status = $2, updated_at = NOW() WHERE id = $1', [s.id, nextStatus]);
      await syncBusinessColumns(tx, s.business_id, s.plan_id, nextStatus, s.current_period_end);
      await recordSubEvent(tx, {
        subscriptionId: s.id,
        businessId: s.business_id,
        eventType: nextStatus === 'canceled' ? 'period_ended_canceled' : 'period_expired',
        fromStatus: 'active',
        toStatus: nextStatus,
        fromPlanId: s.plan_id,
        toPlanId: s.plan_id
      });
    });
    summary.expiredActive++;
  }

  return summary;
}

module.exports = {
  recordSubEvent,
  syncBusinessColumns,
  getSubscription,
  startTrial,
  activatePaidSubscription,
  markPastDue,
  cancelSubscription,
  runSubscriptionLifecyclePass
};
