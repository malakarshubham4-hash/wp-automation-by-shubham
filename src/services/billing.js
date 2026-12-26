const crypto = require('crypto');
const env = require('../config/env');
const db = require('../db/client');
const { makeId } = require('../utils/text');
const { formatInrFromPaise } = require('../config/plans');
const { getPlanById, getPlatformBillingSettings } = require('./entitlements');
const { activatePaidSubscription, markPastDue } = require('./subscriptions');

let _razorpayOrderOverride = null;

function setRazorpayOrderCreatorForTest(fn) {
  _razorpayOrderOverride = typeof fn === 'function' ? fn : null;
}

async function resolveRazorpayConfig() {
  const sysRes = await db.query("SELECT value FROM system_settings WHERE key = 'platform'").catch(() => ({ rows: [] }));
  const p = sysRes.rows[0]?.value || {};
  const keyId = String(env.RAZORPAY_KEY_ID || p.razorpayKeyId || '').trim();
  const keySecret = String(env.RAZORPAY_KEY_SECRET || p.razorpayKeySecret || '').trim();
  const webhookSecret = String(env.RAZORPAY_WEBHOOK_SECRET || p.razorpayWebhookSecret || '').trim();
  return {
    keyId,
    keySecret,
    webhookSecret,
    configured: !!(keyId && keySecret)
  };
}

async function calculateCheckoutBreakdown({ businessId, planId, billingCycle = 'monthly', couponCode = '' }) {
  const plan = await getPlanById(planId);
  if (!plan || !plan.active) {
    const err = new Error('Selected plan not found or inactive');
    err.status = 404;
    throw err;
  }
  if (plan.is_custom) {
    const err = new Error('Enterprise plan uses custom pricing. Contact ReplySetu sales.');
    err.status = 400;
    throw err;
  }

  const cycle = billingCycle === 'annual' ? 'annual' : 'monthly';
  const subscriptionAmountPaise = cycle === 'annual'
    ? Number(plan.annual_price_paise || plan.monthly_price_paise * 10)
    : Number(plan.monthly_price_paise || 0);

  // Critical Rule: Setup fee charged ONLY ONCE on first paid activation (never on renewals!)
  const subRes = await db.query('SELECT setup_fee_paid, setup_fee_waived FROM subscriptions WHERE business_id = $1 LIMIT 1', [businessId]);
  const paidSetupCheck = await db.query("SELECT id FROM setup_charges WHERE business_id = $1 AND status = 'paid' LIMIT 1", [businessId]);
  const setupAlreadyPaid = !!(subRes.rows[0]?.setup_fee_paid || subRes.rows[0]?.setup_fee_waived || paidSetupCheck.rows.length);
  const setupFeePaise = setupAlreadyPaid ? 0 : Number(plan.setup_fee_paise || 0);

  let discountPaise = 0;
  let appliedCoupon = null;
  const cleanCode = String(couponCode || '').trim().toUpperCase();
  if (cleanCode) {
    const cRes = await db.query(
      `SELECT * FROM coupons WHERE UPPER(code) = $1 AND active = TRUE
       AND (expires_at IS NULL OR expires_at > NOW()) LIMIT 1`,
      [cleanCode]
    );
    const coupon = cRes.rows[0];
    if (coupon && (!coupon.max_redemptions || coupon.redeemed_count < coupon.max_redemptions)) {
      const baseForDiscount = coupon.applies_to === 'setup'
        ? setupFeePaise
        : (coupon.applies_to === 'subscription' ? subscriptionAmountPaise : (subscriptionAmountPaise + setupFeePaise));
      if (coupon.discount_type === 'percent') {
        discountPaise = Math.round((baseForDiscount * Math.min(100, Math.max(0, Number(coupon.discount_value || 0)))) / 100);
      } else {
        discountPaise = Math.min(baseForDiscount, Math.max(0, Number(coupon.discount_value || 0)));
      }
      appliedCoupon = coupon.code;
    }
  }

  const billingCfg = await getPlatformBillingSettings();
  const taxRatePercent = Number(billingCfg.taxRatePercent || 0);
  const taxableSubtotalPaise = Math.max(0, subscriptionAmountPaise + setupFeePaise - discountPaise);
  const taxPaise = Math.round((taxableSubtotalPaise * taxRatePercent) / 100);
  const totalPaise = taxableSubtotalPaise + taxPaise;

  return {
    plan,
    billingCycle: cycle,
    subscriptionAmountPaise,
    setupFeePaise,
    setupAlreadyPaid,
    discountPaise,
    couponCode: appliedCoupon || '',
    taxRatePercent,
    taxPaise,
    totalPaise,
    currency: plan.currency || 'INR',
    formatted: {
      subscription: formatInrFromPaise(subscriptionAmountPaise),
      setupFee: formatInrFromPaise(setupFeePaise),
      discount: formatInrFromPaise(discountPaise),
      tax: formatInrFromPaise(taxPaise),
      total: formatInrFromPaise(totalPaise)
    }
  };
}

