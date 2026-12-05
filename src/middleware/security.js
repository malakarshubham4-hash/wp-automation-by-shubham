const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const multer = require('multer');
const env = require('../config/env');

function buildHelmetMiddleware() {
  return helmet({
    contentSecurityPolicy: false, // Dashboard serves inline/local assets safely; keep CSP compatible
    crossOriginEmbedderPolicy: false
  });
}

function buildCorsMiddleware() {
  return cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true); // same-origin, curl, mobile/desktop clients
      if (!env.CORS_ORIGINS.length) {
        // Default: allow localhost dev origins and reject arbitrary cross-origin websites in production
        if (env.NODE_ENV !== 'production' || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
          return callback(null, true);
        }
        return callback(new Error('Not allowed by CORS'));
      }
      if (env.CORS_ORIGINS.includes(origin)) return callback(null, true);
      return callback(new Error('Not allowed by CORS'));
    },
    credentials: true
  });
}

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_AUTH_MAX || 40),
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many authentication attempts. Please try again later.' }
});

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: Number(process.env.RATE_LIMIT_API_MAX || 300),
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Rate limit exceeded. Please slow down.' }
});

const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_UPLOAD_MAX || 30),
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many file uploads. Please try again later.' }
});

const uploadPdfMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 8 * 1024 * 1024 // 8 MB max PDF
  },
  fileFilter(req, file, cb) {
    const isPdfMime = file.mimetype === 'application/pdf' || file.mimetype === 'application/x-pdf';
    const isPdfName = /\.pdf$/i.test(file.originalname || '');
    if (!isPdfMime && !isPdfName) {
      return cb(new Error('Only PDF files are allowed'));
    }
    return cb(null, true);
  }
});

module.exports = {
  buildHelmetMiddleware,
  buildCorsMiddleware,
  authLimiter,
  apiLimiter,
  uploadLimiter,
  uploadPdfMiddleware
};
