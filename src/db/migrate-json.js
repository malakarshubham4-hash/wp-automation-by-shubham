const fs = require('fs');
const path = require('path');
const db = require('./client');
const env = require('../config/env');
const { runMigrations } = require('./migrations');
const repo = require('./repositories');
const { makeId, cleanPhone } = require('../utils/text');
const { normalizeSlot } = require('../utils/datetime');

function findLegacyJsonPath(explicitPath = '') {
  const candidates = [
    explicitPath,
    path.join(env.DATA_DIR, 'crm.json'),
    path.join(env.LEGACY_DATA_DIR, 'crm.json')
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/**
 * Safely migrates records from legacy crm.json into PostgreSQL under business_id='default'
 * without deleting or modifying the original JSON file.
 */
async function migrateFromJson({ jsonPath = '', businessId = 'default' } = {}) {
  await runMigrations();

  const filePath = findLegacyJsonPath(jsonPath);
  if (!filePath) {
    return { ok: true, migrated: false, reason: 'No legacy crm.json found' };
  }

  const raw = fs.readFileSync(filePath, 'utf8');
  const legacy = JSON.parse(raw);
  const summary = {
    sourceFile: filePath,
    businessId,
    contacts: 0,
    messages: 0,
    bookings: 0,
    appointments: 0,
    products: 0,
    templates: 0,
    automations: 0,
    tasks: 0,
    campaigns: 0
  };

  // Preserve settings & integrations
  const biz = await repo.getBusinessById(businessId);
  if (biz) {
    const mergedSettings = { ...(biz.settings || {}), ...(legacy.settings || {}) };
    const mergedIntegrations = { ...(biz.integrations || {}), ...(legacy.integrations || {}) };
    await db.query(
      `UPDATE businesses SET
        name = COALESCE(NULLIF($2, ''), name),
        business_type = COALESCE(NULLIF($3, ''), business_type),
        settings = $4::jsonb,
        integrations = $5::jsonb,
        updated_at = NOW()
       WHERE id = $1`,
      [
        businessId,
        mergedSettings.businessName || '',
        mergedSettings.businessType || 'freelancer',
        JSON.stringify(mergedSettings),
        JSON.stringify(mergedIntegrations)
      ]
    );
  }

  // Contacts
  for (const [jid, c] of Object.entries(legacy.contacts || {})) {
    await repo.upsertContact(businessId, jid, c);
    summary.contacts++;
  }

  // Messages
  for (const m of (legacy.messages || []).slice().reverse()) {
    if (!m.jid) continue;
    const res = await repo.recordMessage(businessId, {
      id: m.id || undefined,
      jid: m.jid,
      phone: m.phone || cleanPhone(m.jid),
      fromMe: !!m.fromMe,
      direction: m.fromMe ? 'outbound' : 'inbound',
      senderType: m.fromMe ? 'bot' : 'customer',
      text: m.text || '',
      msgType: m.type || 'text',
      createdAt: m.timestamp || undefined
    });
    if (res.inserted) summary.messages++;
  }

  // Bookings & Clinic Appointments
  for (const b of legacy.bookings || []) {
    const statusMap = { new: 'pending', pending: 'pending', confirmed: 'confirmed', cancelled: 'cancelled', rejected: 'rejected', completed: 'completed' };
    const mappedStatus = statusMap[String(b.status || 'new').toLowerCase()] || 'pending';

    if (b.flowId === 'clinic_appointment') {
      const existing = await db.query('SELECT id FROM appointments WHERE id = $1', [b.id]);
      if (!existing.rows.length) {
        await db.query(
          `INSERT INTO appointments (
            id, business_id, jid, phone, patient_name, patient_phone, problem_service,
            appointment_date, appointment_time, slot_key, patient_type, status, details, created_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,COALESCE($14, NOW()))`,
          [
            b.id || makeId('apt'),
            businessId,
            b.jid || '',
            b.phone || '',
            b.name || b.details?.name || '',
            b.details?.phone || b.phone || '',
            b.details?.concern || b.details?.problem || '',
            b.date || '',
            b.time || '',
            normalizeSlot(b.time || ''),
            b.details?.patientType || 'new',
            mappedStatus,
            JSON.stringify(b.details || {}),
            b.createdAt || null
          ]
        );
        summary.appointments++;
      }
    } else {
      const existing = await db.query('SELECT id FROM bookings WHERE id = $1', [b.id]);
      if (!existing.rows.length) {
        await db.query(
          `INSERT INTO bookings (
            id, business_id, flow_id, booking_type, jid, phone, name,
            booking_date, booking_time, slot_key, guests, status, details, created_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,COALESCE($14, NOW()))`,
          [
            b.id || makeId('bkg'),
            businessId,
            b.flowId || 'hotel_booking',
            b.type || 'Booking',
            b.jid || '',
            b.phone || '',
            b.name || '',
            b.date || '',
            b.time || '',
            normalizeSlot(b.time || ''),
            String(b.details?.people || b.details?.guests || ''),
            mappedStatus,
            JSON.stringify(b.details || {}),
            b.createdAt || null
          ]
        );
        summary.bookings++;
      }
    }
  }

  // Products
  for (const p of legacy.products || []) {
    const pid = p.id || makeId('prd');
    const exists = await db.query('SELECT id FROM products WHERE id = $1', [pid]);
    if (!exists.rows.length) {
      await db.query(
        `INSERT INTO products (id, business_id, name, price, category, available)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [pid, businessId, p.name || 'Item', String(p.price || ''), p.category || 'General', p.available !== false]
      );
      summary.products++;
    }
  }

  // Templates
  for (const t of legacy.templates || []) {
    await db.query(
      `INSERT INTO templates (id, business_id, template_key, name, text)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (business_id, template_key) DO NOTHING`,
      [makeId('tpl'), businessId, t.id || makeId('key'), t.name || 'Template', t.text || '']
    );
    summary.templates++;
  }

  // Automations
  for (const a of legacy.automations || []) {
    await db.query(
      `INSERT INTO automations (id, business_id, rule_id, type, keyword, keywords, message, enabled)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8)
       ON CONFLICT (business_id, rule_id) DO NOTHING`,
      [makeId('aut'), businessId, a.id || makeId('rule'), a.type || 'keyword', a.keyword || '', JSON.stringify(a.keywords || []), a.message || '', a.enabled !== false]
    );
    summary.automations++;
  }

  // Tasks
  for (const tk of legacy.tasks || []) {
    const tid = tk.id || makeId('tsk');
    const exists = await db.query('SELECT id FROM tasks WHERE id = $1', [tid]);
    if (!exists.rows.length) {
      await db.query(
        `INSERT INTO tasks (id, business_id, title, phone, due_at, done)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [tid, businessId, tk.title || 'Follow up', tk.phone || '', tk.dueAt || '', !!tk.done]
      );
      summary.tasks++;
    }
  }

  // Campaigns
  for (const cp of legacy.campaigns || []) {
    const cid = cp.id || makeId('cmp');
    const exists = await db.query('SELECT id FROM campaigns WHERE id = $1', [cid]);
    if (!exists.rows.length) {
      await db.query(
        `INSERT INTO campaigns (id, business_id, name, message, recipients_count, sent_count, failed_count, results)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,
        [cid, businessId, cp.name || 'Campaign', cp.message || '', Number(cp.recipients || 0), Number(cp.sent || 0), Number(cp.failed || 0), JSON.stringify(cp.results || [])]
      );
      summary.campaigns++;
    }
  }

  return { ok: true, migrated: true, summary };
}

module.exports = {
  migrateFromJson,
  findLegacyJsonPath
};
