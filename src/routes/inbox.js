const express = require('express');
const db = require('../db/client');
const repo = require('../db/repositories');
const { sendTextUnified } = require('../whatsapp/connection-manager');
const { requireAuth, requireRole, requireModule } = require('../middleware/auth');
const { normalizeJid, nowISO } = require('../utils/text');

const router = express.Router();

router.use(requireAuth, requireModule('inbox'));

router.get('/conversations', async (req, res) => {
  const resRows = await db.query(
    `SELECT cv.*, c.name AS contact_name, c.phone, c.status AS lead_status, c.tags,
            c.last_message, c.last_direction, c.preferred_language,
            u.name AS assigned_staff_name
     FROM conversations cv
     LEFT JOIN contacts c ON c.business_id = cv.business_id AND c.jid = cv.jid
     LEFT JOIN users u ON u.id = cv.assigned_staff_id
     WHERE cv.business_id = $1
     ORDER BY cv.last_message_at DESC
     LIMIT 200`,
    [req.tenantId]
  );
  return res.json({ ok: true, conversations: resRows.rows });
});

router.get('/conversations/:jid/messages', async (req, res) => {
  const jid = normalizeJid(decodeURIComponent(req.params.jid));
  const [conv, contactRes, msgsRes] = await Promise.all([
    repo.getConversation(req.tenantId, jid),
    db.query('SELECT * FROM contacts WHERE business_id = $1 AND jid = $2', [req.tenantId, jid]),
    db.query(
      `SELECT m.*, u.name AS staff_name
       FROM messages m
       LEFT JOIN users u ON u.id = m.staff_user_id
       WHERE m.business_id = $1 AND m.jid = $2
       ORDER BY m.created_at ASC
       LIMIT 300`,
      [req.tenantId, jid]
    )
  ]);
  return res.json({
    ok: true,
    conversation: conv,
    contact: contactRes.rows[0] || null,
    messages: msgsRes.rows
  });
});

router.post('/conversations/:jid/reply', requireRole('staff'), async (req, res) => {
  try {
    const jid = normalizeJid(decodeURIComponent(req.params.jid));
    const text = String(req.body?.message || req.body?.text || '').trim();
    if (!text) return res.status(400).json({ ok: false, error: 'Message text is required' });

    // Pause bot automatically on manual staff reply if requested (default true)
    if (req.body?.pauseBot !== false) {
      await repo.upsertConversation(req.tenantId, jid, {
        botPaused: true,
        humanTakeover: true,
        assignedStaffId: req.auth.userId || undefined
      });
    }

    const result = await sendTextUnified(req.tenantId, jid, text, {
      senderType: 'staff',
      staffUserId: req.auth.userId,
      bypassThrottle: true
    });

    await repo.writeAuditLog({
      businessId: req.tenantId,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'inbox.staff_reply',
      resourceType: 'conversation',
      resourceId: jid,
      ipAddress: req.ip
    });

    return res.json({ ok: true, result });
  } catch (err) {
    return res.status(409).json({ ok: false, error: err.message });
  }
});

router.post('/conversations/:jid/takeover', requireRole('staff'), async (req, res) => {
  const jid = normalizeJid(decodeURIComponent(req.params.jid));
  const conv = await repo.upsertConversation(req.tenantId, jid, {
    botPaused: true,
    humanTakeover: true,
    assignedStaffId: req.auth.userId || null
  });
  await repo.writeAuditLog({
    businessId: req.tenantId,
    userId: req.auth.userId,
    userEmail: req.auth.email,
    userRole: req.auth.role,
    action: 'inbox.takeover',
    resourceType: 'conversation',
    resourceId: jid,
    ipAddress: req.ip
  });
  return res.json({ ok: true, conversation: conv });
});

router.post('/conversations/:jid/pause', requireRole('staff'), async (req, res) => {
  const jid = normalizeJid(decodeURIComponent(req.params.jid));
  const conv = await repo.upsertConversation(req.tenantId, jid, { botPaused: true });
  return res.json({ ok: true, conversation: conv });
});

router.post('/conversations/:jid/resume', requireRole('staff'), async (req, res) => {
  const jid = normalizeJid(decodeURIComponent(req.params.jid));
  const conv = await repo.upsertConversation(req.tenantId, jid, {
    botPaused: false,
    humanTakeover: false
  });
  await repo.writeAuditLog({
    businessId: req.tenantId,
    userId: req.auth.userId,
    userEmail: req.auth.email,
    userRole: req.auth.role,
    action: 'inbox.resume_bot',
    resourceType: 'conversation',
    resourceId: jid,
    ipAddress: req.ip
  });
  return res.json({ ok: true, conversation: conv });
});

router.post('/conversations/:jid/assign', requireRole('staff'), async (req, res) => {
  const jid = normalizeJid(decodeURIComponent(req.params.jid));
  const staffId = req.body?.staffId || null;
  if (staffId) {
    const u = await db.query('SELECT id FROM users WHERE id = $1 AND business_id = $2', [staffId, req.tenantId]);
    if (!u.rows.length) return res.status(404).json({ ok: false, error: 'Staff member not found in this business' });
  }
  const conv = await repo.upsertConversation(req.tenantId, jid, { assignedStaffId: staffId });
  return res.json({ ok: true, conversation: conv });
});

router.post('/conversations/:jid/notes', requireRole('staff'), async (req, res) => {
  const jid = normalizeJid(decodeURIComponent(req.params.jid));
  const noteText = String(req.body?.note || '').trim();
  if (!noteText) return res.status(400).json({ ok: false, error: 'Note text is required' });
  const existing = await repo.getConversation(req.tenantId, jid);
  const notes = [
    ...(existing?.internal_notes || []),
    { ts: nowISO(), author: req.auth.name || req.auth.email, note: noteText }
  ];
  const conv = await repo.upsertConversation(req.tenantId, jid, { internalNotes: notes });
  return res.json({ ok: true, conversation: conv });
});

module.exports = router;
