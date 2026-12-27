const express = require('express');
const db = require('../db/client');
const repo = require('../db/repositories');
const { sendTextUnified } = require('../whatsapp/connection-manager');
const { requireAuth, requireRole, requireModule } = require('../middleware/auth');
const { csvEscape } = require('../utils/text');
const { normalizeSlot, slotsForDate } = require('../utils/datetime');

const router = express.Router();

const ALLOWED_STATUSES = new Set([
  'pending', 'confirmed', 'rejected', 'cancelled', 'reschedule_requested', 'completed'
]);

function buildStaffDecisionMessage({ lang, kind, name, date, time, status, settings, reason }) {
  const bizName = settings?.businessName || 'Our Business';
  const address = String(settings?.businessAddress || '').trim();
  const maps = String(settings?.googleMapsLink || '').trim();
  const when = [date, time].filter(Boolean).join(' at ');

  if (status === 'confirmed') {
    let header;
    if (lang === 'hinglish') {
      header = `Dhanyavaad ${name}! ${bizName} mein aapki ${kind}${when ? ` (${when})` : ''} staff dwara CONFIRM kar di gayi hai.`;
    } else if (lang === 'hindi') {
      header = `धन्यवाद ${name}! ${bizName} में आपकी ${kind}${when ? ` (${when})` : ''} स्टाफ द्वारा कन्फर्म कर दी गई है।`;
    } else if (lang === 'benglish') {
      header = `Dhonnobad ${name}! ${bizName}-e apnar ${kind}${when ? ` (${when})` : ''} staff confirm korechen.`;
    } else {
      header = `Thank you ${name}! Your ${kind} at ${bizName}${when ? ` for ${when}` : ''} is now CONFIRMED by our team.`;
    }
    const lines = [header];
    if (address) lines.push(`Address: ${address}`);
    if (maps) lines.push(`Google Maps: ${maps}`);
    lines.push('We look forward to seeing you.');
    return lines.join('\n\n');
  }

  if (status === 'rejected' || status === 'cancelled') {
    const note = reason ? ` Reason: ${reason}.` : '';
    if (lang === 'hinglish') {
      return `Hi ${name}, aapki ${kind}${when ? ` (${when})` : ''} ${status} ho gayi hai.${note} Naya slot request karne ke liye APPOINTMENT ya BOOK reply karein.`;
    }
    if (lang === 'benglish') {
      return `Hi ${name}, apnar ${kind}${when ? ` (${when})` : ''} ${status} hoyeche.${note} Notun slot pete APPOINTMENT ba BOOK reply korun.`;
    }
    return `Hi ${name}, your ${kind}${when ? ` for ${when}` : ''} has been ${status}.${note} Reply APPOINTMENT or BOOK anytime to choose another slot.`;
  }

  if (status === 'reschedule_requested') {
    return `Hi ${name}, our team has requested to reschedule your ${kind}${when ? ` (${when})` : ''}.${reason ? ` Note: ${reason}` : ''} Please reply with your new preferred date & time.`;
  }

  return '';
}

// === DENTAL / CLINIC APPOINTMENTS ===
router.get('/appointments', requireAuth, requireModule('appointments'), async (req, res) => {
  const params = [req.tenantId];
  let sql = 'SELECT * FROM appointments WHERE business_id = $1';
  if (req.query.status) {
    params.push(String(req.query.status));
    sql += ` AND status = $${params.length}`;
  }
  if (req.query.date) {
    params.push(String(req.query.date));
    sql += ` AND appointment_date = $${params.length}`;
  }
  sql += ' ORDER BY appointment_date ASC, created_at DESC LIMIT 500';
  const r = await db.query(sql, params);
  return res.json({ ok: true, appointments: r.rows });
});

router.get('/appointments/slots', requireAuth, requireModule('appointments'), async (req, res) => {
  const date = String(req.query.date || '').trim();
  const biz = await repo.getBusinessById(req.tenantId);
  const booked = date ? await repo.getBookedAppointmentSlots(req.tenantId, date) : [];
  const available = slotsForDate(biz?.settings || {}, date || null, booked);
  return res.json({ ok: true, date, available, booked });
});

