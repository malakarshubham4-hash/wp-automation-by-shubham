const express = require('express');
const db = require('../db/client');
const { requireAuth } = require('../middleware/auth');
const { clinicTodayISO } = require('../utils/datetime');

const router = express.Router();

router.get('/analytics', requireAuth, async (req, res) => {
  const bizId = req.tenantId;
  const [contactsRes, msgsRes, aptsRes, bookingsRes, ordersRes, campaignsRes, productsRes, faqsRes] = await Promise.all([
    db.query('SELECT status, tags, next_follow_up_at FROM contacts WHERE business_id = $1', [bizId]),
    db.query('SELECT from_me, created_at FROM messages WHERE business_id = $1', [bizId]),
    db.query('SELECT status FROM appointments WHERE business_id = $1', [bizId]),
    db.query('SELECT status FROM bookings WHERE business_id = $1', [bizId]),
    db.query('SELECT status, total_amount, created_at FROM orders WHERE business_id = $1', [bizId]),
    db.query('SELECT COUNT(*)::int AS cnt FROM campaigns WHERE business_id = $1', [bizId]),
    db.query('SELECT COUNT(*)::int AS cnt FROM products WHERE business_id = $1', [bizId]),
    db.query('SELECT COUNT(*)::int AS cnt FROM faqs WHERE business_id = $1', [bizId])
  ]);

  const contacts = contactsRes.rows;
  const msgs = msgsRes.rows;
  const today = clinicTodayISO();

  const byStatus = contacts.reduce((a, c) => {
    const k = c.status || 'new';
    a[k] = (a[k] || 0) + 1;
    return a;
  }, {});

  const byTag = contacts.flatMap(c => c.tags || []).reduce((a, t) => {
    a[t] = (a[t] || 0) + 1;
    return a;
  }, {});

  // 7-day message trend
  const dailyMap = {};
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    dailyMap[d] = { date: d, inbound: 0, outbound: 0 };
  }
  for (const m of msgs) {
    const d = new Date(m.created_at).toISOString().slice(0, 10);
    if (dailyMap[d]) {
      if (m.from_me) dailyMap[d].outbound++;
      else dailyMap[d].inbound++;
    }
  }

  const todayOrders = ordersRes.rows.filter(o => new Date(o.created_at).toISOString().slice(0, 10) === today).length;
  const pendingOrders = ordersRes.rows.filter(o => o.status === 'pending').length;
  const acceptedOrders = ordersRes.rows.filter(o => ['accepted', 'confirmed', 'preparing', 'ready', 'out_for_delivery'].includes(o.status)).length;
  const completedOrders = ordersRes.rows.filter(o => o.status === 'completed').length;
  const verifiedRevenue = ordersRes.rows
    .filter(o => ['accepted', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'completed'].includes(o.status))
    .reduce((sum, o) => sum + (Number(o.total_amount) || 0), 0);

  return res.json({
    ok: true,
    analytics: {
      contacts: contacts.length,
      messages: msgs.length,
      inbound: msgs.filter(m => !m.from_me).length,
      outbound: msgs.filter(m => m.from_me).length,
      dueFollowUps: contacts.filter(c => c.next_follow_up_at && String(c.next_follow_up_at).slice(0, 10) <= today).length,
      campaigns: campaignsRes.rows[0]?.cnt || 0,
      bookings: bookingsRes.rows.length,
      pendingBookings: bookingsRes.rows.filter(b => b.status === 'pending').length,
      appointments: aptsRes.rows.length,
      pendingAppointments: aptsRes.rows.filter(a => a.status === 'pending').length,
      confirmedAppointments: aptsRes.rows.filter(a => a.status === 'confirmed').length,
      orders: ordersRes.rows.length,
      todayOrders,
      pendingOrders,
      acceptedOrders,
      completedOrders,
      totalRevenue: verifiedRevenue,
      products: productsRes.rows[0]?.cnt || 0,
      faqs: faqsRes.rows[0]?.cnt || 0,
      byStatus,
      byTag,
      dailyMessages: Object.values(dailyMap)
    }
  });
});

router.get('/audit-logs', requireAuth, async (req, res) => {
  const r = await db.query(
    'SELECT * FROM audit_logs WHERE business_id = $1 ORDER BY created_at DESC LIMIT 100',
    [req.tenantId]
  );
  return res.json({ ok: true, logs: r.rows });
});

module.exports = router;
