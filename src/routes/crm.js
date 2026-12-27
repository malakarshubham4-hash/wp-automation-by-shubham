const express = require('express');
const db = require('../db/client');
const repo = require('../db/repositories');
const { sendTextUnified } = require('../whatsapp/connection-manager');
const { requireAuth, requireRole, requireModule } = require('../middleware/auth');
const { normalizeJid, cleanPhone, renderTemplate, csvEscape, makeId, sleep } = require('../utils/text');

const router = express.Router();

router.get('/messages', requireAuth, async (req, res) => {
  const r = await db.query(
    'SELECT * FROM messages WHERE business_id = $1 ORDER BY created_at DESC LIMIT 200',
    [req.tenantId]
  );
  const messages = r.rows.map(m => ({ ...m, fromMe: m.from_me, timestamp: m.created_at }));
  return res.json({ ok: true, messages });
});

router.get('/contacts', requireAuth, requireModule('crm'), async (req, res) => {
  const params = [req.tenantId];
  let sql = 'SELECT * FROM contacts WHERE business_id = $1';
  if (req.query.status) {
    params.push(String(req.query.status));
    sql += ` AND status = $${params.length}`;
  }
  sql += ' ORDER BY updated_at DESC LIMIT 1000';
  const r = await db.query(sql, params);
  let contacts = r.rows.map(c => ({ ...c, nextFollowUpAt: c.next_follow_up_at, followUpNote: c.follow_up_note, lastMessage: c.last_message }));
  if (req.query.tag) {
    contacts = contacts.filter(c => (c.tags || []).includes(String(req.query.tag)));
  }
  if (req.query.q) {
    const q = String(req.query.q).toLowerCase();
    contacts = contacts.filter(c => JSON.stringify(c).toLowerCase().includes(q));
  }
  return res.json({ ok: true, contacts });
});

router.get('/contacts.csv', requireAuth, requireModule('crm'), async (req, res) => {
  const r = await db.query('SELECT * FROM contacts WHERE business_id = $1 ORDER BY updated_at DESC', [req.tenantId]);
  const headers = ['phone', 'name', 'status', 'tags', 'source', 'value', 'next_follow_up_at', 'notes', 'last_message', 'updated_at'];
  const csv = [
    headers.join(','),
    ...r.rows.map(c => headers.map(h => csvEscape(Array.isArray(c[h]) ? c[h].join('|') : c[h])).join(','))
  ].join('\n');
  res.setHeader('content-type', 'text/csv; charset=utf-8');
  res.setHeader('content-disposition', 'attachment; filename=contacts.csv');
  return res.send(csv);
});

router.post('/contacts', requireAuth, requireModule('crm'), requireRole('staff'), async (req, res) => {
  try {
    const jid = normalizeJid(req.body?.jid || req.body?.phone || req.body?.to);
    const contact = await repo.upsertContact(req.tenantId, jid, req.body || {});
    return res.json({ ok: true, contact });
  } catch (err) {
    return res.status(400).json({ ok: false, error: err.message });
  }
});

router.delete('/contacts/:jid', requireAuth, requireModule('crm'), requireRole('staff'), async (req, res) => {
  const jid = normalizeJid(decodeURIComponent(req.params.jid));
  await db.query('DELETE FROM contacts WHERE business_id = $1 AND jid = $2', [req.tenantId, jid]);
  return res.json({ ok: true });
});

router.get('/followups', requireAuth, requireModule('leads'), async (req, res) => {
  const r = await db.query(
    `SELECT * FROM contacts WHERE business_id = $1 AND next_follow_up_at <> '' ORDER BY next_follow_up_at ASC`,
    [req.tenantId]
  );
  const followUps = r.rows.map(c => ({ ...c, nextFollowUpAt: c.next_follow_up_at, followUpNote: c.follow_up_note }));
  return res.json({ ok: true, followUps });
});

