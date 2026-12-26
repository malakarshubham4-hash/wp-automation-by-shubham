const crypto = require('crypto');
const env = require('../config/env');

const ALGO = 'aes-256-gcm';

function getKey() {
  const raw = env.CREDENTIALS_ENCRYPTION_KEY || env.JWT_SECRET || 'replysetu-default-vault-key';
  return crypto.createHash('sha256').update(String(raw)).digest();
}

/**
 * Encrypts a sensitive string (e.g. Meta Cloud API access token, Razorpay secret) using AES-256-GCM.
 * Stored format: v1:<iv_b64>:<tag_b64>:<ciphertext_b64>
 */
function encryptSecret(plainText = '') {
  const str = String(plainText || '');
  if (!str) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, getKey(), iv);
  const encrypted = Buffer.concat([cipher.update(str, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

function decryptSecret(encoded = '') {
  const str = String(encoded || '');
  if (!str) return '';
  if (!str.startsWith('v1:')) return '';
  const parts = str.split(':');
  if (parts.length !== 4) return '';
  try {
    const iv = Buffer.from(parts[1], 'base64');
    const tag = Buffer.from(parts[2], 'base64');
    const data = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv(ALGO, getKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch (_) {
    return '';
  }
}

function maskSecret(str = '') {
  const s = String(str || '');
  if (!s) return '';
  if (s.length <= 8) return '••••••••';
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

function getVaultStatus() {
  const dedicatedKeySet = Boolean(env.CREDENTIALS_ENCRYPTION_KEY && String(env.CREDENTIALS_ENCRYPTION_KEY).trim().length >= 16);
  return {
    algorithm: ALGO,
    dedicatedKeySet,
    source: dedicatedKeySet ? 'env:CREDENTIALS_ENCRYPTION_KEY' : 'derived:JWT_SECRET'
  };
}

module.exports = {
  encryptSecret,
  decryptSecret,
  maskSecret,
  getVaultStatus
};
