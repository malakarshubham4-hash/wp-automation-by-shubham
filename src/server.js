const fs = require('fs');
const path = require('path');
const express = require('express');
const env = require('./config/env');
const db = require('./db/client');
const { runMigrations } = require('./db/migrations');
const { migrateFromJson } = require('./db/migrate-json');
const waManager = require('./whatsapp/manager');
const { processCustomerMessage } = require('./automation/engine');
const { buildHelmetMiddleware, buildPermissionsPolicyMiddleware, buildCorsMiddleware, apiLimiter } = require('./middleware/security');
const { clinicTodayISO } = require('./utils/datetime');
const { nowISO } = require('./utils/text');

const authRoutes = require('./routes/auth');
const superAdminRoutes = require('./routes/superadmin');
const whatsappRoutes = require('./routes/whatsapp');
const whatsappWebhookRoutes = require('./routes/whatsapp-webhooks');
const billingRoutes = require('./routes/billing');
const { runSubscriptionLifecyclePass } = require('./services/subscriptions');
const inboxRoutes = require('./routes/inbox');
const bookingsRoutes = require('./routes/bookings');
const restaurantRoutes = require('./routes/restaurant');
const catalogRoutes = require('./routes/catalog');
const crmRoutes = require('./routes/crm');
const staffRoutes = require('./routes/staff');
const analyticsRoutes = require('./routes/analytics');

const startedAt = nowISO();

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS || 1));

  app.use(buildHelmetMiddleware());
  app.use(buildPermissionsPolicyMiddleware());
  app.use(buildCorsMiddleware());
  app.use(express.json({
    limit: '15mb',
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    }
  }));
  app.use(express.urlencoded({ extended: true }));
  app.use('/api', apiLimiter);

  // Public health endpoint (strictly sanitized — never exposes filesystem paths or secrets)
  app.get('/health', (req, res) => {
    return res.json({
      ok: true,
      app: env.APP_NAME,
      tagline: env.APP_TAGLINE,
      dbMode: db.getDbMode().mode || 'initializing',
      startedAt,
      timestamp: nowISO()
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/superadmin', superAdminRoutes);
  app.use('/', billingRoutes);
  app.use('/', whatsappWebhookRoutes);
  app.use('/', whatsappRoutes);
  app.use('/api/inbox', inboxRoutes);
  app.use('/api', bookingsRoutes);
  app.use('/api', restaurantRoutes);
  app.use('/', catalogRoutes);
  app.use('/api', crmRoutes);
  app.use('/api/staff', staffRoutes);
  app.use('/api', analyticsRoutes);

  app.get(['/landing', '/home'], (_req, res) => {
    return res.sendFile(path.join(__dirname, '..', 'public', 'landing.html'));
  });

  app.use(express.static(path.join(__dirname, '..', 'public')));

  // Safe error handler (never leaks internal stack traces or file paths)
  app.use((err, req, res, next) => {
    console.error('[SERVER_ERROR]', err.message);
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ ok: false, error: 'Uploaded file exceeds 8MB limit' });
    }
    const status = err.status || 400;
    const isProdServerErr = env.NODE_ENV === 'production' && status >= 500;
    return res.status(status).json({
      ok: false,
      error: isProdServerErr ? 'Internal server error' : (err.message || 'Request failed')
    });
  });

  return app;
}

async function runAppointmentReminderPass() {
  try {
    const res = await db.query(
      `SELECT a.*, b.settings
       FROM appointments a
       JOIN businesses b ON b.id = a.business_id
       WHERE a.status = 'confirmed'
         AND a.reminder_sent_at IS NULL
         AND b.status = 'active'`
    );
    for (const apt of res.rows) {
      const tz = apt.settings?.timezone || 'Asia/Kolkata';
      const today = clinicTodayISO(tz);
      if (apt.appointment_date === today && apt.jid) {
        try {
          const msg = `Reminder: You have a confirmed appointment today at ${apt.appointment_time} with ${apt.settings?.businessName || 'our clinic'}. Please arrive 10 minutes early.`;
          await waManager.sendText(apt.business_id, apt.jid, msg, { senderType: 'bot', bypassThrottle: true });
          await db.query('UPDATE appointments SET reminder_sent_at = NOW() WHERE id = $1', [apt.id]);
        } catch (_) {}
      }
    }
  } catch (_) {}
}

async function startServer(options = {}) {
  if (env.NODE_ENV === 'production') {
    if (!process.env.JWT_SECRET) {
      console.warn('[SECURITY_WARNING] JWT_SECRET is not explicitly configured in production .env');
    }
    if (env.SUPER_ADMIN_PASSWORD === 'Maharaj@Admin2026!') {
      console.warn('[SECURITY_WARNING] Default SUPER_ADMIN_PASSWORD is active; change it immediately in production');
    }
  }
  fs.mkdirSync(env.DATA_DIR, { recursive: true });
  fs.mkdirSync(env.AUTH_DIR, { recursive: true });
  fs.mkdirSync(env.UPLOAD_DIR, { recursive: true });

  await db.initDb(options.dbOptions || {});
  await runMigrations();

  // Auto-migrate legacy crm.json once if contacts table is still empty
  const cntRes = await db.query('SELECT COUNT(*)::int AS cnt FROM contacts');
  if ((cntRes.rows[0]?.cnt || 0) === 0) {
    const mig = await migrateFromJson({ businessId: 'default' }).catch(err => ({ ok: false, error: err.message }));
    if (mig.migrated) {
      console.log('[MIGRATION] Imported legacy crm.json into PostgreSQL:', mig.summary);
    }
  }

  waManager.setInboundHandler((businessId, jid, payload) =>
    processCustomerMessage(businessId, jid, payload, (bId, to, text, opts) => waManager.sendText(bId, to, text, opts))
  );

  await waManager.startAllActiveBusinesses();

  const reminderInterval = setInterval(runAppointmentReminderPass, 15 * 60 * 1000);
  const billingInterval = setInterval(() => {
    runSubscriptionLifecyclePass().catch(() => {});
  }, 60 * 60 * 1000);
  if (typeof billingInterval.unref === 'function') billingInterval.unref();
  if (reminderInterval.unref) reminderInterval.unref();

  const app = createApp();
  const port = options.port !== undefined ? options.port : env.PORT;

  return new Promise((resolve) => {
    const server = app.listen(port, () => {
      const addr = server.address();
      console.log(`${env.APP_NAME} (${env.APP_TAGLINE}) listening on port ${addr.port} [DB: ${db.getDbMode().mode}]`);
      resolve({ app, server, port: addr.port });
    });

    const shutdown = async () => {
      clearInterval(reminderInterval);
      await waManager.shutdownAll();
      server.close(() => {
        db.closeDb().finally(() => process.exit(0));
      });
    };

    if (!options.skipSignalHandlers) {
      process.once('SIGTERM', shutdown);
      process.once('SIGINT', shutdown);
    }
  });
}

if (require.main === module) {
  startServer().catch(err => {
    console.error('[FATAL_STARTUP_ERROR]', err);
    process.exit(1);
  });
}

module.exports = {
  createApp,
  startServer,
  runAppointmentReminderPass
};