router.post('/followups', requireAuth, requireModule('leads'), requireRole('staff'), async (req, res) => {
  try {
    const jid = normalizeJid(req.body?.jid || req.body?.phone || req.body?.to);
    const contact = await repo.upsertContact(req.tenantId, jid, {
      nextFollowUpAt: req.body?.nextFollowUpAt || req.body?.date || '',
      followUpNote: req.body?.note || req.body?.followUpNote || ''
    });
    return res.json({ ok: true, contact });
  } catch (err) {
    return res.status(400).json({ ok: false, error: err.message });
  }
});

router.get('/tasks', requireAuth, requireModule('leads'), async (req, res) => {
  const r = await db.query('SELECT * FROM tasks WHERE business_id = $1 ORDER BY done ASC, created_at DESC', [req.tenantId]);
  const tasks = r.rows.map(t => ({ ...t, dueAt: t.due_at }));
  return res.json({ ok: true, tasks });
});

router.post('/tasks', requireAuth, requireModule('leads'), requireRole('staff'), async (req, res) => {
  const id = req.body?.id || makeId('tsk');
  const ins = await db.query(
    `INSERT INTO tasks (id, business_id, title, phone, due_at, done)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [id, req.tenantId, req.body?.title || 'Follow up', req.body?.phone || '', req.body?.dueAt || req.body?.date || '', !!req.body?.done]
  );
  return res.json({ ok: true, task: ins.rows[0] });
});

router.put('/tasks/:id', requireAuth, requireModule('leads'), requireRole('staff'), async (req, res) => {
  const upd = await db.query(
    `UPDATE tasks SET
      title = COALESCE($3, title),
      done = COALESCE($4, done),
      due_at = COALESCE($5, due_at),
      updated_at = NOW()
     WHERE id = $1 AND business_id = $2 RETURNING *`,
    [req.params.id, req.tenantId, req.body?.title ?? null, req.body?.done !== undefined ? !!req.body.done : null, req.body?.dueAt ?? null]
  );
  if (!upd.rows.length) return res.status(404).json({ ok: false, error: 'Task not found' });
  const all = await db.query('SELECT * FROM tasks WHERE business_id = $1 ORDER BY done ASC, created_at DESC', [req.tenantId]);
  return res.json({ ok: true, tasks: all.rows });
});

router.get('/templates', requireAuth, requireModule('templates'), async (req, res) => {
  const r = await db.query('SELECT * FROM templates WHERE business_id = $1 ORDER BY created_at DESC', [req.tenantId]);
  return res.json({ ok: true, templates: r.rows });
});

router.post('/templates', requireAuth, requireModule('templates'), requireRole('business_admin'), async (req, res) => {
  const name = String(req.body?.name || 'Untitled').trim();
  const text = String(req.body?.text || '').trim();
  const key = req.body?.templateKey || req.body?.id || makeId('tpl');
  const id = makeId('tpl');
  const ins = await db.query(
    `INSERT INTO templates (id, business_id, template_key, name, text)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (business_id, template_key) DO UPDATE SET name=EXCLUDED.name, text=EXCLUDED.text, updated_at=NOW()
     RETURNING *`,
    [id, req.tenantId, key, name, text]
  );
  return res.json({ ok: true, template: ins.rows[0] });
});

router.put('/templates/:id', requireAuth, requireModule('templates'), requireRole('business_admin'), async (req, res) => {
  await db.query(
    `UPDATE templates SET name = COALESCE($3, name), text = COALESCE($4, text), updated_at = NOW()
     WHERE id = $1 AND business_id = $2`,
    [req.params.id, req.tenantId, req.body?.name ?? null, req.body?.text ?? null]
  );
  const all = await db.query('SELECT * FROM templates WHERE business_id = $1 ORDER BY created_at DESC', [req.tenantId]);
  return res.json({ ok: true, templates: all.rows });
});

router.delete('/templates/:id', requireAuth, requireModule('templates'), requireRole('business_admin'), async (req, res) => {
  await db.query('DELETE FROM templates WHERE id = $1 AND business_id = $2', [req.params.id, req.tenantId]);
  return res.json({ ok: true });
});

router.get('/campaigns', requireAuth, requireModule('campaigns'), async (req, res) => {
  const r = await db.query('SELECT * FROM campaigns WHERE business_id = $1 ORDER BY created_at DESC', [req.tenantId]);
  const campaigns = r.rows.map(c => ({ ...c, sent: c.sent_count, failed: c.failed_count, createdAt: c.created_at }));
  return res.json({ ok: true, campaigns });
});

router.post('/campaigns', requireAuth, requireModule('campaigns'), requireRole('staff'), async (req, res) => {
  const biz = await repo.getBusinessById(req.tenantId);
  const contactsRes = await db.query('SELECT * FROM contacts WHERE business_id = $1', [req.tenantId]);
  const allContacts = contactsRes.rows;

  let recipients = Array.isArray(req.body?.recipients) ? req.body.recipients : [];
  if (!recipients.length && req.body?.tag) {
    recipients = allContacts.filter(c => (c.tags || []).includes(req.body.tag)).map(c => c.jid);
  } else if (!recipients.length && req.body?.status) {
    recipients = allContacts.filter(c => c.status === req.body.status).map(c => c.jid);
  } else if (!recipients.length && !req.body?.tag && !req.body?.status) {
    recipients = allContacts.map(c => c.jid);
  }

  let rawMessage = req.body?.message || '';
  if (!rawMessage && req.body?.templateId) {
    const tRes = await db.query('SELECT text FROM templates WHERE id = $1 AND business_id = $2', [req.body.templateId, req.tenantId]);
    rawMessage = tRes.rows[0]?.text || '';
  }

  const delayMs = Math.max(Number(req.body?.delayMs || 2500), 100);
  const campId = makeId('cmp');
  let sent = 0;
  let failed = 0;
  const results = [];

  for (const to of recipients) {
    try {
      const target = normalizeJid(to);
      const c = allContacts.find(x => x.jid === target) || { phone: cleanPhone(target) };
      const msg = renderTemplate(rawMessage, c, biz?.settings || {});
      const r = await sendTextUnified(req.tenantId, target, msg, { senderType: 'staff', staffUserId: req.auth.userId });
      sent++;
      results.push({ to: target, ok: true, id: r.id });
    } catch (err) {
      failed++;
      results.push({ to, ok: false, error: err.message });
    }
    if (recipients.length > 1) await sleep(delayMs);
  }

  const ins = await db.query(
    `INSERT INTO campaigns (id, business_id, name, filter_type, filter_value, message, recipients_count, sent_count, failed_count, results, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11) RETURNING *`,
    [
      campId, req.tenantId, req.body?.name || 'Campaign',
      req.body?.tag ? 'tag' : (req.body?.status ? 'status' : 'all'),
      req.body?.tag || req.body?.status || '',
      rawMessage, recipients.length, sent, failed, JSON.stringify(results), req.auth.userId || null
    ]
  );

  return res.json({ ok: true, campaign: { ...ins.rows[0], sent, failed } });
});

router.post('/send', requireAuth, requireRole('staff'), async (req, res) => {
  try {
    const to = req.body?.to || req.body?.phone || req.body?.jid;
    const message = req.body?.message || req.body?.text;
    const result = await sendTextUnified(req.tenantId, to, message, {
      senderType: 'staff',
      staffUserId: req.auth.userId
    });
    return res.json({ ok: true, result });
  } catch (err) {
    return res.status(409).json({ ok: false, error: err.message });
  }
});

router.post('/broadcast', requireAuth, requireRole('staff'), async (req, res) => {
  const recipients = Array.isArray(req.body?.recipients) ? req.body.recipients : [];
  const message = String(req.body?.message || '').trim();
  const delayMs = Math.max(Number(req.body?.delayMs || 2500), 100);
  if (!recipients.length || !message) {
    return res.status(400).json({ ok: false, error: 'recipients[] and message are required' });
  }
  const results = [];
  for (const to of recipients) {
    try {
      const r = await sendTextUnified(req.tenantId, to, message, { senderType: 'staff', staffUserId: req.auth.userId });
      results.push({ to, ok: true, result: r });
    } catch (err) {
      results.push({ to, ok: false, error: err.message });
    }
    if (recipients.length > 1) await sleep(delayMs);
  }
  return res.json({ ok: true, results });
});

module.exports = router;
