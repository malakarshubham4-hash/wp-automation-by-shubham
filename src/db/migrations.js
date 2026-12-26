const bcrypt = require('bcryptjs');
const db = require('./client');
const env = require('../config/env');
const { ALL_MODULES, DEFAULT_MODULES_BY_TYPE, BUSINESS_PRESETS } = require('../config/presets');
const { LOCKED_PLANS } = require('../config/plans');
const { makeId, nowISO } = require('../utils/text');

const MIGRATIONS = [
  {
    id: '001_initial_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS roles (
        key TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        rank INTEGER NOT NULL,
        permissions JSONB NOT NULL DEFAULT '[]'::jsonb
      );

      CREATE TABLE IF NOT EXISTS businesses (
        id TEXT PRIMARY KEY,
        slug TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        business_type TEXT NOT NULL DEFAULT 'freelancer',
        status TEXT NOT NULL DEFAULT 'active',
        subscription_plan TEXT NOT NULL DEFAULT 'pro',
        subscription_status TEXT NOT NULL DEFAULT 'active',
        settings JSONB NOT NULL DEFAULT '{}'::jsonb,
        integrations JSONB NOT NULL DEFAULT '{}'::jsonb,
        sheet_token TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        business_id TEXT REFERENCES businesses(id) ON DELETE CASCADE,
        email TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role_key TEXT NOT NULL REFERENCES roles(key),
        active BOOLEAN NOT NULL DEFAULT TRUE,
        last_login_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_users_business ON users(business_id);

      CREATE TABLE IF NOT EXISTS business_api_keys (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        role_key TEXT NOT NULL REFERENCES roles(key),
        key_hash TEXT NOT NULL UNIQUE,
        label TEXT NOT NULL DEFAULT 'API Key',
        active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS business_modules (
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        module_key TEXT NOT NULL,
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (business_id, module_key)
      );

      CREATE TABLE IF NOT EXISTS whatsapp_sessions (
        business_id TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
        connection_status TEXT NOT NULL DEFAULT 'disconnected',
        phone_number TEXT NOT NULL DEFAULT '',
        qr_updated_at TIMESTAMPTZ,
        last_connected_at TIMESTAMPTZ,
        last_error TEXT,
        reconnect_attempts INTEGER NOT NULL DEFAULT 0,
        health_logs JSONB NOT NULL DEFAULT '[]'::jsonb,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS contacts (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        jid TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '',
        name TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'new',
        tags JSONB NOT NULL DEFAULT '[]'::jsonb,
        source TEXT NOT NULL DEFAULT 'whatsapp',
        value TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        next_follow_up_at TEXT NOT NULL DEFAULT '',
        follow_up_note TEXT NOT NULL DEFAULT '',
        preferred_language TEXT NOT NULL DEFAULT 'english',
        last_message TEXT NOT NULL DEFAULT '',
        last_direction TEXT NOT NULL DEFAULT 'inbound',
        last_inbound_at TIMESTAMPTZ,
        last_auto_reply_at TIMESTAMPTZ,
        menu_shown_at TIMESTAMPTZ,
        welcomed_at TIMESTAMPTZ,
        extra JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (business_id, jid)
      );
      CREATE INDEX IF NOT EXISTS idx_contacts_business_status ON contacts(business_id, status);
      CREATE INDEX IF NOT EXISTS idx_contacts_business_phone ON contacts(business_id, phone);

      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        jid TEXT NOT NULL,
        contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
        flow_id TEXT,
        step_index INTEGER NOT NULL DEFAULT 0,
        answers JSONB NOT NULL DEFAULT '{}'::jsonb,
        awaiting_confirmation BOOLEAN NOT NULL DEFAULT FALSE,
        bot_paused BOOLEAN NOT NULL DEFAULT FALSE,
        human_takeover BOOLEAN NOT NULL DEFAULT FALSE,
        assigned_staff_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        internal_notes JSONB NOT NULL DEFAULT '[]'::jsonb,
        status TEXT NOT NULL DEFAULT 'open',
        last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (business_id, jid)
      );
      CREATE INDEX IF NOT EXISTS idx_conversations_business_updated ON conversations(business_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        external_id TEXT,
        jid TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '',
        direction TEXT NOT NULL DEFAULT 'inbound',
        from_me BOOLEAN NOT NULL DEFAULT FALSE,
        sender_type TEXT NOT NULL DEFAULT 'customer',
        staff_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        text TEXT NOT NULL DEFAULT '',
        msg_type TEXT NOT NULL DEFAULT 'text',
        delivery_status TEXT NOT NULL DEFAULT 'sent',
        error_message TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uniq_messages_dedupe
        ON messages(business_id, external_id)
        WHERE external_id IS NOT NULL AND external_id <> '';
      CREATE INDEX IF NOT EXISTS idx_messages_business_jid_created
        ON messages(business_id, jid, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_messages_business_created
        ON messages(business_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS bookings (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        flow_id TEXT NOT NULL DEFAULT 'hotel_booking',
        booking_type TEXT NOT NULL DEFAULT 'Booking',
        jid TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        name TEXT NOT NULL DEFAULT '',
        booking_date TEXT NOT NULL DEFAULT '',
        booking_time TEXT NOT NULL DEFAULT '',
        slot_key TEXT NOT NULL DEFAULT '',
        guests TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending',
        details JSONB NOT NULL DEFAULT '{}'::jsonb,
        staff_notes TEXT NOT NULL DEFAULT '',
        confirmed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        confirmed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_bookings_business_status ON bookings(business_id, status, created_at DESC);

      CREATE TABLE IF NOT EXISTS appointments (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        jid TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        patient_name TEXT NOT NULL DEFAULT '',
        patient_phone TEXT NOT NULL DEFAULT '',
        problem_service TEXT NOT NULL DEFAULT '',
        appointment_date TEXT NOT NULL DEFAULT '',
        appointment_time TEXT NOT NULL DEFAULT '',
        slot_key TEXT NOT NULL DEFAULT '',
        patient_type TEXT NOT NULL DEFAULT 'new',
        status TEXT NOT NULL DEFAULT 'pending',
        reminder_sent_at TIMESTAMPTZ,
        reschedule_note TEXT NOT NULL DEFAULT '',
        staff_notes TEXT NOT NULL DEFAULT '',
        confirmed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        confirmed_at TIMESTAMPTZ,
        details JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_appointments_business_date ON appointments(business_id, appointment_date, status);
      CREATE UNIQUE INDEX IF NOT EXISTS uniq_confirmed_appointment_slot
        ON appointments(business_id, appointment_date, slot_key)
        WHERE status = 'confirmed' AND appointment_date <> '' AND slot_key <> '';

      CREATE TABLE IF NOT EXISTS orders (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        jid TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        customer_name TEXT NOT NULL DEFAULT '',
        customer_phone TEXT NOT NULL DEFAULT '',
        items JSONB NOT NULL DEFAULT '[]'::jsonb,
        items_summary TEXT NOT NULL DEFAULT '',
        total_amount TEXT NOT NULL DEFAULT '',
        delivery_address TEXT NOT NULL DEFAULT '',
        order_type TEXT NOT NULL DEFAULT 'delivery',
        status TEXT NOT NULL DEFAULT 'pending',
        staff_notes TEXT NOT NULL DEFAULT '',
        confirmed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        confirmed_at TIMESTAMPTZ,
        details JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_orders_business_status ON orders(business_id, status, created_at DESC);

      CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        price TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'General',
        image_url TEXT NOT NULL DEFAULT '',
        veg_type TEXT NOT NULL DEFAULT 'unknown',
        special_offer TEXT NOT NULL DEFAULT '',
        available BOOLEAN NOT NULL DEFAULT TRUE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_products_business ON products(business_id, category);

      CREATE TABLE IF NOT EXISTS pdf_extractions (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        filename TEXT NOT NULL,
        raw_text TEXT NOT NULL DEFAULT '',
        extracted_items JSONB NOT NULL DEFAULT '[]'::jsonb,
        status TEXT NOT NULL DEFAULT 'pending_review',
        uploaded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        approved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        approved_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS faqs (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        question TEXT NOT NULL,
        answer TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'general',
        language TEXT NOT NULL DEFAULT 'english',
        active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_faqs_business_active ON faqs(business_id, active);

      CREATE TABLE IF NOT EXISTS rate_lists (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        price TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'General',
        available BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_rate_lists_business ON rate_lists(business_id);

      CREATE TABLE IF NOT EXISTS automations (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        rule_id TEXT NOT NULL,
        type TEXT NOT NULL,
        keyword TEXT NOT NULL DEFAULT '',
        keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
        message TEXT NOT NULL DEFAULT '',
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        priority INTEGER NOT NULL DEFAULT 100,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (business_id, rule_id)
      );

      CREATE TABLE IF NOT EXISTS templates (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        template_key TEXT NOT NULL,
        name TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (business_id, template_key)
      );

      CREATE TABLE IF NOT EXISTS campaigns (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        filter_type TEXT NOT NULL DEFAULT '',
        filter_value TEXT NOT NULL DEFAULT '',
        message TEXT NOT NULL DEFAULT '',
        recipients_count INTEGER NOT NULL DEFAULT 0,
        sent_count INTEGER NOT NULL DEFAULT 0,
        failed_count INTEGER NOT NULL DEFAULT 0,
        results JSONB NOT NULL DEFAULT '[]'::jsonb,
        status TEXT NOT NULL DEFAULT 'completed',
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '',
        due_at TEXT NOT NULL DEFAULT '',
        done BOOLEAN NOT NULL DEFAULT FALSE,
        assigned_to TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS job_queue (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        job_type TEXT NOT NULL,
        customer_jid TEXT NOT NULL DEFAULT '',
        payload JSONB NOT NULL DEFAULT '{}'::jsonb,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        last_error TEXT,
        run_after TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_job_queue_pending ON job_queue(status, run_after);

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        business_id TEXT REFERENCES businesses(id) ON DELETE SET NULL,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        user_email TEXT NOT NULL DEFAULT '',
        user_role TEXT NOT NULL DEFAULT '',
        action TEXT NOT NULL,
        resource_type TEXT NOT NULL DEFAULT '',
        resource_id TEXT NOT NULL DEFAULT '',
        details JSONB NOT NULL DEFAULT '{}'::jsonb,
        ip_address TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_audit_business_created ON audit_logs(business_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS system_settings (
        key TEXT PRIMARY KEY,
        value JSONB NOT NULL DEFAULT '{}'::jsonb,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `
  },
  {
    id: '002_restaurant_order_upgrades',
    sql: `
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS subtotal_amount TEXT NOT NULL DEFAULT '';
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS assigned_staff_id TEXT REFERENCES users(id) ON DELETE SET NULL;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS uniq_orders_idempotency
        ON orders(business_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';
      ALTER TABLE pdf_extractions ADD COLUMN IF NOT EXISTS stored_filename TEXT NOT NULL DEFAULT '';
    `
  },
  {
    id: '003_product_aliases',
    sql: `
      ALTER TABLE products ADD COLUMN IF NOT EXISTS aliases JSONB NOT NULL DEFAULT '[]'::jsonb;
    `
  },
  {
    id: '004_saas_superadmin_upgrades',
    sql: `
      ALTER TABLE businesses ADD COLUMN IF NOT EXISTS phone TEXT NOT NULL DEFAULT '';
      ALTER TABLE businesses ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT '';
      ALTER TABLE businesses ADD COLUMN IF NOT EXISTS address TEXT NOT NULL DEFAULT '';
      ALTER TABLE businesses ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';
      ALTER TABLE businesses ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata';
      ALTER TABLE businesses ADD COLUMN IF NOT EXISTS logo_url TEXT NOT NULL DEFAULT '';
      ALTER TABLE businesses ADD COLUMN IF NOT EXISTS subscription_expires_at TIMESTAMPTZ;
      ALTER TABLE businesses ADD COLUMN IF NOT EXISTS assigned_owner_id TEXT;
      ALTER TABLE businesses ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

      ALTER TABLE users ADD COLUMN IF NOT EXISTS login_id TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_attempts INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_secret TEXT NOT NULL DEFAULT '';
      ALTER TABLE users ADD COLUMN IF NOT EXISTS must_reset_password BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
      CREATE UNIQUE INDEX IF NOT EXISTS uniq_users_login_id
        ON users(LOWER(login_id))
        WHERE login_id IS NOT NULL AND login_id <> '';

      CREATE TABLE IF NOT EXISTS user_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        jti TEXT NOT NULL UNIQUE,
        ip_address TEXT NOT NULL DEFAULT '',
        user_agent TEXT NOT NULL DEFAULT '',
        last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '7 days'),
        revoked_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id, revoked_at);

      CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        used_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_pw_reset_user ON password_reset_tokens(user_id, expires_at DESC);

      CREATE TABLE IF NOT EXISTS admin_access_sessions (
        id TEXT PRIMARY KEY,
        super_admin_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        reason TEXT NOT NULL DEFAULT 'Platform support & diagnostics',
        started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '60 minutes'),
        ended_at TIMESTAMPTZ
      );
      CREATE INDEX IF NOT EXISTS idx_admin_access_sa ON admin_access_sessions(super_admin_id, ended_at);

      CREATE TABLE IF NOT EXISTS owner_notifications (
        id TEXT PRIMARY KEY,
        business_id TEXT REFERENCES businesses(id) ON DELETE CASCADE,
        user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
        channel TEXT NOT NULL DEFAULT 'system',
        recipient TEXT NOT NULL DEFAULT '',
        subject TEXT NOT NULL DEFAULT '',
        message TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'recorded',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_owner_notifications_biz ON owner_notifications(business_id, created_at DESC);

      INSERT INTO business_modules (business_id, module_key, enabled)
      SELECT id, 'whatsapp_automation', TRUE FROM businesses
      ON CONFLICT (business_id, module_key) DO NOTHING;

      UPDATE businesses b
      SET assigned_owner_id = (
        SELECT u.id FROM users u
        WHERE u.business_id = b.id AND u.role_key = 'business_admin' AND u.deleted_at IS NULL
        ORDER BY u.created_at ASC LIMIT 1
      )
      WHERE b.assigned_owner_id IS NULL;
    `
  },
  {
    id: '005_product_stock_inventory',
    sql: `
      ALTER TABLE products ADD COLUMN IF NOT EXISTS stock_qty INTEGER;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS stock_deducted BOOLEAN NOT NULL DEFAULT FALSE;
    `
  },
  {
    id: '006_google_and_otp_auth',
    sql: `
      ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS phone TEXT NOT NULL DEFAULT '';
      ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT NOT NULL DEFAULT '';
      CREATE UNIQUE INDEX IF NOT EXISTS uniq_users_google_sub
        ON users(google_sub)
        WHERE google_sub IS NOT NULL AND google_sub <> '';
      CREATE INDEX IF NOT EXISTS idx_users_phone
        ON users(phone)
        WHERE phone <> '';

      CREATE TABLE IF NOT EXISTS login_otps (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        channel TEXT NOT NULL DEFAULT 'whatsapp',
        target TEXT NOT NULL,
        code_hash TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        expires_at TIMESTAMPTZ NOT NULL,
        used_at TIMESTAMPTZ,
        ip_address TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_login_otps_lookup ON login_otps(user_id, created_at DESC);
    `
  },
  {
    id: '007_saas_billing_and_connections',
    sql: `
      CREATE TABLE IF NOT EXISTS plans (
        id TEXT PRIMARY KEY,
        slug TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        tagline TEXT NOT NULL DEFAULT '',
        monthly_price_paise INTEGER NOT NULL DEFAULT 0,
        annual_price_paise INTEGER NOT NULL DEFAULT 0,
        setup_fee_paise INTEGER NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'INR',
        is_custom BOOLEAN NOT NULL DEFAULT FALSE,
        is_public BOOLEAN NOT NULL DEFAULT TRUE,
        active BOOLEAN NOT NULL DEFAULT TRUE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        conversation_limit INTEGER NOT NULL DEFAULT 500,
        max_workflows INTEGER NOT NULL DEFAULT 3,
        max_staff_accounts INTEGER NOT NULL DEFAULT 1,
        max_whatsapp_connections INTEGER NOT NULL DEFAULT 1,
        max_locations INTEGER NOT NULL DEFAULT 1,
        allow_baileys BOOLEAN NOT NULL DEFAULT TRUE,
        allow_cloud_api BOOLEAN NOT NULL DEFAULT TRUE,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS plan_features (
        plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
        feature_key TEXT NOT NULL,
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        limit_value INTEGER,
        PRIMARY KEY (plan_id, feature_key)
      );

      CREATE TABLE IF NOT EXISTS subscriptions (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        plan_id TEXT NOT NULL REFERENCES plans(id),
        status TEXT NOT NULL DEFAULT 'trialing',
        billing_cycle TEXT NOT NULL DEFAULT 'monthly',
        provider TEXT NOT NULL DEFAULT 'razorpay',
        provider_subscription_id TEXT,
        provider_customer_id TEXT,
        trial_started_at TIMESTAMPTZ,
        trial_ends_at TIMESTAMPTZ,
        current_period_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        current_period_end TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
        grace_ends_at TIMESTAMPTZ,
        cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
        canceled_at TIMESTAMPTZ,
        suspended_at TIMESTAMPTZ,
        setup_fee_paid BOOLEAN NOT NULL DEFAULT FALSE,
        setup_fee_waived BOOLEAN NOT NULL DEFAULT FALSE,
        trial_conversation_limit INTEGER,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uniq_subscriptions_business ON subscriptions(business_id);
      CREATE INDEX IF NOT EXISTS idx_subscriptions_status_end ON subscriptions(status, current_period_end);

      CREATE TABLE IF NOT EXISTS subscription_events (
        id TEXT PRIMARY KEY,
        subscription_id TEXT REFERENCES subscriptions(id) ON DELETE SET NULL,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        event_type TEXT NOT NULL,
        from_status TEXT,
        to_status TEXT,
        from_plan_id TEXT,
        to_plan_id TEXT,
        actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        details JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_sub_events_biz ON subscription_events(business_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS coupons (
        id TEXT PRIMARY KEY,
        code TEXT UNIQUE NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        discount_type TEXT NOT NULL DEFAULT 'percent',
        discount_value INTEGER NOT NULL DEFAULT 0,
        applies_to TEXT NOT NULL DEFAULT 'all',
        max_redemptions INTEGER,
        redeemed_count INTEGER NOT NULL DEFAULT 0,
        expires_at TIMESTAMPTZ,
        active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS setup_charges (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        subscription_id TEXT REFERENCES subscriptions(id) ON DELETE SET NULL,
        plan_id TEXT NOT NULL REFERENCES plans(id),
        amount_paise INTEGER NOT NULL DEFAULT 0,
        tax_paise INTEGER NOT NULL DEFAULT 0,
        total_paise INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending',
        payment_id TEXT,
        paid_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uniq_setup_charge_paid_biz
        ON setup_charges(business_id)
        WHERE status = 'paid';

      CREATE TABLE IF NOT EXISTS payments (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        subscription_id TEXT REFERENCES subscriptions(id) ON DELETE SET NULL,
        plan_id TEXT REFERENCES plans(id),
        billing_cycle TEXT NOT NULL DEFAULT 'monthly',
        payment_type TEXT NOT NULL DEFAULT 'subscription',
        provider TEXT NOT NULL DEFAULT 'razorpay',
        provider_order_id TEXT,
        provider_payment_id TEXT,
        provider_signature TEXT,
        subscription_amount_paise INTEGER NOT NULL DEFAULT 0,
        setup_fee_paise INTEGER NOT NULL DEFAULT 0,
        discount_paise INTEGER NOT NULL DEFAULT 0,
        tax_paise INTEGER NOT NULL DEFAULT 0,
        total_paise INTEGER NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'INR',
        coupon_code TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'created',
        method TEXT NOT NULL DEFAULT '',
        refunded_paise INTEGER NOT NULL DEFAULT 0,
        refund_reason TEXT NOT NULL DEFAULT '',
        refunded_at TIMESTAMPTZ,
        idempotency_key TEXT,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        paid_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uniq_payments_provider_pid
        ON payments(provider, provider_payment_id)
        WHERE provider_payment_id IS NOT NULL AND provider_payment_id <> '';
      CREATE UNIQUE INDEX IF NOT EXISTS uniq_payments_idempotency
        ON payments(idempotency_key)
        WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';
      CREATE INDEX IF NOT EXISTS idx_payments_biz_created ON payments(business_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS invoices (
        id TEXT PRIMARY KEY,
        invoice_number TEXT UNIQUE NOT NULL,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        payment_id TEXT REFERENCES payments(id) ON DELETE SET NULL,
        subscription_id TEXT REFERENCES subscriptions(id) ON DELETE SET NULL,
        plan_name TEXT NOT NULL DEFAULT '',
        line_items JSONB NOT NULL DEFAULT '[]'::jsonb,
        subtotal_paise INTEGER NOT NULL DEFAULT 0,
        discount_paise INTEGER NOT NULL DEFAULT 0,
        tax_rate_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
        tax_paise INTEGER NOT NULL DEFAULT 0,
        total_paise INTEGER NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'INR',
        status TEXT NOT NULL DEFAULT 'paid',
        issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_invoices_biz ON invoices(business_id, issued_at DESC);

      CREATE TABLE IF NOT EXISTS payment_webhooks (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL DEFAULT 'razorpay',
        event_id TEXT NOT NULL,
        event_type TEXT NOT NULL DEFAULT '',
        signature_valid BOOLEAN NOT NULL DEFAULT FALSE,
        payload JSONB NOT NULL DEFAULT '{}'::jsonb,
        status TEXT NOT NULL DEFAULT 'received',
        error_message TEXT,
        processed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (provider, event_id)
      );

      CREATE TABLE IF NOT EXISTS usage_records (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        subscription_id TEXT REFERENCES subscriptions(id) ON DELETE SET NULL,
        period_start TIMESTAMPTZ NOT NULL,
        period_end TIMESTAMPTZ NOT NULL,
        conversations_used INTEGER NOT NULL DEFAULT 0,
        conversation_limit INTEGER NOT NULL DEFAULT 500,
        warned_80_at TIMESTAMPTZ,
        paused_100_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (business_id, period_start)
      );
      CREATE INDEX IF NOT EXISTS idx_usage_records_biz_period ON usage_records(business_id, period_end DESC);

      CREATE TABLE IF NOT EXISTS usage_events (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        usage_record_id TEXT NOT NULL REFERENCES usage_records(id) ON DELETE CASCADE,
        customer_key TEXT NOT NULL,
        window_bucket TEXT NOT NULL,
        external_message_id TEXT,
        channel TEXT NOT NULL DEFAULT 'baileys',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (business_id, customer_key, window_bucket)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uniq_usage_events_ext_msg
        ON usage_events(business_id, external_message_id)
        WHERE external_message_id IS NOT NULL AND external_message_id <> '';

      CREATE TABLE IF NOT EXISTS whatsapp_connections (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        provider TEXT NOT NULL DEFAULT 'baileys',
        status TEXT NOT NULL DEFAULT 'disconnected',
        is_primary BOOLEAN NOT NULL DEFAULT TRUE,
        phone_number TEXT NOT NULL DEFAULT '',
        phone_number_id TEXT NOT NULL DEFAULT '',
        waba_id TEXT NOT NULL DEFAULT '',
        access_token_enc TEXT NOT NULL DEFAULT '',
        verify_token_enc TEXT NOT NULL DEFAULT '',
        webhook_verified_at TIMESTAMPTZ,
        last_connected_at TIMESTAMPTZ,
        last_error TEXT,
        risk_acknowledged_at TIMESTAMPTZ,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (business_id, provider)
      );
      CREATE INDEX IF NOT EXISTS idx_wa_conn_phone_id
        ON whatsapp_connections(phone_number_id)
        WHERE phone_number_id <> '';
      CREATE INDEX IF NOT EXISTS idx_wa_conn_biz_primary ON whatsapp_connections(business_id, is_primary);
    `
  }
];

async function seedRolesAndDefaults(tx) {
  const roles = [
    {
      key: 'super_admin',
      name: 'Super Admin',
      rank: 4,
      permissions: ['*']
    },
    {
      key: 'business_admin',
      name: 'Business Admin',
      rank: 3,
      permissions: [
        'business.manage', 'whatsapp.manage', 'staff.manage', 'settings.manage',
        'faq.manage', 'ratelist.manage', 'products.manage', 'appointments.manage',
        'bookings.manage', 'orders.manage', 'contacts.manage', 'inbox.manage',
        'campaigns.manage', 'templates.manage', 'automations.manage', 'analytics.view'
      ]
    },
    {
      key: 'staff',
      name: 'Staff',
      rank: 2,
      permissions: [
        'inbox.reply', 'inbox.takeover', 'appointments.manage', 'bookings.manage',
        'orders.manage', 'contacts.manage', 'tasks.manage', 'analytics.view'
      ]
    },
    {
      key: 'viewer',
      name: 'Viewer',
      rank: 1,
      permissions: ['read_only']
    }
  ];

  for (const r of roles) {
    await tx.query(
      `INSERT INTO roles (key, name, rank, permissions)
       VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (key) DO UPDATE SET name = EXCLUDED.name, rank = EXCLUDED.rank, permissions = EXCLUDED.permissions`,
      [r.key, r.name, r.rank, JSON.stringify(r.permissions)]
    );
  }

  // Ensure default super_admin exists
  const saEmail = env.SUPER_ADMIN_EMAIL.toLowerCase();
  const existingSa = await tx.query('SELECT id FROM users WHERE email = $1', [saEmail]);
  if (!existingSa.rows.length) {
    const hash = await bcrypt.hash(env.SUPER_ADMIN_PASSWORD, 10);
    await tx.query(
      `INSERT INTO users (id, business_id, email, name, password_hash, role_key, active)
       VALUES ($1, NULL, $2, $3, $4, 'super_admin', TRUE)`,
      [makeId('usr'), saEmail, 'ReplySetu Super Admin', hash]
    );
  }

  // Ensure default business exists so single-tenant legacy API keys & fresh installs work immediately
  const existingDefaultBiz = await tx.query("SELECT id FROM businesses WHERE id = 'default'");
  if (!existingDefaultBiz.rows.length) {
    const preset = BUSINESS_PRESETS.freelancer;
    const settings = {
      appName: env.APP_NAME,
      businessName: env.DEFAULT_BUSINESS_NAME,
      botName: 'ReplySetu Assistant',
      botIntroEnabled: true,
      introText: '',
      tone: 'professional',
      businessType: 'freelancer',
      businessTypeName: preset.name,
      businessAddress: '',
      googleMapsLink: '',
      slotsEnabled: true,
      timezone: 'Asia/Kolkata',
      availableSlotsWeekday: preset.slots.weekday,
      availableSlotsWeekend: preset.slots.weekend,
      availableSlots: preset.slots.weekday,
      aiEnabled: false,
      aiProvider: '',
      aiModel: '',
      aiEscalationOnUnknown: false
    };

    await tx.query(
      `INSERT INTO businesses (id, slug, name, business_type, status, subscription_plan, subscription_status, settings, integrations, sheet_token)
       VALUES ('default', 'default', $1, 'freelancer', 'active', 'enterprise', 'active', $2::jsonb, $3::jsonb, $4)`,
      [
        env.DEFAULT_BUSINESS_NAME,
        JSON.stringify(settings),
        JSON.stringify({ googleSheetsWebhook: '', zapierWebhook: '', makeWebhook: '' }),
        env.SHEET_TOKEN
      ]
    );

    const enabledSet = new Set(DEFAULT_MODULES_BY_TYPE.freelancer);
    for (const mod of ALL_MODULES) {
      await tx.query(
        `INSERT INTO business_modules (business_id, module_key, enabled)
         VALUES ('default', $1, $2) ON CONFLICT (business_id, module_key) DO NOTHING`,
        [mod.key, enabledSet.has(mod.key)]
      );
    }

    await tx.query(
      `INSERT INTO whatsapp_sessions (business_id, connection_status)
       VALUES ('default', 'disconnected') ON CONFLICT (business_id) DO NOTHING`
    );

    for (const rule of preset.automations) {
      await tx.query(
        `INSERT INTO automations (id, business_id, rule_id, type, keyword, keywords, message, enabled)
         VALUES ($1, 'default', $2, $3, $4, $5::jsonb, $6, $7)
         ON CONFLICT (business_id, rule_id) DO NOTHING`,
        [makeId('aut'), rule.id, rule.type, rule.keyword || '', JSON.stringify(rule.keywords || []), rule.message, rule.enabled !== false]
      );
    }

    for (const tpl of preset.templates) {
      await tx.query(
        `INSERT INTO templates (id, business_id, template_key, name, text)
         VALUES ($1, 'default', $2, $3, $4)
         ON CONFLICT (business_id, template_key) DO NOTHING`,
        [makeId('tpl'), tpl.id, tpl.name, tpl.text]
      );
    }

    // Create default business admin user
    const bizAdminEmail = 'admin@replysetu.local';
    const existingAdmin = await tx.query('SELECT id FROM users WHERE email = $1', [bizAdminEmail]);
    if (!existingAdmin.rows.length) {
      const adminHash = await bcrypt.hash(process.env.DEFAULT_ADMIN_PASSWORD || 'Maharaj@123', 10);
      await tx.query(
        `INSERT INTO users (id, business_id, email, name, password_hash, role_key, active)
         VALUES ($1, 'default', $2, $3, $4, 'business_admin', TRUE)`,
        [makeId('usr'), bizAdminEmail, 'Default Business Admin', adminHash]
      );
    }
  }

  // Default system settings
  await tx.query(
    `INSERT INTO system_settings (key, value)
     VALUES ('platform', $1::jsonb)
     ON CONFLICT (key) DO NOTHING`,
    [JSON.stringify({
      brandName: env.APP_NAME,
      tagline: env.APP_TAGLINE,
      allowSelfSignup: true,
      defaultPlan: 'starter',
      maxBusinesses: 500,
      trialDays: 7,
      graceDays: 3,
      trialConversationLimit: 200,
      taxRatePercent: env.GST_RATE_PERCENT || 0,
      customCategories: [],
      updatedAt: nowISO()
    })]
  );

  // Seed locked SaaS pricing plans & features (Starter, Growth, Business, Enterprise)
  // Uses ON CONFLICT DO NOTHING so Super Admin price edits are NEVER overwritten on restart.
  for (const plan of LOCKED_PLANS) {
    await tx.query(
      `INSERT INTO plans (
         id, slug, name, tagline, monthly_price_paise, annual_price_paise, setup_fee_paise,
         currency, is_custom, is_public, active, sort_order,
         conversation_limit, max_workflows, max_staff_accounts, max_whatsapp_connections, max_locations,
         allow_baileys, allow_cloud_api
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
       ON CONFLICT (id) DO NOTHING`,
      [
        plan.id, plan.slug, plan.name, plan.tagline,
        plan.monthly_price_paise, plan.annual_price_paise, plan.setup_fee_paise,
        plan.currency, plan.is_custom, plan.is_public, plan.active, plan.sort_order,
        plan.conversation_limit, plan.max_workflows, plan.max_staff_accounts,
        plan.max_whatsapp_connections, plan.max_locations,
        plan.allow_baileys, plan.allow_cloud_api
      ]
    );
    for (const [fKey, fEnabled] of Object.entries(plan.features || {})) {
      await tx.query(
        `INSERT INTO plan_features (plan_id, feature_key, enabled)
         VALUES ($1, $2, $3) ON CONFLICT (plan_id, feature_key) DO NOTHING`,
        [plan.id, fKey, !!fEnabled]
      );
    }
  }

  // Ensure every existing business has a default whatsapp_connections row (Baileys)
  await tx.query(
    `INSERT INTO whatsapp_connections (id, business_id, provider, status, is_primary)
     SELECT 'wac_' || id || '_baileys', id, 'baileys', 'disconnected', TRUE
     FROM businesses
     ON CONFLICT (business_id, provider) DO NOTHING`
  );
}

async function runMigrations() {
  await db.initDb();
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  for (const migration of MIGRATIONS) {
    const applied = await db.query('SELECT id FROM schema_migrations WHERE id = $1', [migration.id]);
    if (!applied.rows.length) {
      await db.exec(migration.sql);
      await db.query('INSERT INTO schema_migrations (id) VALUES ($1) ON CONFLICT (id) DO NOTHING', [migration.id]);
    }
  }

  await db.withTransaction(tx => seedRolesAndDefaults(tx));
}

module.exports = {
  runMigrations,
  MIGRATIONS
};
