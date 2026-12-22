const db = require('./client');
const { ALL_MODULES, DEFAULT_MODULES_BY_TYPE, BUSINESS_PRESETS } = require('../config/presets');
const { defaultThemeIdForCategory } = require('../config/themes');
const { makeId, cleanPhone, nowISO } = require('../utils/text');
const { normalizeSlot } = require('../utils/datetime');

async function getBusinessById(businessId) {
  const res = await db.query('SELECT * FROM businesses WHERE id = $1', [businessId]);
  return res.rows[0] || null;
}

async function getBusinessModules(businessId) {
  const res = await db.query(
    'SELECT module_key, enabled FROM business_modules WHERE business_id = $1',
    [businessId]
  );
  const map = {};
  for (const m of ALL_MODULES) map[m.key] = false;
  for (const row of res.rows) map[row.module_key] = !!row.enabled;
  return map;
}

async function isModuleEnabled(businessId, moduleKey) {
  const res = await db.query(
    'SELECT enabled FROM business_modules WHERE business_id = $1 AND module_key = $2',
    [businessId, moduleKey]
  );
  if (!res.rows.length) {
    return moduleKey === 'whatsapp_automation';
  }
  return !!res.rows[0].enabled;
}

async function setBusinessModules(businessId, modulesMap = {}) {
  for (const [key, enabled] of Object.entries(modulesMap)) {
    await db.query(
      `INSERT INTO business_modules (business_id, module_key, enabled, updated_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (business_id, module_key)
       DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = NOW()`,
      [businessId, key, !!enabled]
    );
  }
  return getBusinessModules(businessId);
}

async function createBusiness({
  name,
  slug,
  businessType = 'freelancer',
  subscriptionPlan = 'pro',
  phone = '',
  email = '',
  address = '',
  description = '',
  timezone = 'Asia/Kolkata',
  settings = {}
}) {
  const id = makeId('biz');
  const cleanSlug = (slug || name || id)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || id;
  const finalSlug = `${cleanSlug}-${Math.random().toString(36).slice(2, 6)}`;
  const preset = BUSINESS_PRESETS[businessType] || BUSINESS_PRESETS.freelancer;
  const sheetToken = makeId('sht') + Math.random().toString(36).slice(2, 10);
  const sysRes = await db.query("SELECT value FROM system_settings WHERE key = 'platform'");
  const platformConfig = sysRes.rows[0]?.value || {};
  const assignedThemeId = defaultThemeIdForCategory(businessType, platformConfig);

  const mergedSettings = {
    appName: 'BOT MAHARAJ',
    businessName: name,
    botName: `${name} Assistant`,
    botIntroEnabled: true,
    introText: '',
    tone: 'professional',
    businessType,
    businessTypeName: preset.name,
    businessAddress: address || '',
    googleMapsLink: '',
    slotsEnabled: true,
    timezone: timezone || 'Asia/Kolkata',
    availableSlotsWeekday: preset.slots.weekday,
    availableSlotsWeekend: preset.slots.weekend,
    availableSlots: preset.slots.weekday,
    aiEnabled: false,
    aiProvider: '',
    aiModel: '',
    aiEscalationOnUnknown: false,
    theme: {
      themeId: assignedThemeId,
      mode: platformConfig.defaultThemeMode || 'light',
      displayName: name,
      logoUrl: '',
      customColors: {}
    },
    ...settings
  };

  await db.withTransaction(async tx => {
    await tx.query(
      `INSERT INTO businesses (
         id, slug, name, business_type, status, subscription_plan, subscription_status,
         phone, email, address, description, timezone, settings, integrations, sheet_token
       ) VALUES ($1, $2, $3, $4, 'active', $5, 'active', $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13)`,
      [
        id,
        finalSlug,
        name,
        businessType,
        subscriptionPlan,
        phone || '',
        email || '',
        address || '',
        description || '',
        timezone || 'Asia/Kolkata',
        JSON.stringify(mergedSettings),
        JSON.stringify({ googleSheetsWebhook: '', zapierWebhook: '', makeWebhook: '' }),
        sheetToken
      ]
    );

    const enabledSet = new Set(DEFAULT_MODULES_BY_TYPE[businessType] || DEFAULT_MODULES_BY_TYPE.freelancer);
    for (const mod of ALL_MODULES) {
      await tx.query(
        `INSERT INTO business_modules (business_id, module_key, enabled)
         VALUES ($1, $2, $3)`,
        [id, mod.key, enabledSet.has(mod.key)]
      );
    }

    await tx.query(
      `INSERT INTO whatsapp_sessions (business_id, connection_status) VALUES ($1, 'disconnected')`,
      [id]
    );

    for (const rule of preset.automations || []) {
      await tx.query(
        `INSERT INTO automations (id, business_id, rule_id, type, keyword, keywords, message, enabled)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)`,
        [makeId('aut'), id, rule.id, rule.type, rule.keyword || '', JSON.stringify(rule.keywords || []), rule.message, rule.enabled !== false]
      );
    }

    for (const tpl of preset.templates || []) {
      await tx.query(
        `INSERT INTO templates (id, business_id, template_key, name, text)
         VALUES ($1, $2, $3, $4, $5)`,
        [makeId('tpl'), id, tpl.id, tpl.name, tpl.text]
      );
    }

    for (const faq of preset.faqs || []) {
      await tx.query(
        `INSERT INTO faqs (id, business_id, question, answer, category, language, active)
         VALUES ($1, $2, $3, $4, $5, $6, TRUE)`,
        [makeId('faq'), id, faq.question, faq.answer, faq.category || 'general', faq.language || 'english']
      );
    }
  });

  return getBusinessById(id);
}

