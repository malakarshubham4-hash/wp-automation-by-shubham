const db = require('../db/client');
const { BaileysAdapter, BAILEYS_RISK_NOTICE } = require('./adapters/baileys');
const { CloudApiAdapter } = require('./adapters/cloud-api');
const { getBusinessEntitlements } = require('../services/entitlements');

const adapters = {
  baileys: new BaileysAdapter(),
  cloud_api: new CloudApiAdapter()
};

function getAdapter(provider = 'baileys') {
  return adapters[provider] || adapters.baileys;
}

async function getPrimaryProvider(businessId) {
  const r = await db.query(
    `SELECT provider FROM whatsapp_connections WHERE business_id = $1 AND is_primary = TRUE LIMIT 1`,
    [businessId]
  );
  return r.rows[0]?.provider || 'baileys';
}

async function listConnections(businessId) {
  const [primaryProvider, baileysStatus, cloudStatus, entitlements] = await Promise.all([
    getPrimaryProvider(businessId),
    adapters.baileys.getStatus(businessId),
    adapters.cloud_api.getStatus(businessId),
    getBusinessEntitlements(businessId)
  ]);

  return {
    businessId,
    primaryProvider,
    maxConnections: entitlements?.maxWhatsappConnections || 1,
    allowBaileys: entitlements ? !!entitlements.allowBaileys : true,
    allowCloudApi: entitlements ? !!entitlements.allowCloudApi : true,
    connections: [
      { ...baileysStatus, isPrimary: primaryProvider === 'baileys' },
      { ...cloudStatus, isPrimary: primaryProvider === 'cloud_api' }
    ],
    comparison: {
      baileys: {
        name: 'Baileys (QR Connection)',
        official: false,
        setupDifficulty: 'Easy (Scan QR)',
        riskNotice: BAILEYS_RISK_NOTICE
      },
      cloud_api: {
        name: 'Official WhatsApp Cloud API (Meta)',
        official: true,
        setupDifficulty: 'Requires Meta Business App & Token',
        riskNotice: 'Official Meta API. Requires approved templates outside 24h customer care window and Meta billing.'
      }
    }
  };
}

/**
 * Connects or switches active provider cleanly.
 * Rules:
 * - Never silently migrate between Baileys and Cloud API!
 * - Switching provider requires explicit authorizeSwitch: true.
 */
async function connectProvider({ businessId, provider, config = {}, authorizeSwitch = false, acknowledgeBaileysRisk = false }) {
  if (!['baileys', 'cloud_api'].includes(provider)) {
    const err = new Error('Invalid provider. Choose "baileys" or "cloud_api".');
    err.status = 400;
    throw err;
  }

  const entitlements = await getBusinessEntitlements(businessId);
  if (provider === 'baileys' && !entitlements.allowBaileys) {
    const err = new Error('Baileys connection is not enabled on your plan.');
    err.status = 403;
    throw err;
  }
  if (provider === 'cloud_api' && !entitlements.allowCloudApi) {
    const err = new Error('Official WhatsApp Cloud API is not enabled on your plan.');
    err.status = 403;
    throw err;
  }

  const currentPrimary = await getPrimaryProvider(businessId);
  if (currentPrimary && currentPrimary !== provider && !authorizeSwitch) {
    const err = new Error(`Switching from "${currentPrimary}" to "${provider}" requires explicit authorization (authorizeSwitch: true).`);
    err.status = 409;
    err.code = 'PROVIDER_SWITCH_CONFIRMATION_REQUIRED';
    throw err;
  }

  if (provider === 'baileys' && acknowledgeBaileysRisk) {
    await db.query(
      `INSERT INTO whatsapp_connections (id, business_id, provider, status, is_primary, risk_acknowledged_at)
       VALUES ($1,$2,'baileys','disconnected',TRUE,NOW())
       ON CONFLICT (business_id, provider) DO UPDATE SET risk_acknowledged_at = NOW(), updated_at = NOW()`,
      [`wac_${businessId}_baileys`, businessId]
    );
  }

  // Safely disconnect the previous provider when explicitly switching
  if (currentPrimary && currentPrimary !== provider) {
    try { await adapters[currentPrimary].disconnect(businessId); } catch (_) {}
  }

  await db.query(
    `UPDATE whatsapp_connections SET is_primary = (provider = $2), updated_at = NOW() WHERE business_id = $1`,
    [businessId, provider]
  );

  // Ensure row exists for chosen provider
  await db.query(
    `INSERT INTO whatsapp_connections (id, business_id, provider, status, is_primary)
     VALUES ($1,$2,$3,'disconnected',TRUE)
     ON CONFLICT (business_id, provider) DO UPDATE SET is_primary = TRUE, updated_at = NOW()`,
    [`wac_${businessId}_${provider}`, businessId, provider]
  );

  const result = await adapters[provider].connect(businessId, config);
  return { provider, primaryProvider: provider, status: result };
}

async function disconnectProvider(businessId, provider = null) {
  const target = provider || await getPrimaryProvider(businessId);
  if (!adapters[target]) throw new Error('Unknown provider');
  const status = await adapters[target].disconnect(businessId);
  await db.query(
    `UPDATE whatsapp_connections SET status = 'disconnected', updated_at = NOW() WHERE business_id = $1 AND provider = $2`,
    [businessId, target]
  );
  return { provider: target, status };
}

async function reconnectProvider(businessId, provider = null, opts = {}) {
  const target = provider || await getPrimaryProvider(businessId);
  if (!adapters[target]) throw new Error('Unknown provider');
  const status = await adapters[target].reconnect(businessId, opts);
  return { provider: target, status };
}

async function sendTextUnified(businessId, to, text, opts = {}) {
  const provider = opts.provider || await getPrimaryProvider(businessId);
  return getAdapter(provider).sendText(businessId, to, text, opts);
}

async function sendTemplateUnified(businessId, to, templateName, languageCode, components, fallbackText = '') {
  const provider = await getPrimaryProvider(businessId);
  return getAdapter(provider).sendTemplate(businessId, to, templateName, languageCode, components, fallbackText);
}

module.exports = {
  adapters,
  getAdapter,
  getPrimaryProvider,
  listConnections,
  connectProvider,
  disconnectProvider,
  reconnectProvider,
  sendTextUnified,
  sendTemplateUnified
};
