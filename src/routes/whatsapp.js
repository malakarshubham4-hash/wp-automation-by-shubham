const express = require('express');
const db = require('../db/client');
const repo = require('../db/repositories');
const waManager = require('../whatsapp/manager');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

router.get('/api/status', requireAuth, async (req, res) => {
  const status = waManager.getPublicStatus(req.tenantId);
  const [autoCnt, convCnt] = await Promise.all([
    db.query('SELECT COUNT(*)::int AS cnt FROM automations WHERE business_id = $1', [req.tenantId]),
    db.query('SELECT COUNT(*)::int AS cnt FROM conversations WHERE business_id = $1 AND flow_id IS NOT NULL', [req.tenantId])
  ]);
  return res.json({
    ok: true,
    ...status,
    automations: autoCnt.rows[0]?.cnt || 0,
    activeConversations: convCnt.rows[0]?.cnt || 0
  });
});

// Authenticated QR endpoint (fixes old public /qr.png exposure!)
router.get('/qr.png', requireAuth, (req, res) => {
  const buf = waManager.getQrBuffer(req.tenantId);
  if (!buf) {
    const status = waManager.getPublicStatus(req.tenantId);
    return res.status(404).json({ ok: false, error: 'QR not available', connection: status.connection });
  }
  res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': buf.length, 'Cache-Control': 'no-store' });
  return res.end(buf);
});

router.get('/api/qr', requireAuth, (req, res) => {
  const s = waManager.getTenantState(req.tenantId);
  return res.json({
    ok: true,
    connection: s.connection,
    qrAvailable: !!s.qrDataUrl,
    qrDataUrl: s.qrDataUrl || null,
    qrUpdatedAt: s.qrUpdatedAt
  });
});

router.post('/api/reconnect', requireAuth, requireRole('business_admin'), async (req, res) => {
  try {
    const mode = String(req.body?.mode || 'reconnect').toLowerCase();
    const status = await waManager.reconnect(req.tenantId, mode);
    await repo.writeAuditLog({
      businessId: req.tenantId,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'whatsapp.reconnect',
      resourceType: 'whatsapp_session',
      resourceId: req.tenantId,
      details: { mode },
      ipAddress: req.ip
    });
    return res.json({ ok: true, mode, ...status });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/api/logout', requireAuth, requireRole('business_admin'), async (req, res) => {
  try {
    await waManager.logout(req.tenantId);
    await repo.writeAuditLog({
      businessId: req.tenantId,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'whatsapp.logout',
      resourceType: 'whatsapp_session',
      resourceId: req.tenantId,
      ipAddress: req.ip
    });
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

module.exports = router;