async function createCheckoutOrder({ businessId, planId, billingCycle = 'monthly', couponCode = '', idempotencyKey = null }) {
  if (idempotencyKey) {
    const dup = await db.query('SELECT * FROM payments WHERE idempotency_key = $1 AND business_id = $2 LIMIT 1', [idempotencyKey, businessId]);
    if (dup.rows.length) return { payment: dup.rows[0], reused: true };
  }

  const breakdown = await calculateCheckoutBreakdown({ businessId, planId, billingCycle, couponCode });
  const rzp = await resolveRazorpayConfig();
  const paymentId = makeId('pay');

  let providerOrderId = `order_manual_${paymentId}`;
  let gatewayMode = 'manual';

  if (_razorpayOrderOverride) {
    const o = await _razorpayOrderOverride({ amount: breakdown.totalPaise, currency: breakdown.currency, receipt: paymentId });
    providerOrderId = o.id;
    gatewayMode = 'razorpay';
  } else if (rzp.configured) {
    const auth = Buffer.from(`${rzp.keyId}:${rzp.keySecret}`).toString('base64');
    const resp = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'authorization': `Basic ${auth}`
      },
      body: JSON.stringify({
        amount: breakdown.totalPaise,
        currency: breakdown.currency,
        receipt: paymentId,
        notes: {
          business_id: businessId,
          plan_id: breakdown.plan.id,
          billing_cycle: breakdown.billingCycle,
          setup_fee_paise: String(breakdown.setupFeePaise)
        }
      })
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      throw new Error(`Razorpay order creation failed (${resp.status}): ${txt.slice(0, 200)}`);
    }
    const order = await resp.json();
    providerOrderId = order.id;
    gatewayMode = 'razorpay';
  }

  const ins = await db.query(
    `INSERT INTO payments (
       id, business_id, plan_id, billing_cycle, payment_type, provider,
       provider_order_id, subscription_amount_paise, setup_fee_paise, discount_paise,
       tax_paise, total_paise, currency, coupon_code, status, idempotency_key, metadata
     ) VALUES ($1,$2,$3,$4,$5,'razorpay',$6,$7,$8,$9,$10,$11,$12,$13,'created',$14,$15::jsonb)
     RETURNING *`,
    [
      paymentId,
      businessId,
      breakdown.plan.id,
      breakdown.billingCycle,
      breakdown.setupFeePaise > 0 ? 'initial_with_setup' : 'renewal',
      providerOrderId,
      breakdown.subscriptionAmountPaise,
      breakdown.setupFeePaise,
      breakdown.discountPaise,
      breakdown.taxPaise,
      breakdown.totalPaise,
      breakdown.currency,
      breakdown.couponCode,
      idempotencyKey || null,
      JSON.stringify({ taxRatePercent: breakdown.taxRatePercent, gatewayMode })
    ]
  );

  return {
    payment: ins.rows[0],
    breakdown,
    gateway: {
      provider: 'razorpay',
      mode: gatewayMode,
      keyId: rzp.configured ? rzp.keyId : '',
      orderId: providerOrderId
    }
  };
}

