const net = require('net');
const tls = require('tls');
const crypto = require('crypto');
const env = require('../config/env');
const db = require('../db/client');

let _mailTransportOverride = null;

function setMailTransportForTest(fn) {
  _mailTransportOverride = typeof fn === 'function' ? fn : null;
}

function formatMailerError(err) {
  if (!err) return 'Email delivery failed';
  if (err.message && err.message.trim()) return err.message.trim();
  if (Array.isArray(err.errors) && err.errors.length) {
    const inner = err.errors.map(e => e?.message || e?.code || '').filter(Boolean).join('; ');
    if (inner) return inner;
  }
  if (err.code) return `Email connection error (${err.code})`;
  return 'Email delivery failed';
}

async function resolveSmtpConfig(overrideConfig = null) {
  let platform = {};
  if (!overrideConfig) {
    const sysRes = await db.query("SELECT value FROM system_settings WHERE key = 'platform'").catch(() => ({ rows: [] }));
    platform = sysRes.rows[0]?.value || {};
  }
  const src = overrideConfig || platform;
  const host = String(src.smtpHost || env.SMTP_HOST || '').trim();
  const port = Number(src.smtpPort || env.SMTP_PORT || 587);
  const user = String(src.smtpUser || env.SMTP_USER || '').trim();
  let pass = String(src.smtpPass || env.SMTP_PASS || '').trim();
  // Gmail/Google Workspace App Passwords are often pasted with spaces ("abcd efgh ijkl mnop")
  if (/gmail\.com|googlemail\.com/i.test(host)) {
    pass = pass.replace(/\s+/g, '');
  }
  const brevoApiKey = String(src.brevoApiKey || process.env.BREVO_API_KEY || '').trim();
  const resendApiKey = String(src.resendApiKey || process.env.RESEND_API_KEY || '').trim();
  const from = String(src.smtpFrom || env.SMTP_FROM || user || '').trim();
  const secure = port === 465;

  const smtpConfigured = !!(host && from && ((user && pass) || (!user && !pass)));
  const brevoConfigured = !!(brevoApiKey && from);
  const resendConfigured = !!(resendApiKey && from);

  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : 587,
    user,
    pass,
    from,
    secure,
    brevoApiKey,
    resendApiKey,
    smtpConfigured,
    brevoConfigured,
    resendConfigured,
    configured: brevoConfigured || resendConfigured || smtpConfigured
  };
}

async function isSmtpConfigured() {
  if (_mailTransportOverride) return true;
  const cfg = await resolveSmtpConfig();
  return cfg.configured;
}

function readSmtpResponse(socket, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('SMTP response timeout'));
    }, timeoutMs);

    function cleanup() {
      clearTimeout(timer);
      socket.removeListener('data', onData);
      socket.removeListener('error', onError);
      socket.removeListener('close', onClose);
    }

    function onError(err) {
      cleanup();
      reject(err);
    }

    function onClose() {
      cleanup();
      reject(new Error('SMTP connection closed unexpectedly'));
    }

    function onData(chunk) {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      // Complete SMTP response ends with a line like "250 OK" (code + space)
      for (const line of lines) {
        if (/^\d{3} /.test(line)) {
          cleanup();
          const code = Number(line.slice(0, 3));
          resolve({ code, text: buffer.trim() });
          return;
        }
      }
    }

    socket.on('data', onData);
    socket.on('error', onError);
    socket.on('close', onClose);
  });
}

async function smtpCommand(socket, cmd, expectedCodes = [250]) {
  if (cmd !== null) {
    socket.write(`${cmd}\r\n`);
  }
  const resp = await readSmtpResponse(socket);
  if (!expectedCodes.includes(resp.code)) {
    throw new Error(`SMTP error (${resp.code}): ${resp.text}`);
  }
  return resp;
}

function extractEmailAddress(fromHeader = '') {
  const m = String(fromHeader).match(/<([^>]+)>/);
  return (m ? m[1] : String(fromHeader)).trim();
}

