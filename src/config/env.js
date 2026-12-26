require('dotenv').config();
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 3000);
const NODE_ENV = process.env.NODE_ENV || 'development';
const APP_NAME = process.env.APP_NAME || 'ReplySetu';
const APP_TAGLINE = 'Aapka Business, Ab Smart!';
const DATA_DIR = path.resolve(
  process.env.DATA_DIR || path.join(process.env.HOME || process.env.USERPROFILE || process.cwd(), '.replysetu')
);
const LEGACY_DATA_DIR = path.resolve(
  process.env.LEGACY_DATA_DIR || path.join(process.env.HOME || process.env.USERPROFILE || process.cwd(), '.wp-automation-by-ritik')
);
const AUTH_DIR = path.join(DATA_DIR, 'auth');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const PG_DATA_DIR = path.join(DATA_DIR, 'pgdata');

const DATABASE_URL = process.env.DATABASE_URL || '';
const JWT_SECRET = process.env.JWT_SECRET || crypto.createHash('sha256').update(
  (process.env.API_KEY || 'replysetu-dev-secret') + '::jwt'
).digest('hex');
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';

// Legacy API key support (scoped strictly to default business only; never grants super_admin)
const LEGACY_API_KEY = process.env.API_KEY || '';
const LEGACY_STAFF_API_KEY = process.env.STAFF_API_KEY || '';
const LEGACY_VIEWER_API_KEY = process.env.VIEWER_API_KEY || '';
const SHEET_TOKEN = process.env.SHEET_TOKEN || crypto.createHash('sha256').update(JWT_SECRET + '::sheet').digest('hex').slice(0, 32);

// Super Admin bootstrap credentials (used on fresh DB init)
const SUPER_ADMIN_EMAIL = process.env.SUPER_ADMIN_EMAIL || 'superadmin@replysetu.local';
const SUPER_ADMIN_PASSWORD = process.env.SUPER_ADMIN_PASSWORD || 'Maharaj@Admin2026!';
const DEFAULT_BUSINESS_NAME = process.env.BUSINESS_NAME || 'Demo Business';

// Optional AI escalation (OFF by default)
const AI_PROVIDER = process.env.AI_PROVIDER || ''; // 'openai' | 'gemini' | ''
const AI_API_KEY = process.env.AI_API_KEY || '';
const AI_MODEL = process.env.AI_MODEL || '';
const AI_BASE_URL = process.env.AI_BASE_URL || '';

// Optional Google OAuth / Sign-In & SMTP settings
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
const GOOGLE_REDIRECT_URI = process.env.GOOGLE_REDIRECT_URI || '';
const SMTP_HOST = process.env.SMTP_HOST || '';
const SMTP_PORT = Number(process.env.SMTP_PORT || 587);
const SMTP_USER = process.env.SMTP_USER || '';
const SMTP_PASS = process.env.SMTP_PASS || '';
const SMTP_FROM = process.env.SMTP_FROM || '';

// SaaS Billing, Razorpay, Meta Cloud API & Credential Vault
const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || '';
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || '';
const RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || '';
const META_VERIFY_TOKEN = process.env.META_VERIFY_TOKEN || '';
const META_APP_SECRET = process.env.META_APP_SECRET || '';
const META_GRAPH_VERSION = process.env.META_GRAPH_VERSION || 'v21.0';
const CREDENTIALS_ENCRYPTION_KEY = process.env.CREDENTIALS_ENCRYPTION_KEY || '';
const GST_RATE_PERCENT = Number(process.env.GST_RATE_PERCENT || 0);

const CORS_ORIGINS = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

module.exports = {
  PORT,
  NODE_ENV,
  APP_NAME,
  APP_TAGLINE,
  DATA_DIR,
  LEGACY_DATA_DIR,
  AUTH_DIR,
  UPLOAD_DIR,
  PG_DATA_DIR,
  DATABASE_URL,
  JWT_SECRET,
  JWT_EXPIRES_IN,
  LEGACY_API_KEY,
  LEGACY_STAFF_API_KEY,
  LEGACY_VIEWER_API_KEY,
  SHEET_TOKEN,
  SUPER_ADMIN_EMAIL,
  SUPER_ADMIN_PASSWORD,
  DEFAULT_BUSINESS_NAME,
  AI_PROVIDER,
  AI_API_KEY,
  AI_MODEL,
  AI_BASE_URL,
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  GOOGLE_REDIRECT_URI,
  SMTP_HOST,
  SMTP_PORT,
  SMTP_USER,
  SMTP_PASS,
  SMTP_FROM,
  RAZORPAY_KEY_ID,
  RAZORPAY_KEY_SECRET,
  RAZORPAY_WEBHOOK_SECRET,
  META_VERIFY_TOKEN,
  META_APP_SECRET,
  META_GRAPH_VERSION,
  CREDENTIALS_ENCRYPTION_KEY,
  GST_RATE_PERCENT,
  CORS_ORIGINS
};