function verifyRazorpayWebhookSignature(rawBody, signature, secret) {
  if (!secret || !signature) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(signature), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function generateInvoiceForPayment(tx, payment, planName) {
  const existing = await tx.query('SELECT * FROM invoices WHERE payment_id = $1 LIMIT 1', [payment.id]);
  if (existing.rows.length) return existing.rows[0];

  const invNum = `RS-${new Date().getUTCFullYear()}-${String(Date.now()).slice(-6)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
  const items = [
    {
      description: `${planName || payment.plan_id} Plan (${payment.billing_cycle})`,
      amountPaise: Number(payment.subscription_amount_paise || 0)
    }
  ];
  if (Number(payment.setup_fee_paise || 0) > 0) {
    items.push({
      description: 'One-Time Setup & Onboarding Fee',
      amountPaise: Number(payment.setup_fee_paise)
    });
  }
  const subtotal = Number(payment.subscription_amount_paise || 0) + Number(payment.setup_fee_paise || 0);
  const taxRate = Number(payment.metadata?.taxRatePercent || 0);

  const ins = await tx.query(
    `INSERT INTO invoices (
       id, invoice_number, business_id, payment_id, subscription_id, plan_name,
       line_items, subtotal_paise, discount_paise, tax_rate_percent, tax_paise, total_paise,
       currency, status, issued_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,$13,'paid',NOW())
     RETURNING *`,
    [
      makeId('inv'), invNum, payment.business_id, payment.id, payment.subscription_id || null,
      planName || payment.plan_id, JSON.stringify(items), subtotal,
      Number(payment.discount_paise || 0), taxRate, Number(payment.tax_paise || 0),
      Number(payment.total_paise || 0), payment.currency || 'INR'
    ]
  );
  return ins.rows[0];
}

/**
 * Processes a verified payment capture (idempotent!).
 * Browser redirect alone NEVER calls this — only verified signed webhook or Super Admin manual settlement!
 */
async function settleCapturedPayment({ providerOrderId, providerPaymentId, method = '', signature = '', actorUserId = null }) {
  const payRes = await db.query(
    'SELECT * FROM payments WHERE provider_order_id = $1 OR provider_payment_id = $2 LIMIT 1',
    [providerOrderId || '', providerPaymentId || '']
  );
  const payment = payRes.rows[0];
  if (!payment) {
    return { ok: false, reason: 'payment_not_found' };
  }
  if (payment.status === 'paid') {
    return { ok: true, idempotent: true, payment };
  }

  const plan = await getPlanById(payment.plan_id);
  const sub = await activatePaidSubscription({
    businessId: payment.business_id,
    planId: payment.plan_id,
    billingCycle: payment.billing_cycle,
    provider: payment.provider,
    setupPaid: Number(payment.setup_fee_paise || 0) > 0,
    actorUserId
  });

  const result = await db.withTransaction(async tx => {
    const upd = await tx.query(
      `UPDATE payments SET
         status = 'paid',
         subscription_id = $2,
         provider_payment_id = COALESCE($3, provider_payment_id),
         provider_signature = COALESCE(NULLIF($4, ''), provider_signature),
         method = COALESCE(NULLIF($5, ''), method),
         paid_at = NOW(),
         updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [payment.id, sub.id, providerPaymentId || null, signature || '', method || '']
    );
    const paidPay = upd.rows[0];

    if (Number(paidPay.setup_fee_paise || 0) > 0) {
      await tx.query(
        `INSERT INTO setup_charges (id, business_id, subscription_id, plan_id, amount_paise, tax_paise, total_paise, status, payment_id, paid_at)
         VALUES ($1,$2,$3,$4,$5,0,$5,'paid',$6,NOW())
         ON CONFLICT DO NOTHING`,
        [makeId('set'), paidPay.business_id, sub.id, paidPay.plan_id, Number(paidPay.setup_fee_paise), paidPay.id]
      );
    }

    if (paidPay.coupon_code) {
      await tx.query('UPDATE coupons SET redeemed_count = redeemed_count + 1, updated_at = NOW() WHERE UPPER(code) = UPPER($1)', [paidPay.coupon_code]);
    }

    const invoice = await generateInvoiceForPayment(tx, paidPay, plan?.name);
    return { payment: paidPay, invoice, subscription: sub };
  });

  return { ok: true, idempotent: false, ...result };
}