router.post('/appointments', requireAuth, requireModule('appointments'), requireRole('staff'), async (req, res) => {
  const patientName = String(req.body?.patientName || req.body?.name || '').trim();
  const patientPhone = String(req.body?.patientPhone || req.body?.phone || '').trim();
  const problemService = String(req.body?.problemService || req.body?.concern || '').trim();
  const appointmentDate = String(req.body?.appointmentDate || req.body?.date || '').trim();
  const appointmentTime = String(req.body?.appointmentTime || req.body?.time || '').trim();
  const patientType = req.body?.patientType === 'existing' ? 'existing' : 'new';

  if (!patientName || !patientPhone || !appointmentDate || !appointmentTime) {
    return res.status(400).json({ ok: false, error: 'patientName, patientPhone, appointmentDate, and appointmentTime are required' });
  }

  const apt = await repo.createPendingAppointment(req.tenantId, {
    jid: patientPhone ? `${patientPhone.replace(/\D/g, '')}@s.whatsapp.net` : '',
    phone: patientPhone.replace(/\D/g, ''),
    patientName,
    patientPhone,
    problemService,
    appointmentDate,
    appointmentTime,
    patientType
  });

  return res.status(201).json({ ok: true, appointment: apt });
});

router.put('/appointments/:id/status', requireAuth, requireModule('appointments'), requireRole('staff'), async (req, res) => {
  const status = String(req.body?.status || '').toLowerCase();
  if (!ALLOWED_STATUSES.has(status)) {
    return res.status(400).json({ ok: false, error: 'Invalid appointment status' });
  }

  const txRes = await repo.updateAppointmentStatusTx(req.tenantId, req.params.id, {
    status,
    staffUserId: req.auth.userId,
    staffNotes: req.body?.staffNotes,
    appointmentDate: req.body?.appointmentDate,
    appointmentTime: req.body?.appointmentTime
  });

  if (!txRes.ok) {
    return res.status(txRes.code || 400).json({ ok: false, error: txRes.error });
  }

  const apt = txRes.appointment;
  await repo.writeAuditLog({
    businessId: req.tenantId,
    userId: req.auth.userId,
    userEmail: req.auth.email,
    userRole: req.auth.role,
    action: `appointment.${status}`,
    resourceType: 'appointment',
    resourceId: apt.id,
    details: { date: apt.appointment_date, time: apt.appointment_time },
    ipAddress: req.ip
  });

  // Notify patient on WhatsApp ONLY after explicit staff action
  let waNotified = false;
  let waError = null;
  if (apt.jid && ['confirmed', 'rejected', 'cancelled', 'reschedule_requested'].includes(status)) {
    try {
      const biz = await repo.getBusinessById(req.tenantId);
      const contactRes = await db.query('SELECT preferred_language FROM contacts WHERE business_id = $1 AND jid = $2', [req.tenantId, apt.jid]);
      const lang = contactRes.rows[0]?.preferred_language || 'english';
      const msg = buildStaffDecisionMessage({
        lang,
        kind: 'appointment',
        name: apt.patient_name,
        date: apt.appointment_date,
        time: apt.appointment_time,
        status,
        settings: biz?.settings || {},
        reason: req.body?.staffNotes || ''
      });
      if (msg) {
        await sendTextUnified(req.tenantId, apt.jid, msg, { senderType: 'staff', staffUserId: req.auth.userId, bypassThrottle: true });
        waNotified = true;
      }
    } catch (err) {
      waError = err.message;
    }
  }

  return res.json({ ok: true, appointment: apt, waNotified, waError });
});