function dotStuff(body = '') {
  return String(body)
    .replace(/\r?\n/g, '\r\n')
    .replace(/^\./gm, '..');
}

function sanitizeHeader(val = '') {
  return String(val).replace(/[\r\n]+/g, ' ').trim();
}

function buildMimeMessage({ from, to, subject, text, html }) {
  const boundary = `RS_${crypto.randomBytes(12).toString('hex')}`;
  const msgId = `<${crypto.randomUUID()}@replysetu.local>`;
  const headers = [
    `From: ${sanitizeHeader(from)}`,
    `To: ${sanitizeHeader(to)}`,
    `Subject: ${sanitizeHeader(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${msgId}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`
  ].join('\r\n');

  const body = [
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    text || '',
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    html || `<pre>${String(text || '')}</pre>`,
    `--${boundary}--`
  ].join('\r\n');

  return `${headers}\r\n\r\n${body}`;
}

async function sendViaBrevoApi(cfg, message) {
  const fromEmail = extractEmailAddress(cfg.from);
  const nameMatch = String(cfg.from).match(/^([^<]+)</);
  const senderName = nameMatch ? nameMatch[1].trim().replace(/^"|"$/g, '') : env.APP_NAME;
  const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'accept': 'application/json',
      'content-type': 'application/json',
      'api-key': cfg.brevoApiKey
    },
    body: JSON.stringify({
      sender: { name: senderName, email: fromEmail },
      to: [{ email: extractEmailAddress(message.to) }],
      subject: message.subject,
      textContent: message.text,
      htmlContent: message.html
    })
  });
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`Brevo API error (${resp.status}): ${txt.slice(0, 200)}`);
  }
  return { ok: true, via: 'brevo' };
}

async function sendViaResendApi(cfg, message) {
  const resp = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'authorization': `Bearer ${cfg.resendApiKey}`
    },
    body: JSON.stringify({
      from: cfg.from,
      to: [extractEmailAddress(message.to)],
      subject: message.subject,
      text: message.text,
      html: message.html
    })
  });
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`Resend API error (${resp.status}): ${txt.slice(0, 200)}`);
  }
  return { ok: true, via: 'resend' };
}

async function sendViaRawSmtp(cfg, message) {
  let socket = cfg.secure
    ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host, family: 4 })
    : net.connect({ host: cfg.host, port: cfg.port, family: 4 });

  socket.setTimeout(12000);
  try {
    await new Promise((resolve, reject) => {
      const event = cfg.secure ? 'secureConnect' : 'connect';
      const onErr = err => reject(err);
      const onTimeout = () => reject(new Error(`SMTP connection timed out on ${cfg.host}:${cfg.port}. Note: Render Free blocks outbound SMTP ports (25/465/587) — use Brevo or Resend API Key (HTTPS port 443).`));
      socket.once('error', onErr);
      socket.once('timeout', onTimeout);
      socket.once(event, () => {
        socket.removeListener('error', onErr);
        socket.removeListener('timeout', onTimeout);
        resolve();
      });
    });

    await smtpCommand(socket, null, [220]);
    const ehlo = await smtpCommand(socket, 'EHLO replysetu.local', [250]);

    if (!cfg.secure && /STARTTLS/i.test(ehlo.text)) {
      await smtpCommand(socket, 'STARTTLS', [220]);
      socket = await new Promise((resolve, reject) => {
        const tlsSock = tls.connect({ socket, servername: cfg.host });
        tlsSock.once('error', reject);
        tlsSock.once('secureConnect', () => resolve(tlsSock));
      });
      socket.setTimeout(12000);
      await smtpCommand(socket, 'EHLO replysetu.local', [250]);
    }

    if (cfg.user && cfg.pass) {
      await smtpCommand(socket, 'AUTH LOGIN', [334]);
      await smtpCommand(socket, Buffer.from(cfg.user).toString('base64'), [334]);
      await smtpCommand(socket, Buffer.from(cfg.pass).toString('base64'), [235]);
    }

    const fromAddr = extractEmailAddress(cfg.from);
    const toAddr = extractEmailAddress(message.to);
    await smtpCommand(socket, `MAIL FROM:<${fromAddr}>`, [250]);
    await smtpCommand(socket, `RCPT TO:<${toAddr}>`, [250, 251]);
    await smtpCommand(socket, 'DATA', [354]);

    const rawMime = buildMimeMessage({
      from: cfg.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html
    });
    socket.write(`${dotStuff(rawMime)}\r\n.\r\n`);
    await smtpCommand(socket, null, [250]);
    try { socket.write('QUIT\r\n'); } catch (_) {}
    socket.end();
    return { ok: true, via: 'smtp' };
  } catch (err) {
    try { socket.destroy(); } catch (_) {}
    const msg = formatMailerError(err);
    const wrapped = new Error(
      /ETIMEDOUT|ENETUNREACH|ECONNREFUSED|timed out/i.test(msg)
        ? `${msg} (If hosting on Render Free, outbound SMTP ports 25/465/587 are blocked — add a free Brevo or Resend API Key instead.)`
        : msg
    );
    throw wrapped;
  }
}

