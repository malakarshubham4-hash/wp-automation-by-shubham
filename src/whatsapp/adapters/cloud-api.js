const crypto = require('crypto');
const env = require('../../config/env');
const db = require('../../db/client');
const { WhatsAppAdapterBase } = require('./base');
const { encryptSecret, decryptSecret } = require('../../utils/crypto-vault');
const { cleanPhone } = require('../../utils/text');

let _cloudFetchOverride = null;

function setCloudApiFetchForTest(fn) {
  _cloudFetchOverride = typeof fn === 'function' ? fn : null;
}

class CloudApiAdapter extends WhatsAppAdapterBase {
  constructor() {
    super('cloud_api');
    this.official = true;
  }

  async getConnectionRow(businessId) {
    const r = await db.query(
      `SELECT * FROM whatsapp_connections WHERE business_id = $1 AND provider = 'cloud_api' LIMIT 1`,
      [businessId]
    );
    return r.rows[0] || null;
  }

  async getStatus(businessId) {
    const row = await this.getConnectionRow(businessId);
    const hasToken = !!row?.access_token_enc;
    return {
      provider: 'cloud_api',
      official: true,
      connection: row?.status || 'disconnected',
      phoneNumber: row?.phone_number || '',
      phoneNumberId: row?.phone_number_id || '',
      wabaId: row?.waba_id || '',
      accessTokenSet: hasToken,
      verifyTokenSet: !!row?.verify_token_enc,
      webhookVerifiedAt: row?.webhook_verified_at || null,
      lastConnectedAt: row?.last_connected_at || null,
      lastError: row?.last_error || null,
      webhookUrlPath: '/api/webhooks/whatsapp'
    };
  }

  async connect(businessId, config = {}) {
    const existing = await this.getConnectionRow(businessId);
    const phoneNumberId = String(config.phoneNumberId || existing?.phone_number_id || '').trim();
    const wabaId = String(config.wabaId || existing?.waba_id || '').trim();
    const phoneNumber = String(config.phoneNumber || existing?.phone_number || '').trim();
    const accessTokenRaw = config.accessToken !== undefined ? String(config.accessToken).trim() : '';
    const verifyTokenRaw = config.verifyToken !== undefined ? String(config.verifyToken).trim() : '';

    if (!phoneNumberId || !wabaId) {
      const err = new Error('Meta Phone Number ID and WhatsApp Business Account (WABA) ID are required');
      err.status = 400;
      throw err;
    }

    const accessTokenEnc = accessTokenRaw
      ? encryptSecret(accessTokenRaw)
      : (existing?.access_token_enc || '');
    const verifyTokenEnc = verifyTokenRaw
      ? encryptSecret(verifyTokenRaw)
      : (existing?.verify_token_enc || encryptSecret(env.META_VERIFY_TOKEN || crypto.randomBytes(16).toString('hex')));

    if (!accessTokenEnc) {
      const err = new Error('Meta Cloud API Access Token is required');
      err.status = 400;
      throw err;
    }

    const id = existing?.id || `wac_${businessId}_cloud_api`;
    await db.query(
      `INSERT INTO whatsapp_connections (
         id, business_id, provider, status, is_primary, phone_number, phone_number_id,
         waba_id, access_token_enc, verify_token_enc, last_connected_at, last_error, updated_at
       ) VALUES ($1,$2,'cloud_api','connected',TRUE,$3,$4,$5,$6,$7,NOW(),NULL,NOW())
       ON CONFLICT (business_id, provider) DO UPDATE SET
         status = 'connected',
         is_primary = TRUE,
         phone_number = EXCLUDED.phone_number,
         phone_number_id = EXCLUDED.phone_number_id,
         waba_id = EXCLUDED.waba_id,
         access_token_enc = EXCLUDED.access_token_enc,
         verify_token_enc = EXCLUDED.verify_token_enc,
         last_connected_at = NOW(),
         last_error = NULL,
         updated_at = NOW()`,
      [id, businessId, phoneNumber, phoneNumberId, wabaId, accessTokenEnc, verifyTokenEnc]
    );
    return this.getStatus(businessId);
  }

  async disconnect(businessId) {
    await db.query(
      `UPDATE whatsapp_connections SET status = 'disconnected', updated_at = NOW()
       WHERE business_id = $1 AND provider = 'cloud_api'`,
      [businessId]
    );
    return this.getStatus(businessId);
  }

  async reconnect(businessId) {
    const row = await this.getConnectionRow(businessId);
    if (!row || !row.phone_number_id || !row.access_token_enc) {
      const err = new Error('Cloud API credentials are not configured yet');
      err.status = 400;
      throw err;
    }
    await db.query(
      `UPDATE whatsapp_connections SET status = 'connected', last_connected_at = NOW(), last_error = NULL, updated_at = NOW()
       WHERE id = $1`,
      [row.id]
    );
    return this.getStatus(businessId);
  }

  async callGraphApi(row, payload) {
    const token = decryptSecret(row.access_token_enc);
    if (!token) throw new Error('Cloud API access token could not be decrypted');
    const url = `https://graph.facebook.com/${env.META_GRAPH_VERSION}/${encodeURIComponent(row.phone_number_id)}/messages`;
    const fetchFn = _cloudFetchOverride || fetch;
    const resp = await fetchFn(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'authorization': `Bearer ${token}`
      },
      body: JSON.stringify(payload)
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const msg = data?.error?.message || `Meta Cloud API error (${resp.status})`;
      await db.query('UPDATE whatsapp_connections SET last_error = $2, updated_at = NOW() WHERE id = $1', [row.id, msg]);
      throw new Error(msg);
    }
    return {
      id: data?.messages?.[0]?.id || '',
      provider: 'cloud_api',
      raw: data
    };
  }

  async sendText(businessId, to, text) {
    const row = await this.getConnectionRow(businessId);
    if (!row || row.status !== 'connected') {
      throw new Error('WhatsApp Cloud API is not connected for this business');
    }
    const phone = cleanPhone(to);
    if (!phone) throw new Error('Valid recipient phone number is required');

    return this.callGraphApi(row, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: phone,
      type: 'text',
      text: { preview_url: false, body: String(text || '') }
    });
  }

  async sendTemplate(businessId, to, templateName, languageCode = 'en_US', components = []) {
    const row = await this.getConnectionRow(businessId);
    if (!row || row.status !== 'connected') {
      throw new Error('WhatsApp Cloud API is not connected for this business');
    }
    const phone = cleanPhone(to);
    if (!phone) throw new Error('Valid recipient phone number is required');

    return this.callGraphApi(row, {
      messaging_product: 'whatsapp',
      to: phone,
      type: 'template',
      template: {
        name: templateName,
        language: { code: languageCode },
        components
      }
    });
  }

  verifyWebhookSignature(rawBody, signatureHeader) {
    if (!env.META_APP_SECRET) return true; // If META_APP_SECRET is not set, rely on verify token
    if (!signatureHeader || !String(signatureHeader).startsWith('sha256=')) return false;
    const expected = 'sha256=' + crypto.createHmac('sha256', env.META_APP_SECRET).update(rawBody).digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(String(signatureHeader), 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
}

module.exports = { CloudApiAdapter, setCloudApiFetchForTest };
