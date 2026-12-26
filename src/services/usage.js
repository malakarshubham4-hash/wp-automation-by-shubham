const db = require('../db/client');
const { makeId } = require('../utils/text');
const { getBusinessEntitlements } = require('./entitlements');

function get24hWindowBucket(date = new Date()) {
  return date.toISOString().slice(0, 10); // UTC YYYY-MM-DD 24h automation window
}

async function getOrCreateCurrentUsageRecord(businessId) {
  const ent = await getBusinessEntitlements(businessId);
  const sub = ent?.subscription;

  const periodStart = sub?.current_period_start
    ? new Date(sub.current_period_start)
    : new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
  const periodEnd = sub?.current_period_end
    ? new Date(sub.current_period_end)
    : new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1));
  const limit = Number(ent?.conversationLimit || 500);

  const existing = await db.query(
    `SELECT * FROM usage_records WHERE business_id = $1 AND period_start = $2 LIMIT 1`,
    [businessId, periodStart.toISOString()]
  );
  if (existing.rows.length) {
    const row = existing.rows[0];
    if (Number(row.conversation_limit) !== limit) {
      const upd = await db.query(
        'UPDATE usage_records SET conversation_limit = $2, updated_at = NOW() WHERE id = $1 RETURNING *',
        [row.id, limit]
      );
      return { record: upd.rows[0], entitlements: ent };
    }
    return { record: row, entitlements: ent };
  }

  const id = makeId('usg');
  const ins = await db.query(
    `INSERT INTO usage_records (id, business_id, subscription_id, period_start, period_end, conversations_used, conversation_limit)
     VALUES ($1,$2,$3,$4,$5,0,$6)
     ON CONFLICT (business_id, period_start) DO UPDATE SET conversation_limit = EXCLUDED.conversation_limit
     RETURNING *`,
    [id, businessId, sub?.id || null, periodStart.toISOString(), periodEnd.toISOString(), limit]
  );
  return { record: ins.rows[0], entitlements: ent };
}

/**
 * Checks if automated outbound messaging is allowed for a business + customer right now.
 * Rules:
 * - If subscription is suspended/expired (not automationAllowed), returns allowed: false.
 * - If customer already counted in current 24h window, allowed: true (no double charge!).
 * - If >= 100% quota used, returns allowed: false (human inbox stays open!).
 */
async function checkAutomationQuota(businessId, customerKey = '', now = new Date()) {
  const { record, entitlements } = await getOrCreateCurrentUsageRecord(businessId);
  if (!entitlements.automationAllowed) {
    return {
      allowed: false,
      reason: 'SUBSCRIPTION_INACTIVE',
      status: entitlements.subscriptionStatus,
      used: record.conversations_used,
      limit: record.conversation_limit,
      percent: record.conversation_limit > 0 ? Math.min(100, Math.round((record.conversations_used / record.conversation_limit) * 100)) : 100
    };
  }

  const cleanCustomer = String(customerKey || '').trim().toLowerCase();
  const windowBucket = get24hWindowBucket(now);
  if (cleanCustomer) {
    const already = await db.query(
      'SELECT id FROM usage_events WHERE business_id = $1 AND customer_key = $2 AND window_bucket = $3 LIMIT 1',
      [businessId, cleanCustomer, windowBucket]
    );
    if (already.rows.length) {
      return {
        allowed: true,
        alreadyCounted: true,
        used: record.conversations_used,
        limit: record.conversation_limit,
        percent: record.conversation_limit > 0 ? Math.min(100, Math.round((record.conversations_used / record.conversation_limit) * 100)) : 0
      };
    }
  }

  const used = Number(record.conversations_used || 0);
  const limit = Number(record.conversation_limit || 500);
  const pct = limit > 0 ? Math.round((used / limit) * 100) : 100;

  if (used >= limit) {
    if (!record.paused_100_at) {
      await db.query('UPDATE usage_records SET paused_100_at = NOW(), updated_at = NOW() WHERE id = $1', [record.id]);
    }
    return {
      allowed: false,
      reason: 'QUOTA_EXCEEDED',
      used,
      limit,
      percent: 100,
      remaining: 0
    };
  }

  return {
    allowed: true,
    alreadyCounted: false,
    used,
    limit,
    percent: pct,
    warning80: pct >= 80,
    remaining: Math.max(0, limit - used)
  };
}

/**
 * Records 1 automated conversation per unique customer per 24h window.
 * Idempotent on (business_id, customer_key, window_bucket) AND external_message_id.
 * Staff/human-only replies must NEVER call this.
 */
async function recordAutomatedConversation({ businessId, customerKey, externalMessageId = null, channel = 'baileys', now = new Date() }) {
  const cleanCustomer = String(customerKey || '').trim().toLowerCase();
  if (!businessId || !cleanCustomer) return { counted: false };
  const windowBucket = get24hWindowBucket(now);
  const { record } = await getOrCreateCurrentUsageRecord(businessId);

  return db.withTransaction(async tx => {
    const extId = externalMessageId ? String(externalMessageId).trim() : null;
    const ins = await tx.query(
      `INSERT INTO usage_events (id, business_id, usage_record_id, customer_key, window_bucket, external_message_id, channel)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (business_id, customer_key, window_bucket) DO NOTHING
       RETURNING id`,
      [makeId('uev'), businessId, record.id, cleanCustomer, windowBucket, extId, channel]
    );
    if (!ins.rows.length) {
      return { counted: false, reason: 'duplicate_window' };
    }

    const upd = await tx.query(
      `UPDATE usage_records SET
         conversations_used = conversations_used + 1,
         warned_80_at = CASE WHEN warned_80_at IS NULL AND (conversations_used + 1) >= (conversation_limit * 0.8) THEN NOW() ELSE warned_80_at END,
         paused_100_at = CASE WHEN paused_100_at IS NULL AND (conversations_used + 1) >= conversation_limit THEN NOW() ELSE paused_100_at END,
         updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [record.id]
    );
    const updated = upd.rows[0];
    return {
      counted: true,
      used: updated.conversations_used,
      limit: updated.conversation_limit,
      remaining: Math.max(0, updated.conversation_limit - updated.conversations_used),
      warned80: !!updated.warned_80_at,
      paused100: !!updated.paused_100_at
    };
  });
}

async function getUsageSummary(businessId) {
  const { record, entitlements } = await getOrCreateCurrentUsageRecord(businessId);
  const used = Number(record.conversations_used || 0);
  const limit = Number(record.conversation_limit || 500);
  const percent = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return {
    businessId,
    planId: entitlements.planId,
    planName: entitlements.planName,
    subscriptionStatus: entitlements.subscriptionStatus,
    automationAllowed: entitlements.automationAllowed,
    periodStart: record.period_start,
    periodEnd: record.period_end,
    conversationsUsed: used,
    conversationLimit: limit,
    remainingConversations: Math.max(0, limit - used),
    percentUsed: percent,
    warning80: percent >= 80 && percent < 100,
    limitReached: percent >= 100,
    warned80At: record.warned_80_at,
    paused100At: record.paused_100_at
  };
}

module.exports = {
  get24hWindowBucket,
  getOrCreateCurrentUsageRecord,
  checkAutomationQuota,
  recordAutomatedConversation,
  getUsageSummary
};