async function upsertContact(businessId, jid, patch = {}) {
  const phone = patch.phone || cleanPhone(jid);
  const res = await db.query('SELECT * FROM contacts WHERE business_id = $1 AND jid = $2', [businessId, jid]);
  const existing = res.rows[0];

  if (!existing) {
    const id = makeId('cnt');
    const tags = Array.isArray(patch.tags) ? patch.tags : [];
    const ins = await db.query(
      `INSERT INTO contacts (
        id, business_id, jid, phone, name, status, tags, source, value, notes,
        next_follow_up_at, follow_up_note, preferred_language, last_message,
        last_direction, last_inbound_at, last_auto_reply_at, menu_shown_at, welcomed_at, extra
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10,
        $11, $12, $13, $14, $15, $16, $17, $18, $19, $20::jsonb
      )
      ON CONFLICT (business_id, jid) DO UPDATE SET
        name = COALESCE(NULLIF(EXCLUDED.name, ''), contacts.name),
        updated_at = NOW()
      RETURNING *`,
      [
        id, businessId, jid, phone,
        patch.name || '',
        patch.status || 'new',
        JSON.stringify(tags),
        patch.source || 'whatsapp',
        patch.value !== undefined ? String(patch.value) : '',
        patch.notes || '',
        patch.nextFollowUpAt || patch.next_follow_up_at || '',
        patch.followUpNote || patch.follow_up_note || '',
        patch.preferredLanguage || patch.preferred_language || 'english',
        patch.lastMessage || patch.last_message || '',
        patch.lastDirection || patch.last_direction || 'inbound',
        patch.lastInboundAt || patch.last_inbound_at || null,
        patch.lastAutoReplyAt || patch.last_auto_reply_at || null,
        patch.menuShownAt || patch.menu_shown_at || null,
        patch.welcomedAt || patch.welcomed_at || null,
        JSON.stringify(patch.extra || {})
      ]
    );
    return ins.rows[0];
  }

  const nextTags = patch.tags !== undefined
    ? (Array.isArray(patch.tags) ? patch.tags : existing.tags)
    : existing.tags;

  const upd = await db.query(
    `UPDATE contacts SET
      phone = $3,
      name = $4,
      status = $5,
      tags = $6::jsonb,
      source = $7,
      value = $8,
      notes = $9,
      next_follow_up_at = $10,
      follow_up_note = $11,
      preferred_language = $12,
      last_message = $13,
      last_direction = $14,
      last_inbound_at = $15,
      last_auto_reply_at = $16,
      menu_shown_at = $17,
      welcomed_at = $18,
      extra = $19::jsonb,
      updated_at = NOW()
     WHERE business_id = $1 AND jid = $2
     RETURNING *`,
    [
      businessId,
      jid,
      phone,
      patch.name !== undefined ? patch.name : existing.name,
      patch.status !== undefined ? patch.status : existing.status,
      JSON.stringify(nextTags || []),
      patch.source !== undefined ? patch.source : existing.source,
      patch.value !== undefined ? String(patch.value) : existing.value,
      patch.notes !== undefined ? patch.notes : existing.notes,
      (patch.nextFollowUpAt !== undefined ? patch.nextFollowUpAt : patch.next_follow_up_at) ?? existing.next_follow_up_at,
      (patch.followUpNote !== undefined ? patch.followUpNote : patch.follow_up_note) ?? existing.follow_up_note,
      (patch.preferredLanguage !== undefined ? patch.preferredLanguage : patch.preferred_language) ?? existing.preferred_language,
      (patch.lastMessage !== undefined ? patch.lastMessage : patch.last_message) ?? existing.last_message,
      (patch.lastDirection !== undefined ? patch.lastDirection : patch.last_direction) ?? existing.last_direction,
      (patch.lastInboundAt !== undefined ? patch.lastInboundAt : patch.last_inbound_at) ?? existing.last_inbound_at,
      (patch.lastAutoReplyAt !== undefined ? patch.lastAutoReplyAt : patch.last_auto_reply_at) ?? existing.last_auto_reply_at,
      (patch.menuShownAt !== undefined ? patch.menuShownAt : patch.menu_shown_at) ?? existing.menu_shown_at,
      (patch.welcomedAt !== undefined ? patch.welcomedAt : patch.welcomed_at) ?? existing.welcomed_at,
      JSON.stringify(patch.extra !== undefined ? { ...(existing.extra || {}), ...patch.extra } : (existing.extra || {}))
    ]
  );
  return upd.rows[0];
}