async function sendMail({ to, subject, text, html }, overrideConfig = null) {
  if (_mailTransportOverride) {
    return _mailTransportOverride({ to, subject, text, html });
  }
  const cfg = await resolveSmtpConfig(overrideConfig);
  if (!cfg.configured) {
    const err = new Error('Email delivery is not configured. Add a Brevo/Resend API Key (recommended for Render Free) or SMTP settings.');
    err.code = 'SMTP_NOT_CONFIGURED';
    throw err;
  }
  // Prefer Brevo (works with Gmail without custom domain) when key is valid/set,
  // and ignore obviously malformed keys pasted in the wrong provider box.
  const validBrevo = cfg.brevoConfigured && /^xkeysib-/i.test(cfg.brevoApiKey);
  const validResend = cfg.resendConfigured && /^re_/i.test(cfg.resendApiKey);

  if (validBrevo) return sendViaBrevoApi(cfg, { to, subject, text, html });
  if (validResend) return sendViaResendApi(cfg, { to, subject, text, html });
  if (cfg.brevoConfigured) return sendViaBrevoApi(cfg, { to, subject, text, html });
  if (cfg.resendConfigured) return sendViaResendApi(cfg, { to, subject, text, html });
  return sendViaRawSmtp(cfg, { to, subject, text, html });
}

async function sendOtpEmail({ to, code, expiresInMinutes = 10, userName = '' }) {
  const safeName = String(userName || 'there').replace(/[<>&"]/g, '');
  const subject = `${env.APP_NAME} Login OTP: ${code}`;
  const text = `Hello ${safeName},\n\nYour ${env.APP_NAME} Login OTP is: ${code}\n\nThis code is valid for ${expiresInMinutes} minutes. Do not share this code with anyone.\n\n— ${env.APP_NAME}`;
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;background:#0b111d;color:#f1f5f9">
      <h2 style="margin:0 0 8px;color:#38bdf8">${env.APP_NAME}</h2>
      <p style="margin:0 0 18px;color:#cbd5e1;font-size:14px">Hello ${safeName}, use this 6-digit code to sign in:</p>
      <div style="font-size:32px;font-weight:800;letter-spacing:8px;text-align:center;padding:16px;border-radius:10px;background:#101827;border:1px solid #38bdf8;color:#38bdf8;margin-bottom:18px">${code}</div>
      <p style="margin:0;color:#94a3b8;font-size:12px">Valid for <strong>${expiresInMinutes} minutes</strong>. Never share this OTP with anyone.</p>
    </div>
  `.trim();
  return sendMail({ to, subject, text, html });
}

module.exports = {
  formatMailerError,
  resolveSmtpConfig,
  isSmtpConfigured,
  sendMail,
  sendOtpEmail,
  setMailTransportForTest
};
