const { WhatsAppAdapterBase } = require('./base');
const waManager = require('../manager');

const BAILEYS_RISK_NOTICE =
  'Baileys is an unofficial WhatsApp Web automation library (not approved by Meta). Session disconnects or account restrictions can occur if WhatsApp detects automated behavior or spam. For production commercial compliance, Official WhatsApp Cloud API is recommended.';

class BaileysAdapter extends WhatsAppAdapterBase {
  constructor() {
    super('baileys');
    this.official = false;
  }

  async getStatus(businessId) {
    const status = waManager.getPublicStatus(businessId);
    return {
      provider: 'baileys',
      official: false,
      connection: status.connection,
      phoneNumber: status.phoneNumber || '',
      qrAvailable: status.qrAvailable,
      qrUpdatedAt: status.qrUpdatedAt,
      lastConnectedAt: status.lastConnectedAt,
      lastError: status.lastError,
      reconnectAttempts: status.reconnectAttempts,
      healthLogs: status.healthLogs || [],
      riskNotice: BAILEYS_RISK_NOTICE
    };
  }

  async connect(businessId) {
    return waManager.reconnect(businessId, 'reconnect');
  }

  async disconnect(businessId) {
    return waManager.logout(businessId);
  }

  async reconnect(businessId, opts = {}) {
    return waManager.reconnect(businessId, opts.mode || 'reconnect');
  }

  async sendText(businessId, to, text, opts = {}) {
    return waManager.sendText(businessId, to, text, opts);
  }

  async sendTemplate(businessId, to, templateName, _languageCode, _components = [], fallbackText = '') {
    // Baileys does not support Meta-approved HSM templates natively; send formatted plain text if provided
    return waManager.sendText(businessId, to, fallbackText || `[Template: ${templateName}]`, { senderType: 'bot' });
  }
}

module.exports = { BaileysAdapter, BAILEYS_RISK_NOTICE };
