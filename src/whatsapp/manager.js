const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const P = require('pino');
const QRCode = require('qrcode');
const {
  default: makeWASocket,
  DisconnectReason,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore
} = require('@whiskeysockets/baileys');
const env = require('../config/env');
const db = require('../db/client');
const repo = require('../db/repositories');
const queue = require('./queue');
const {
  nowISO,
  normalizeJid,
  cleanPhone,
  shouldIgnoreJid,
  extractMessageText,
  detectReplyLanguage,
  normalizeText,
  isGreeting
} = require('../utils/text');

class WhatsAppManager {
  constructor() {
    this.tenants = new Map(); // businessId -> state
    this.onInboundMessage = null;
    this.lastOutboundByKey = new Map();
    this.healthTimer = null;
  }

  setInboundHandler(handlerFn) {
    this.onInboundMessage = handlerFn;
    queue.setHandler(handlerFn);
  }

  getAuthDir(businessId) {
    const safeId = String(businessId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(env.AUTH_DIR, safeId);
  }

  getTenantState(businessId) {
    if (!this.tenants.has(businessId)) {
      this.tenants.set(businessId, {
        businessId,
        sock: null,
        connection: process.env.SKIP_WA_START === '1' ? 'disabled-for-test' : 'disconnected',
        qrRaw: null,
        qrDataUrl: null,
        qrUpdatedAt: null,
        lastError: null,
        lastConnectedAt: null,
        phoneNumber: '',
        reconnectAttempts: 0,
        reconnectTimer: null,
        startingPromise: null,
        healthLogs: []
      });
    }
    return this.tenants.get(businessId);
  }

  makeBaileysLogger(businessId, stateObj) {
    const level = process.env.LOG_LEVEL || 'warn';
    const mgr = this;
    const stream = {
      write(chunk) {
        try {
          const line = JSON.parse(String(chunk));
          const msg = line.msg || line.err?.message || '';
          if (!msg || /Closing open session/i.test(msg)) return;
          const lvl = (line.level >= 50) ? 'error' : 'warn';
          const detail = line.error?.message || line.error || line.err?.message || line.err || '';
          const fullMsg = detail ? `${msg} (${typeof detail === 'string' ? detail : JSON.stringify(detail)})` : msg;
          mgr.appendHealthLog(stateObj, lvl, `Baileys: ${String(fullMsg).slice(0, 220)}`);
          console.warn(`[WA:${businessId}:${lvl}]`, fullMsg);
        } catch (_) {}
      }
    };
    return P({ level }, stream);
  }

  appendHealthLog(state, level, message) {
    state.healthLogs = [
      { ts: nowISO(), level, message },
      ...(state.healthLogs || [])
    ].slice(0, 30);
  }

  async persistSessionState(businessId) {
    const s = this.getTenantState(businessId);
    try {
      await db.query(
        `INSERT INTO whatsapp_sessions (
          business_id, connection_status, phone_number, qr_updated_at,
          last_connected_at, last_error, reconnect_attempts, health_logs, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,NOW())
        ON CONFLICT (business_id) DO UPDATE SET
          connection_status = EXCLUDED.connection_status,
          phone_number = EXCLUDED.phone_number,
          qr_updated_at = EXCLUDED.qr_updated_at,
          last_connected_at = EXCLUDED.last_connected_at,
          last_error = EXCLUDED.last_error,
          reconnect_attempts = EXCLUDED.reconnect_attempts,
          health_logs = EXCLUDED.health_logs,
          updated_at = NOW()`,
        [
          businessId,
          s.connection,
          s.phoneNumber || '',
          s.qrUpdatedAt || null,
          s.lastConnectedAt || null,
          s.lastError || null,
          s.reconnectAttempts || 0,
          JSON.stringify(s.healthLogs || [])
        ]
      );
    } catch (_) {}
  }

  async clearAuthState(businessId) {
    const dir = this.getAuthDir(businessId);
    try {
      await fsp.rm(dir, { recursive: true, force: true });
      await fsp.mkdir(dir, { recursive: true });
    } catch (e) {
      const s = this.getTenantState(businessId);
      s.lastError = 'clearAuthState: ' + e.message;
    }
  }

  async teardownSocket(businessId, logout = false) {
    const s = this.getTenantState(businessId);
    clearTimeout(s.reconnectTimer);
    s.reconnectTimer = null;
    if (s.sock) {
      const oldSock = s.sock;
      s.sock = null;
      try { oldSock.ev?.removeAllListeners?.(); } catch (_) {}
      if (logout) {
        try { await oldSock.logout(); } catch (_) {}
      }
      try { await oldSock.ws?.close?.(); } catch (_) {}
      try { await oldSock.end?.(new Error('socket closed')); } catch (_) {}
    }
  }

  async startBusiness(businessId) {
    if (process.env.SKIP_WA_START === '1') {
      const s = this.getTenantState(businessId);
      s.connection = 'disabled-for-test';
      return s;
    }

    const s = this.getTenantState(businessId);
    // Single-socket lock: prevent duplicate concurrent socket startups
    if (s.startingPromise) return s.startingPromise;

    s.startingPromise = (async () => {
      try {
        await this.teardownSocket(businessId, false);
        const authDir = this.getAuthDir(businessId);
        fs.mkdirSync(authDir, { recursive: true });

        // Migrate legacy root auth folder for 'default' business if present and target empty
        if (businessId === 'default') {
          const legacyAuth = path.join(env.LEGACY_DATA_DIR, 'auth');
          if (fs.existsSync(legacyAuth) && fs.readdirSync(authDir).length === 0) {
            for (const f of fs.readdirSync(legacyAuth)) {
              fs.copyFileSync(path.join(legacyAuth, f), path.join(authDir, f));
            }
          }
        }

        s.connection = 'starting';
        this.appendHealthLog(s, 'info', 'Starting Baileys socket');
        await this.persistSessionState(businessId);

        const { state, saveCreds } = await useMultiFileAuthState(authDir);
        const verRes = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));
        const baileysLogger = this.makeBaileysLogger(businessId, s);
        const retryMap = new Map();
        const msgRetryCounterCache = {
          get: k => retryMap.get(k),
          set: (k, v) => { retryMap.set(k, v); if (retryMap.size > 2000) retryMap.delete(retryMap.keys().next().value); },
          del: k => retryMap.delete(k),
          flushAll: () => retryMap.clear()
        };

        const sock = makeWASocket({
          ...(verRes?.version ? { version: verRes.version } : {}),
          auth: {
            creds: state.creds,
            keys: makeCacheableSignalKeyStore(state.keys, baileysLogger)
          },
          msgRetryCounterCache,
          shouldIgnoreJid: jid => shouldIgnoreJid(jid),
          printQRInTerminal: false,
          syncFullHistory: false,
          markOnlineOnConnect: true,
          connectTimeoutMs: 60000,
          defaultQueryTimeoutMs: 60000,
          keepAliveIntervalMs: 25000,
          browser: [env.APP_NAME, 'Chrome', '2.0.0'],
          logger: baileysLogger,
          getMessage: async key => {
            try {
              if (!key?.id) return undefined;
              const r = await db.query(
                'SELECT text FROM messages WHERE business_id = $1 AND external_id = $2 LIMIT 1',
                [businessId, key.id]
              );
              const txt = r.rows[0]?.text;
              return txt ? { conversation: txt } : undefined;
            } catch (_) {
              return undefined;
            }
          }
        });
        s.sock = sock;

        sock.ev.on('creds.update', saveCreds);

        sock.ev.on('connection.update', async ({ connection: connState, lastDisconnect, qr }) => {
          if (s.sock !== sock) return; // Ignore stale socket events

          if (qr) {
            s.qrRaw = qr;
            s.qrDataUrl = await QRCode.toDataURL(qr, { width: 460, margin: 2, errorCorrectionLevel: 'M' });
            s.qrUpdatedAt = nowISO();
            s.connection = 'qr';
            this.appendHealthLog(s, 'info', 'New QR generated');
            await this.persistSessionState(businessId);
          }

          if (connState) s.connection = connState;

          if (connState === 'open') {
            s.qrRaw = null;
            s.qrDataUrl = null;
            s.lastError = null;
            s.reconnectAttempts = 0;
            s.lastConnectedAt = nowISO();
            s.phoneNumber = cleanPhone(sock.user?.id || '');
            this.appendHealthLog(s, 'info', `Connected as ${s.phoneNumber || 'WhatsApp'}`);

            // Warn if another active tenant on this server uses the exact same phone number
            if (s.phoneNumber) {
              for (const [otherBizId, otherState] of this.tenants.entries()) {
                if (otherBizId !== businessId && otherState.connection === 'open' && otherState.phoneNumber === s.phoneNumber) {
                  this.appendHealthLog(
                    s,
                    'warn',
                    `Same WhatsApp number ${s.phoneNumber} is also linked to another business (${otherBizId}); incoming messages will hit both bots.`
                  );
                }
              }
            }
            await this.persistSessionState(businessId);
          }

          if (connState === 'close') {
            const code = lastDisconnect?.error?.output?.statusCode;
            const errMsg = lastDisconnect?.error?.message || String(lastDisconnect?.error || 'Disconnected');
            s.lastError = errMsg;
            s.sock = null;
            this.appendHealthLog(s, 'warn', `Disconnected (code ${code || 'unknown'}): ${errMsg}`);

            const isLoggedOut = code === DisconnectReason.loggedOut;
            if (isLoggedOut) {
              s.connection = 'logged_out';
              await this.clearAuthState(businessId);
              await this.persistSessionState(businessId);
            } else {
              s.reconnectAttempts = (s.reconnectAttempts || 0) + 1;
              const backoffMs = Math.min(60000, 2000 * Math.pow(2, Math.min(s.reconnectAttempts - 1, 5)));
              s.connection = 'reconnecting';
              await this.persistSessionState(businessId);
              clearTimeout(s.reconnectTimer);
              s.reconnectTimer = setTimeout(() => {
                this.startBusiness(businessId).catch(err => {
                  s.lastError = err.message;
                  this.appendHealthLog(s, 'error', 'Reconnect failed: ' + err.message);
                });
              }, backoffMs);
            }
          }
        });

        sock.ev.on('messages.upsert', async ({ messages, type }) => {
          if (s.sock !== sock) return;
          for (const m of messages || []) {
            await this.handleRawUpsertMessage(businessId, m, { upsertType: type || 'notify' }).catch(err => {
              s.lastError = err.message;
              this.appendHealthLog(s, 'error', 'Inbound processing error: ' + err.message);
            });
          }
        });

        return s;
      } finally {
        s.startingPromise = null;
      }
    })();

