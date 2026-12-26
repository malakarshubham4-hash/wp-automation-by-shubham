/**
 * Provider-independent WhatsApp Adapter contract.
 * Both BaileysAdapter and CloudApiAdapter implement this interface so the
 * automation engine never depends directly on Baileys or Meta Graph APIs.
 */
class WhatsAppAdapterBase {
  constructor(provider) {
    this.provider = provider;
  }

  async getStatus(_businessId) {
    throw new Error(`${this.provider}: getStatus not implemented`);
  }

  async connect(_businessId, _config = {}) {
    throw new Error(`${this.provider}: connect not implemented`);
  }

  async disconnect(_businessId) {
    throw new Error(`${this.provider}: disconnect not implemented`);
  }

  async reconnect(_businessId, _opts = {}) {
    throw new Error(`${this.provider}: reconnect not implemented`);
  }

  async sendText(_businessId, _to, _text, _opts = {}) {
    throw new Error(`${this.provider}: sendText not implemented`);
  }

  async sendTemplate(_businessId, _to, _templateName, _languageCode, _components = []) {
    throw new Error(`${this.provider}: sendTemplate not implemented`);
  }
}

module.exports = { WhatsAppAdapterBase };