async function getConversation(businessId, jid) {
  const res = await db.query(
    'SELECT * FROM conversations WHERE business_id = $1 AND jid = $2',
    [businessId, jid]
  );
  return res.rows[0] || null;
}

async function upsertConversation(businessId, jid, patch = {}) {
  const existing = await getConversation(businessId, jid);
  if (!existing) {
    const id = makeId('conv');
    const ins = await db.query(
      `INSERT INTO conversations (
        id, business_id, jid, contact_id, flow_id, step_index, answers,
        awaiting_confirmation, bot_paused, human_takeover, assigned_staff_id,
        internal_notes, status, last_message_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12::jsonb,$13,NOW())
      ON CONFLICT (business_id, jid) DO UPDATE SET updated_at = NOW()
      RETURNING *`,
      [
        id,
        businessId,
        jid,
        patch.contactId || null,
        patch.flowId ?? null,
        patch.stepIndex ?? 0,
        JSON.stringify(patch.answers || {}),
        !!patch.awaitingConfirmation,
        !!patch.botPaused,
        !!patch.humanTakeover,
        patch.assignedStaffId || null,
        JSON.stringify(patch.internalNotes || []),
        patch.status || 'open'
      ]
    );
    return ins.rows[0];
  }

  const upd = await db.query(
    `UPDATE conversations SET
      contact_id = $3,
      flow_id = $4,
      step_index = $5,
      answers = $6::jsonb,
      awaiting_confirmation = $7,
      bot_paused = $8,
      human_takeover = $9,
      assigned_staff_id = $10,
      internal_notes = $11::jsonb,
      status = $12,
      last_message_at = COALESCE($13, last_message_at),
      updated_at = NOW()
     WHERE business_id = $1 AND jid = $2
     RETURNING *`,
    [
      businessId,
      jid,
      patch.contactId !== undefined ? patch.contactId : existing.contact_id,
      patch.flowId !== undefined ? patch.flowId : existing.flow_id,
      patch.stepIndex !== undefined ? patch.stepIndex : existing.step_index,
      JSON.stringify(patch.answers !== undefined ? patch.answers : (existing.answers || {})),
      patch.awaitingConfirmation !== undefined ? !!patch.awaitingConfirmation : existing.awaiting_confirmation,
      patch.botPaused !== undefined ? !!patch.botPaused : existing.bot_paused,
      patch.humanTakeover !== undefined ? !!patch.humanTakeover : existing.human_takeover,
      patch.assignedStaffId !== undefined ? patch.assignedStaffId : existing.assigned_staff_id,
      JSON.stringify(patch.internalNotes !== undefined ? patch.internalNotes : (existing.internal_notes || [])),
      patch.status !== undefined ? patch.status : existing.status,
      patch.touchLastMessage ? nowISO() : null
    ]
  );
  return upd.rows[0];
}

/**
 * Records a message idempotently. Returns { inserted: boolean, message: row|null }.
 * When external_id already exists for the business, returns { inserted: false }.
 */