// === GENERAL BOOKINGS (Backward-compatible /api/bookings) ===
router.get('/bookings', requireAuth, requireModule('bookings'), async (req, res) => {
  const params = [req.tenantId];
  let sql = 'SELECT * FROM bookings WHERE business_id = $1';
  if (req.query.status) {
    params.push(String(req.query.status));
    sql += ` AND status = $${params.length}`;
  }
  if (req.query.type) {
    params.push(`%${String(req.query.type).toLowerCase()}%`);
    sql += ` AND LOWER(booking_type) LIKE $${params.length}`;
  }
  sql += ' ORDER BY created_at DESC LIMIT 500';
  const r = await db.query(sql, params);
  // Map camelCase aliases for backward compatibility with existing scripts
  const bookings = r.rows.map(b => ({
    ...b,
    type: b.booking_type,
    date: b.booking_date,
    time: b.booking_time,
    createdAt: b.created_at
  }));
  return res.json({ ok: true, bookings });
});

router.put('/bookings/:id', requireAuth, requireModule('bookings'), requireRole('staff'), async (req, res) => {
  const status = String(req.body?.status || '').toLowerCase();
  if (status && !ALLOWED_STATUSES.has(status)) {
    return res.status(400).json({ ok: false, error: 'Invalid booking status' });
  }

  const existing = await db.query('SELECT * FROM bookings WHERE id = $1 AND business_id = $2', [req.params.id, req.tenantId]);
  if (!existing.rows.length) return res.status(404).json({ ok: false, error: 'Booking not found' });

  const b = existing.rows[0];
  const nextStatus = status || b.status;
  const nextDate = req.body?.date || req.body?.booking_date || b.booking_date;
  const nextTime = req.body?.time || req.body?.booking_time || b.booking_time;

  const upd = await db.query(
    `UPDATE bookings SET
      status = $3,
      booking_date = $4,
      booking_time = $5,
      slot_key = $6,
      staff_notes = COALESCE($7, staff_notes),
      confirmed_by = CASE WHEN $3 = 'confirmed' THEN $8 ELSE confirmed_by END,
      confirmed_at = CASE WHEN $3 = 'confirmed' THEN NOW() ELSE confirmed_at END,
      updated_at = NOW()
     WHERE id = $1 AND business_id = $2
     RETURNING *`,
    [req.params.id, req.tenantId, nextStatus, nextDate, nextTime, normalizeSlot(nextTime), req.body?.staffNotes ?? null, req.auth.userId || null]
  );

  const updatedBooking = upd.rows[0];
  let waNotified = false;
  if (updatedBooking.jid && ['confirmed', 'rejected', 'cancelled'].includes(nextStatus)) {
    try {
      const biz = await repo.getBusinessById(req.tenantId);
      const contactRes = await db.query('SELECT preferred_language FROM contacts WHERE business_id = $1 AND jid = $2', [req.tenantId, updatedBooking.jid]);
      const lang = contactRes.rows[0]?.preferred_language || 'english';
      const msg = buildStaffDecisionMessage({
        lang,
        kind: updatedBooking.booking_type || 'booking',
        name: updatedBooking.name,
        date: updatedBooking.booking_date,
        time: updatedBooking.booking_time,
        status: nextStatus,
        settings: biz?.settings || {},
        reason: req.body?.staffNotes || ''
      });
      if (msg) {
        await sendTextUnified(req.tenantId, updatedBooking.jid, msg, { senderType: 'staff', staffUserId: req.auth.userId, bypassThrottle: true });
        waNotified = true;
      }
    } catch (_) {}
  }

  return res.json({ ok: true, booking: updatedBooking, waNotified });
});

router.get('/bookings.csv', requireAuth, requireModule('bookings'), async (req, res) => {
  const r = await db.query('SELECT * FROM bookings WHERE business_id = $1 ORDER BY created_at DESC', [req.tenantId]);
  const headers = ['created_at', 'booking_type', 'status', 'phone', 'name', 'booking_date', 'booking_time', 'guests', 'details'];
  const csv = [
    headers.join(','),
    ...r.rows.map(b => headers.map(h => csvEscape(h === 'details' ? JSON.stringify(b.details || {}) : b[h])).join(','))
  ].join('\n');
  res.setHeader('content-type', 'text/csv; charset=utf-8');
  res.setHeader('content-disposition', 'attachment; filename=bookings.csv');
  return res.send(csv);
});

module.exports = router;