    return s.startingPromise;
  }

  /**
   * Processes a Baileys message object (also directly testable without live WA socket).
   */
  async handleRawUpsertMessage(businessId, m, meta = {}) {
    const remoteJid = m?.key?.remoteJid;
    // STRICT GROUP / STATUS / NEWSLETTER / BROADCAST BLOCKING
    if (!remoteJid || shouldIgnoreJid(remoteJid)) {
      return { ignored: true, reason: 'ignored_jid' };
    }

    const upsertType = meta?.upsertType || 'notify';
    const s = this.getTenantState(businessId);

    const text = extractMessageText(m);
    if (!text) {
      return { ignored: true, reason: 'empty_text' };
    }

    // Only process live incoming 'notify' messages; skip Baileys offline history sync ('append')
    if (upsertType !== 'notify') {
      this.appendHealthLog(s, 'info', `Skipped ${upsertType} sync message from ${remoteJid}`);
      return { ignored: true, reason: 'history_sync' };
    }

    const fromMe = !!m.key?.fromMe;
    const externalId = m.key?.id || null;
    const altPhone = m?.key?.remoteJidAlt ? cleanPhone(m.key.remoteJidAlt) : '';
    const resolvedPhone = cleanPhone(remoteJid) || altPhone;

    if (externalId && queue.isDuplicateInMemory(businessId, externalId)) {
      return { ignored: true, reason: 'duplicate_memory' };
    }

    // Record message idempotently in PostgreSQL (deduplicates across restarts)
    const msgInsert = await repo.recordMessage(businessId, {
      externalId,
      jid: remoteJid,
      phone: resolvedPhone,
      fromMe,
      direction: fromMe ? 'outbound' : 'inbound',
      senderType: fromMe ? 'staff' : 'customer',
      text,
      msgType: 'text',
      deliveryStatus: 'received'
    });

    if (!msgInsert.inserted) {
      return { ignored: true, reason: 'duplicate_db' };
    }

    const existingRes = await db.query('SELECT * FROM contacts WHERE business_id = $1 AND jid = $2', [businessId, remoteJid]);
    const existingContact = existingRes.rows[0];
    const biz = await repo.getBusinessById(businessId);
    const defaultLang = biz?.business_type === 'restaurant' ? 'hinglish' : 'english';
    const detectedLanguage = fromMe ? null : detectReplyLanguage(text);
    const preferredLanguage = detectedLanguage || existingContact?.preferred_language || defaultLang;

    const contact = await repo.upsertContact(businessId, remoteJid, {
      phone: resolvedPhone,
      lastMessage: text,
      lastDirection: fromMe ? 'outbound' : 'inbound',
      lastInboundAt: fromMe ? existingContact?.last_inbound_at : nowISO(),
      preferredLanguage
    });

    await repo.upsertConversation(businessId, remoteJid, {
      contactId: contact.id,
      touchLastMessage: true
    });

    if (fromMe) {
      this.appendHealthLog(s, 'info', `Skipped auto-reply for outgoing/self message (fromMe=true) to ${remoteJid}`);
      return { ignored: false, outboundLogged: true };
    }

    const normalized = normalizeText(text);
    const conv = await repo.getConversation(businessId, remoteJid);
    const hasActiveFlow = !!conv?.flow_id || !!conv?.awaiting_confirmation;
    const allowedShort =
      hasActiveFlow ||
      isGreeting(normalized) ||
      ['book', 'appointment', 'demo', 'property', 'support', 'order', 'menu', 'yes', 'no', 'haan', 'nahi'].includes(normalized) ||
      /^\d+$/.test(normalized);

    if (normalized.length < 1 || (normalized.length < 2 && !allowedShort)) {
      return { ignored: true, reason: 'too_short' };
    }

    await queue.dispatchInboundMessage(businessId, remoteJid, {
      text,
      externalId,
      contactId: contact.id,
      preferredLanguage
    });

    return { ignored: false, queued: true };
  }

  canSendWithoutThrottle(businessId, jid, message, minGapMs = 250) {
    const key = `${businessId}::${jid}`;
    const nowMs = Date.now();
    const prev = this.lastOutboundByKey.get(key);
    if (prev && nowMs - prev.ts < minGapMs && prev.text === String(message)) {
      return false;
    }
    this.lastOutboundByKey.set(key, { ts: nowMs, text: String(message) });
    return true;
  }

  /**
   * Sends a WhatsApp text message for a specific business.
   * Always returns { ok, id, to } (fixing the old undefined return bug).
   * In test mode or custom mock transport, supports pluggable transport cleanly.
   */
  async sendText(businessId, to, message, options = {}) {
    const target = normalizeJid(to);
    const body = String(message || '').trim();
    if (!body) throw new Error('Message text is required');

    if (!options.bypassThrottle && !this.canSendWithoutThrottle(businessId, target, body)) {
      return { ok: true, id: 'throttled', to: target, throttled: true };
    }

    const s = this.getTenantState(businessId);
    let sentId = null;

    if (this.testTransport) {
      const res = await this.testTransport(businessId, target, body);
      sentId = res?.id || `test_${Date.now()}`;
    } else {
      if (!s.sock || s.connection !== 'open') {
        await repo.recordMessage(businessId, {
          jid: target,
          phone: cleanPhone(target),
          fromMe: true,
          direction: 'outbound',
          senderType: options.senderType || 'bot',
          staffUserId: options.staffUserId || null,
          text: body,
          deliveryStatus: 'failed',
          errorMessage: 'WhatsApp is not connected'
        });
        throw new Error('WhatsApp is not connected. Scan QR first.');
      }
      const result = await s.sock.sendMessage(target, { text: body });
      sentId = result?.key?.id || `wa_${Date.now()}`;
    }

    await repo.upsertContact(businessId, target, {
      lastMessage: body,
      lastDirection: 'outbound'
    });

    await repo.recordMessage(businessId, {
      externalId: sentId,
      jid: target,
      phone: cleanPhone(target),
      fromMe: true,
      direction: 'outbound',
      senderType: options.senderType || 'bot',
      staffUserId: options.staffUserId || null,
      text: body,
      deliveryStatus: 'sent'
    });

    await repo.upsertConversation(businessId, target, { touchLastMessage: true });

    return { ok: true, id: sentId, to: target };
  }

  async reconnect(businessId, mode = 'reconnect') {
    const s = this.getTenantState(businessId);
    if (mode === 'new-qr' || mode === 'fresh' || mode === 'force') {
      await this.teardownSocket(businessId, true);
      await this.clearAuthState(businessId);
    } else {
      await this.teardownSocket(businessId, false);
    }
    s.qrRaw = null;
    s.qrDataUrl = null;
    s.reconnectAttempts = 0;
    await this.startBusiness(businessId);
    return this.getPublicStatus(businessId);
  }

  async logout(businessId) {
    const s = this.getTenantState(businessId);
    await this.teardownSocket(businessId, true);
    await this.clearAuthState(businessId);
    s.qrRaw = null;
    s.qrDataUrl = null;
    s.qrUpdatedAt = null;
    s.phoneNumber = '';
    s.connection = 'disconnected';
    this.appendHealthLog(s, 'info', 'Logged out by administrator');
    await this.persistSessionState(businessId);
    return { ok: true };
  }

  getPublicStatus(businessId) {
    const s = this.getTenantState(businessId);
    let reconnectStatus = 'idle';
    if (s.connection === 'open') reconnectStatus = 'connected';
    else if (s.reconnectTimer) reconnectStatus = 'scheduled';
    else if (s.reconnectAttempts >= 5) reconnectStatus = 'max_retries';
    else if (s.connection === 'starting' || s.connection === 'qr') reconnectStatus = 'awaiting_scan';

    return {
      businessId,
      connection: s.connection,
      qrAvailable: !!s.qrDataUrl,
      qrUpdatedAt: s.qrUpdatedAt,
      phoneNumber: s.phoneNumber || '',
      lastConnectedAt: s.lastConnectedAt,
      lastError: s.lastError,
      reconnectAttempts: s.reconnectAttempts,
      reconnectStatus,
      hasSocket: !!s.sock,
      healthLogs: s.healthLogs || []
    };
  }

  getQrBuffer(businessId) {
    const s = this.getTenantState(businessId);
    if (!s.qrDataUrl) return null;
    return Buffer.from(s.qrDataUrl.replace(/^data:image\/png;base64,/, ''), 'base64');
  }

  async startAllActiveBusinesses() {
    queue.startDurableWorker();
    if (process.env.SKIP_WA_START === '1') return;

    const res = await db.query("SELECT id FROM businesses WHERE status = 'active'");
    for (const row of res.rows) {
      const authDir = this.getAuthDir(row.id);
      const hasSavedCreds = fs.existsSync(path.join(authDir, 'creds.json'));
      if (row.id === 'default' || hasSavedCreds) {
        this.startBusiness(row.id).catch(err => {
          const s = this.getTenantState(row.id);
          s.lastError = err.message;
          this.appendHealthLog(s, 'error', err.message);
        });
      }
    }
  }

  async shutdownAll() {
    queue.stopDurableWorker();
    for (const bizId of this.tenants.keys()) {
      await this.teardownSocket(bizId, false);
    }
  }
}

module.exports = new WhatsAppManager();