async function recordMessage(businessId, msg) {
  const id = makeId('msg');
  const externalId = msg.externalId || msg.id || null;
  const res = await db.query(
    `INSERT INTO messages (
      id, business_id, external_id, jid, phone, direction, from_me,
      sender_type, staff_user_id, text, msg_type, delivery_status, error_message, created_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,COALESCE($14, NOW()))
    ON CONFLICT (business_id, external_id) WHERE external_id IS NOT NULL AND external_id <> ''
    DO NOTHING
    RETURNING *`,
    [
      id,
      businessId,
      externalId,
      msg.jid,
      msg.phone || cleanPhone(msg.jid),
      msg.direction || (msg.fromMe ? 'outbound' : 'inbound'),
      !!msg.fromMe,
      msg.senderType || (msg.fromMe ? 'bot' : 'customer'),
      msg.staffUserId || null,
      String(msg.text || ''),
      msg.msgType || 'text',
      msg.deliveryStatus || 'sent',
      msg.errorMessage || null,
      msg.createdAt || null
    ]
  );
  if (!res.rows.length) {
    return { inserted: false, message: null };
  }
  return { inserted: true, message: res.rows[0] };
}

async function getBookedAppointmentSlots(businessId, dateISO) {
  const res = await db.query(
    `SELECT slot_key, appointment_time, status FROM appointments
     WHERE business_id = $1 AND appointment_date = $2 AND status IN ('confirmed')`,
    [businessId, dateISO]
  );
  return res.rows.map(r => r.slot_key || r.appointment_time).filter(Boolean);
}

/**
 * Saves a PENDING appointment request (never confirmed until staff approves!).
 */
async function createPendingAppointment(businessId, data) {
  const id = makeId('apt');
  const slotKey = normalizeSlot(data.appointmentTime || data.time || '');
  const res = await db.query(
    `INSERT INTO appointments (
      id, business_id, jid, phone, patient_name, patient_phone, problem_service,
      appointment_date, appointment_time, slot_key, patient_type, status, details
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'pending',$12::jsonb)
    RETURNING *`,
    [
      id,
      businessId,
      data.jid || '',
      data.phone || cleanPhone(data.jid || ''),
      data.patientName || data.name || '',
      data.patientPhone || data.phone || '',
      data.problemService || data.concern || '',
      data.appointmentDate || data.date || '',
      data.appointmentTime || data.time || '',
      slotKey,
      data.patientType || 'new',
      JSON.stringify(data.details || data)
    ]
  );
  return res.rows[0];
}

/**
 * Transactional appointment status update with STRICT double-booking protection.
 */
async function updateAppointmentStatusTx(businessId, appointmentId, { status, staffUserId, staffNotes, appointmentDate, appointmentTime }) {
  return db.withTransaction(async tx => {
    const existingRes = await tx.query(
      'SELECT * FROM appointments WHERE id = $1 AND business_id = $2 FOR UPDATE',
      [appointmentId, businessId]
    );
    const existing = existingRes.rows[0];
    if (!existing) return { ok: false, error: 'Appointment not found', code: 404 };

    const targetDate = appointmentDate || existing.appointment_date;
    const targetTime = appointmentTime || existing.appointment_time;
    const targetSlotKey = normalizeSlot(targetTime);

    if (status === 'confirmed') {
      if (!targetDate || !targetSlotKey) {
        return { ok: false, error: 'Cannot confirm appointment without valid date and time', code: 400 };
      }
      // Lock any conflicting confirmed rows first
      const conflictRes = await tx.query(
        `SELECT id, patient_name FROM appointments
         WHERE business_id = $1 AND appointment_date = $2 AND slot_key = $3
           AND status = 'confirmed' AND id <> $4`,
        [businessId, targetDate, targetSlotKey, appointmentId]
      );
      if (conflictRes.rows.length > 0) {
        return {
          ok: false,
          error: `Slot ${targetDate} ${targetTime} is already confirmed for ${conflictRes.rows[0].patient_name || 'another patient'}`,
          code: 409
        };
      }
    }

    const upd = await tx.query(
      `UPDATE appointments SET
        status = $3,
        appointment_date = $4,
        appointment_time = $5,
        slot_key = $6,
        staff_notes = COALESCE($7, staff_notes),
        confirmed_by = CASE WHEN $3 = 'confirmed' THEN $8 ELSE confirmed_by END,
        confirmed_at = CASE WHEN $3 = 'confirmed' THEN NOW() ELSE confirmed_at END,
        updated_at = NOW()
       WHERE id = $1 AND business_id = $2
       RETURNING *`,
      [
        appointmentId,
        businessId,
        status,
        targetDate,
        targetTime,
        targetSlotKey,
        staffNotes !== undefined ? staffNotes : null,
        staffUserId || null
      ]
    );
    return { ok: true, appointment: upd.rows[0] };
  });
}