async function processPaymentWebhook({ eventId, eventType, rawBody, signature, payload }) {
  const rzp = await resolveRazorpayConfig();
  const sigValid = verifyRazorpayWebhookSignature(rawBody, signature, rzp.webhookSecret);

  if (!rzp.webhookSecret) {
    return { status: 503, body: { ok: false, error: 'Payment webhook secret is not configured' } };
  }
  if (!sigValid) {
    // Store rejected attempts under a distinct key so a forged event_id can NEVER poison
    // the idempotency slot of a subsequent genuine signed webhook!
    await db.query(
      `INSERT INTO payment_webhooks (id, provider, event_id, event_type, signature_valid, payload, status, error_message)
       VALUES ($1,'razorpay',$2,$3,FALSE,$4::jsonb,'rejected','Invalid signature')
       ON CONFLICT (provider, event_id) DO NOTHING`,
      [makeId('whk'), `rejected_${String(eventId || 'unknown')}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, String(eventType || ''), JSON.stringify(payload || {})]
    );
    return { status: 401, body: { ok: false, error: 'Invalid webhook signature' } };
  }

  // Webhook idempotency check
  const insWh = await db.query(
    `INSERT INTO payment_webhooks (id, provider, event_id, event_type, signature_valid, payload, status)
     VALUES ($1,'razorpay',$2,$3,TRUE,$4::jsonb,'processing')
     ON CONFLICT (provider, event_id) DO NOTHING
     RETURNING id`,
    [makeId('whk'), String(eventId), String(eventType || ''), JSON.stringify(payload || {})]
  );
  if (!insWh.rows.length) {
    return { status: 200, body: { ok: true, duplicate: true } };
  }

  try {
    const entity = payload?.payload?.payment?.entity || payload?.payload?.order?.entity || {};
    if (eventType === 'payment.captured' || eventType === 'order.paid') {
      await settleCapturedPayment({
        providerOrderId: entity.order_id || entity.id,
        providerPaymentId: entity.id || null,
        method: entity.method || '',
        signature: String(signature || '')
      });
    } else if (eventType === 'payment.failed') {
      const orderId = entity.order_id;
      const pRes = await db.query('SELECT * FROM payments WHERE provider_order_id = $1 LIMIT 1', [orderId || '']);
      if (pRes.rows[0]) {
        await db.query("UPDATE payments SET status = 'failed', updated_at = NOW() WHERE id = $1", [pRes.rows[0].id]);
        await markPastDue({ businessId: pRes.rows[0].business_id, reason: entity.error_description || 'Payment failed' });
      }
    }

    await db.query(
      "UPDATE payment_webhooks SET status = 'processed', processed_at = NOW() WHERE id = $1",
      [insWh.rows[0].id]
    );
    return { status: 200, body: { ok: true } };
  } catch (err) {
    await db.query(
      "UPDATE payment_webhooks SET status = 'failed', error_message = $2 WHERE id = $1",
      [insWh.rows[0].id, err.message]
    );
    return { status: 500, body: { ok: false, error: err.message } };
  }
}

async function refundPayment({ paymentId, amountPaise = null, reason = '', actorUserId = null }) {
  const res = await db.query('SELECT * FROM payments WHERE id = $1 LIMIT 1', [paymentId]);
  const p = res.rows[0];
  if (!p) {
    const err = new Error('Payment not found');
    err.status = 404;
    throw err;
  }
  if (p.status !== 'paid' && p.status !== 'partially_refunded') {
    const err = new Error('Only paid payments can be refunded');
    err.status = 400;
    throw err;
  }
  const refundAmt = amountPaise ? Math.min(Number(amountPaise), Number(p.total_paise) - Number(p.refunded_paise || 0)) : (Number(p.total_paise) - Number(p.refunded_paise || 0));
  if (refundAmt <= 0) {
    const err = new Error('Payment has already been fully refunded');
    err.status = 400;
    throw err;
  }
  const totalRefunded = Number(p.refunded_paise || 0) + refundAmt;
  const nextStatus = totalRefunded >= Number(p.total_paise) ? 'refunded' : 'partially_refunded';

  const upd = await db.query(
    `UPDATE payments SET
       refunded_paise = $2, status = $3, refund_reason = $4, refunded_at = NOW(), updated_at = NOW()
     WHERE id = $1 RETURNING *`,
    [p.id, totalRefunded, nextStatus, String(reason || '').trim()]
  );
  return upd.rows[0];
}

module.exports = {
  setRazorpayOrderCreatorForTest,
  resolveRazorpayConfig,
  calculateCheckoutBreakdown,
  createCheckoutOrder,
  verifyRazorpayWebhookSignature,
  settleCapturedPayment,
  processPaymentWebhook,
  refundPayment
};
