const express = require('express');
const env = require('../config/env');
const db = require('../db/client');
const repo = require('../db/repositories');
const { decryptSecret } = require('../utils/crypto-vault');
const { CloudApiAdapter, resolveMetaPlatformConfig } = require('../whatsapp/adapters/cloud-api');
const { processCustomerMessage } = require('../automation/engine');
const { sendTextUnified } = require('../whatsapp/connection-manager');

const router = express.Router();
const cloudAdapter = new CloudApiAdapter();

/**
 * Meta WhatsApp Cloud API Webhook Verification (GET /api/webhooks/whatsapp)
 */
router.get('/api/webhooks/whatsapp', async (req, res) => {
  const mode = req.query['hub.mode'];
  const token = String(req.query['hub.verify_token'] || '');
  const challenge = String(req.query['hub.challenge'] || '');

  if (mode !== 'subscribe' || !token) {
    return res.status(403).send('Forbidden');
  }

  // Match dashboard-saved or env META_VERIFY_TOKEN (both accepted if both set) or per-tenant encrypted verify token
  const metaCfg = await resolveMetaPlatformConfig();
  const matchedGlobal = (metaCfg.verifyTokensAccepted || (metaCfg.verifyToken ? [metaCfg.verifyToken] : []))
    .some(expected => expected && expected === token);
  if (matchedGlobal) {
    return res.status(200).send(challenge);
  }

  const rows = await db.query(
    `SELECT id, verify_token_enc FROM whatsapp_connections WHERE provider = 'cloud_api' AND verify_token_enc <> ''`
  ).catch(() => ({ rows: [] }));
  for (const r of rows.rows) {
    if (decryptSecret(r.verify_token_enc) === token) {
      await db.query('UPDATE whatsapp_connections SET webhook_verified_at = NOW() WHERE id = $1', [r.id]).catch(() => {});
      return res.status(200).send(challenge);
    }
  }
  return res.status(403).send('Invalid verify token');
});

/**
 * Meta WhatsApp Cloud API Inbound Messages & Status Updates (POST /api/webhooks/whatsapp)
 */
router.post('/api/webhooks/whatsapp', async (req, res) => {
  try {
    const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));
    const sig = req.headers['x-hub-signature-256'];
    if (!(await cloudAdapter.verifyWebhookSignatureAsync(rawBody, sig))) {
      return res.status(401).json({ ok: false, error: 'Invalid Meta webhook signature' });
    }

    const entries = Array.isArray(req.body?.entry) ? req.body.entry : [];
    const results = [];

    for (const entry of entries) {
      const changes = Array.isArray(entry?.changes) ? entry.changes : [];
      for (const ch of changes) {
        const value = ch?.value || {};
        const phoneNumberId = String(value?.metadata?.phone_number_id || '').trim();
        if (!phoneNumberId) continue;

        const connRes = await db.query(
          `SELECT business_id FROM whatsapp_connections
           WHERE provider = 'cloud_api' AND phone_number_id = $1 LIMIT 1`,
          [phoneNumberId]
        );
        const businessId = connRes.rows[0]?.business_id;
        if (!businessId) {
          console.warn('[WA_CLOUD_WEBHOOK] No business linked for phone_number_id:', phoneNumberId);
          continue;
        }

        // 1. Handle delivery status updates
        const statuses = Array.isArray(value?.statuses) ? value.statuses : [];
        for (const st of statuses) {
          if (st?.id && st?.status) {
            await db.query(
              `UPDATE messages SET delivery_status = $3 WHERE business_id = $1 AND external_id = $2`,
              [businessId, String(st.id), String(st.status)]
            ).catch(() => {});
          }
        }

        // 2. Handle incoming customer messages (deduplicated by external_id)
        const messages = Array.isArray(value?.messages) ? value.messages : [];
        for (const msg of messages) {
          const from = String(msg?.from || '').replace(/\D/g, '');
          const extId = String(msg?.id || '');
          const text = msg?.text?.body || msg?.button?.text || msg?.interactive?.button_reply?.title || msg?.interactive?.list_reply?.title || '';
          if (!from || !text) continue;

          const jid = `${from}@s.whatsapp.net`;
          const inserted = await repo.recordMessage(businessId, {
            externalId: extId,
            jid,
            phone: from,
            direction: 'inbound',
            fromMe: false,
            senderType: 'customer',
            text,
            msgType: msg?.type || 'text',
            deliveryStatus: 'received'
          });
          if (!inserted?.inserted) continue;

          try {
            const outcome = await processCustomerMessage(
              businessId,
              jid,
              { text, externalId: extId, fromPhone: from, channel: 'cloud_api' },
              (bId, to, replyText, opts) => sendTextUnified(bId, to, replyText, { ...opts, provider: 'cloud_api' })
            );
            console.log('[WA_CLOUD_INBOUND]', { businessId, phoneNumberId, from, status: outcome?.status });
            if (outcome?.status === 'subscription_inactive_paused' || outcome?.status === 'quota_exceeded_paused') {
              await db.query(
                `UPDATE whatsapp_connections SET last_error = $2, updated_at = NOW() WHERE business_id = $1 AND provider = 'cloud_api'`,
                [businessId, `Auto-reply paused: ${outcome.status}`]
              ).catch(() => {});
            }
            results.push({ businessId, extId, status: outcome?.status || 'processed' });
          } catch (procErr) {
            console.error('[WA_CLOUD_REPLY_ERR]', { businessId, from, error: procErr.message });
            await db.query(
              `UPDATE whatsapp_connections SET last_error = $2, updated_at = NOW() WHERE business_id = $1 AND provider = 'cloud_api'`,
              [businessId, procErr.message]
            ).catch(() => {});
            results.push({ businessId, extId, status: 'error', error: procErr.message });
          }
        }
      }
    }

    return res.status(200).json({ ok: true, processed: results.length });
  } catch (err) {
    console.error('[WA_CLOUD_WEBHOOK_ERR]', err.message);
    return res.status(500).json({ ok: false, error: err.message });
  }
});

module.exports = router;