async function createPendingBooking(businessId, data) {
  const id = makeId('bkg');
  const slotKey = normalizeSlot(data.bookingTime || data.time || '');
  const res = await db.query(
    `INSERT INTO bookings (
      id, business_id, flow_id, booking_type, jid, phone, name,
      booking_date, booking_time, slot_key, guests, status, details
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'pending',$12::jsonb)
    RETURNING *`,
    [
      id,
      businessId,
      data.flowId || 'hotel_booking',
      data.bookingType || data.type || 'Booking',
      data.jid || '',
      data.phone || cleanPhone(data.jid || ''),
      data.name || '',
      data.bookingDate || data.date || '',
      data.bookingTime || data.time || '',
      slotKey,
      String(data.guests || data.people || ''),
      JSON.stringify(data.details || {})
    ]
  );
  return res.rows[0];
}

async function updateOrderStatusTx(businessId, orderId, { status, staffNotes, assignedStaffId, staffUserId }) {
  return db.withTransaction(async tx => {
    const existingRes = await tx.query(
      'SELECT * FROM orders WHERE id = $1 AND business_id = $2 FOR UPDATE',
      [orderId, businessId]
    );
    const existing = existingRes.rows[0];
    if (!existing) return { ok: false, code: 404, error: 'Order not found' };

    const items = Array.isArray(existing.items) ? existing.items : [];
    let nextStockDeducted = !!existing.stock_deducted;

    // Deduct stock atomically when transitioning into accepted (if not already deducted)
    if (status === 'accepted' && !existing.stock_deducted) {
      const checked = [];
      for (const item of items) {
        if (!item?.id) continue;
        const qty = Math.max(1, Number(item.quantity || 1) || 1);
        const prodRes = await tx.query(
          'SELECT id, name, stock_qty FROM products WHERE id = $1 AND business_id = $2 FOR UPDATE',
          [item.id, businessId]
        );
        const prod = prodRes.rows[0];
        if (prod && prod.stock_qty !== null && prod.stock_qty !== undefined) {
          const avail = Number(prod.stock_qty);
          if (avail < qty) {
            return {
              ok: false,
              code: 409,
              error: `Insufficient stock for "${prod.name}": only ${avail} available, order requires ${qty}.`
            };
          }
          checked.push({ id: prod.id, qty });
        }
      }
      for (const entry of checked) {
        await tx.query(
          'UPDATE products SET stock_qty = GREATEST(0, stock_qty - $3), updated_at = NOW() WHERE id = $1 AND business_id = $2',
          [entry.id, businessId, entry.qty]
        );
      }
      nextStockDeducted = true;
    } else if (['rejected', 'cancelled'].includes(status) && existing.stock_deducted) {
      // Restore stock automatically if an accepted order is cancelled/rejected
      for (const item of items) {
        if (!item?.id) continue;
        const qty = Math.max(1, Number(item.quantity || 1) || 1);
        await tx.query(
          'UPDATE products SET stock_qty = stock_qty + $3, updated_at = NOW() WHERE id = $1 AND business_id = $2 AND stock_qty IS NOT NULL',
          [item.id, businessId, qty]
        );
      }
      nextStockDeducted = false;
    }

    const upd = await tx.query(
      `UPDATE orders SET
        status = $3,
        staff_notes = COALESCE($4, staff_notes),
        assigned_staff_id = COALESCE($5, assigned_staff_id),
        confirmed_by = CASE WHEN $3 = 'accepted' THEN $6 ELSE confirmed_by END,
        confirmed_at = CASE WHEN $3 = 'accepted' THEN NOW() ELSE confirmed_at END,
        stock_deducted = $7,
        updated_at = NOW()
       WHERE id = $1 AND business_id = $2
       RETURNING *`,
      [orderId, businessId, status, staffNotes ?? null, assignedStaffId || null, staffUserId || null, nextStockDeducted]
    );
    return { ok: true, order: upd.rows[0] };
  });
}

async function createPendingOrder(businessId, data) {
  const id = data.id || makeId('ord');
  const idempotencyKey = data.idempotencyKey || null;
  const res = await db.query(
    `INSERT INTO orders (
      id, business_id, jid, phone, customer_name, customer_phone,
      items, items_summary, subtotal_amount, total_amount, delivery_address,
      order_type, status, idempotency_key, details
    ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,'pending',$13,$14::jsonb)
    ON CONFLICT (business_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL AND idempotency_key <> ''
    DO NOTHING
    RETURNING *`,
    [
      id,
      businessId,
      data.jid || '',
      data.phone || cleanPhone(data.jid || ''),
      data.customerName || data.name || '',
      data.customerPhone || data.phone || '',
      JSON.stringify(data.items || []),
      data.itemsSummary || '',
      String(data.subtotalAmount || data.totalAmount || '0'),
      String(data.totalAmount || '0'),
      data.deliveryAddress || data.address || '',
      data.orderType || 'delivery',
      idempotencyKey,
      JSON.stringify(data.details || {})
    ]
  );
  if (!res.rows.length && idempotencyKey) {
    const existing = await db.query(
      'SELECT * FROM orders WHERE business_id = $1 AND idempotency_key = $2',
      [businessId, idempotencyKey]
    );
    return { ...existing.rows[0], duplicatePrevented: true };
  }
  return res.rows[0];
}

async function enqueueJob(businessId, jobType, customerJid, payload = {}) {
  const id = makeId('job');
  const res = await db.query(
    `INSERT INTO job_queue (id, business_id, job_type, customer_jid, payload, status)
     VALUES ($1, $2, $3, $4, $5::jsonb, 'pending')
     RETURNING *`,
    [id, businessId, jobType, customerJid || '', JSON.stringify(payload)]
  );
  return res.rows[0];
}

async function claimPendingJobs(limit = 10) {
  return db.withTransaction(async tx => {
    const res = await tx.query(
      `SELECT * FROM job_queue
       WHERE status = 'pending' AND run_after <= NOW()
       ORDER BY created_at ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED`,
      [limit]
    );
    if (!res.rows.length) return [];
    const ids = res.rows.map(r => r.id);
    await tx.query(
      `UPDATE job_queue SET status = 'processing', attempts = attempts + 1, updated_at = NOW()
       WHERE id = ANY($1::text[])`,
      [ids]
    );
    return res.rows;
  });
}

async function markJobCompleted(jobId) {
  await db.query(
    `UPDATE job_queue SET status = 'completed', updated_at = NOW() WHERE id = $1`,
    [jobId]
  );
}

async function markJobFailed(jobId, errorMsg, retryDelaySec = 10) {
  const res = await db.query('SELECT attempts, max_attempts FROM job_queue WHERE id = $1', [jobId]);
  const job = res.rows[0];
  if (!job) return;
  if (job.attempts < job.max_attempts) {
    await db.query(
      `UPDATE job_queue SET status = 'pending', last_error = $2,
       run_after = NOW() + ($3 || ' seconds')::interval, updated_at = NOW()
       WHERE id = $1`,
      [jobId, String(errorMsg || 'error'), String(retryDelaySec * job.attempts)]
    );
  } else {
    await db.query(
      `UPDATE job_queue SET status = 'failed', last_error = $2, updated_at = NOW() WHERE id = $1`,
      [jobId, String(errorMsg || 'error')]
    );
  }
}

async function writeAuditLog({ businessId = null, userId = null, userEmail = '', userRole = '', action, resourceType = '', resourceId = '', details = {}, ipAddress = '' }) {
  try {
    await db.query(
      `INSERT INTO audit_logs (id, business_id, user_id, user_email, user_role, action, resource_type, resource_id, details, ip_address)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)`,
      [
        makeId('aud'),
        businessId,
        userId,
        userEmail,
        userRole,
        action,
        resourceType,
        String(resourceId || ''),
        JSON.stringify(details || {}),
        ipAddress
      ]
    );
  } catch (err) {
    console.error('[AUDIT_LOG_ERROR]', err.message);
  }
}

module.exports = {
  getBusinessById,
  getBusinessModules,
  isModuleEnabled,
  setBusinessModules,
  createBusiness,
  upsertContact,
  getConversation,
  upsertConversation,
  recordMessage,
  getBookedAppointmentSlots,
  createPendingAppointment,
  updateAppointmentStatusTx,
  createPendingBooking,
  createPendingOrder,
  updateOrderStatusTx,
  enqueueJob,
  claimPendingJobs,
  markJobCompleted,
  markJobFailed,
  writeAuditLog
};
