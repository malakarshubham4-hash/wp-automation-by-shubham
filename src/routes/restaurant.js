const express = require('express');
const db = require('../db/client');
const repo = require('../db/repositories');
const waManager = require('../whatsapp/manager');
const { requireAuth, requireRole } = require('../middleware/auth');
const { uploadPdfMiddleware, uploadLimiter } = require('../middleware/security');
const { extractMenuFromPdfBuffer } = require('../utils/pdf-menu');
const { makeId } = require('../utils/text');

const router = express.Router();

// === PRODUCTS / RESTAURANT MENU ===
router.get('/products', requireAuth, async (req, res) => {
  const r = await db.query(
    'SELECT * FROM products WHERE business_id = $1 ORDER BY sort_order ASC, category ASC, name ASC',
    [req.tenantId]
  );
  return res.json({ ok: true, products: r.rows });
});

router.post('/products', requireAuth, requireRole('business_admin'), async (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ ok: false, error: 'Product name is required' });

  const id = req.body?.id || makeId('prd');
  const price = String(req.body?.price || '').trim();
  const category = String(req.body?.category || 'General').trim();
  const description = String(req.body?.description || '').trim();
  const imageUrl = String(req.body?.imageUrl || req.body?.image_url || '').trim();
  const vegType = ['veg', 'non-veg', 'unknown'].includes(req.body?.vegType || req.body?.veg_type)
    ? (req.body?.vegType || req.body?.veg_type)
    : 'unknown';
  const specialOffer = String(req.body?.specialOffer || req.body?.special_offer || '').trim();
  const available = req.body?.available !== false;

  const existing = await db.query('SELECT id FROM products WHERE id = $1 AND business_id = $2', [id, req.tenantId]);
  let product;
  if (existing.rows.length) {
    const upd = await db.query(
      `UPDATE products SET name=$3, description=$4, price=$5, category=$6, image_url=$7,
       veg_type=$8, special_offer=$9, available=$10, updated_at=NOW()
       WHERE id=$1 AND business_id=$2 RETURNING *`,
      [id, req.tenantId, name, description, price, category, imageUrl, vegType, specialOffer, available]
    );
    product = upd.rows[0];
  } else {
    const ins = await db.query(
      `INSERT INTO products (id, business_id, name, description, price, category, image_url, veg_type, special_offer, available)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [id, req.tenantId, name, description, price, category, imageUrl, vegType, specialOffer, available]
    );
    product = ins.rows[0];
  }

  const all = await db.query('SELECT * FROM products WHERE business_id = $1 ORDER BY sort_order ASC, category ASC, name ASC', [req.tenantId]);
  return res.json({ ok: true, product, products: all.rows });
});

router.delete('/products/:id', requireAuth, requireRole('business_admin'), async (req, res) => {
  await db.query('DELETE FROM products WHERE id = $1 AND business_id = $2', [req.params.id, req.tenantId]);
  const all = await db.query('SELECT * FROM products WHERE business_id = $1 ORDER BY sort_order ASC, category ASC, name ASC', [req.tenantId]);
  return res.json({ ok: true, products: all.rows });
});

// === RESTAURANT PDF MENU UPLOAD -> EXTRACT -> REVIEW -> OWNER APPROVAL ===
router.post(
  '/menu/pdf-upload',
  requireAuth,
  requireRole('business_admin'),
  uploadLimiter,
  uploadPdfMiddleware.single('menuPdf'),
  async (req, res) => {
    try {
      if (!req.file || !req.file.buffer) {
        return res.status(400).json({ ok: false, error: 'PDF file (field name: menuPdf) is required' });
      }
      const extracted = await extractMenuFromPdfBuffer(req.file.buffer);
      const extractionId = makeId('pdf');

      const ins = await db.query(
        `INSERT INTO pdf_extractions (id, business_id, filename, raw_text, extracted_items, status, uploaded_by)
         VALUES ($1,$2,$3,$4,$5::jsonb,'pending_review',$6)
         RETURNING *`,
        [
          extractionId,
          req.tenantId,
          String(req.file.originalname || 'menu.pdf').slice(0, 120),
          extracted.rawText.slice(0, 50000),
          JSON.stringify(extracted.items),
          req.auth.userId || null
        ]
      );

      await repo.writeAuditLog({
        businessId: req.tenantId,
        userId: req.auth.userId,
        userEmail: req.auth.email,
        userRole: req.auth.role,
        action: 'menu.pdf_uploaded',
        resourceType: 'pdf_extraction',
        resourceId: extractionId,
        details: { itemCount: extracted.items.length, categories: extracted.categories },
        ipAddress: req.ip
      });

      return res.status(201).json({
        ok: true,
        extraction: ins.rows[0],
        message: 'PDF extracted for review. Please verify items and prices before approving.'
      });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err.message });
    }
  }
);

router.get('/menu/pdf-extractions', requireAuth, async (req, res) => {
  const r = await db.query(
    'SELECT * FROM pdf_extractions WHERE business_id = $1 ORDER BY created_at DESC LIMIT 20',
    [req.tenantId]
  );
  return res.json({ ok: true, extractions: r.rows });
});

router.post('/menu/pdf-extractions/:id/approve', requireAuth, requireRole('business_admin'), async (req, res) => {
  try {
    const extRes = await db.query(
      'SELECT * FROM pdf_extractions WHERE id = $1 AND business_id = $2',
      [req.params.id, req.tenantId]
    );
    const ext = extRes.rows[0];
    if (!ext) return res.status(404).json({ ok: false, error: 'Extraction not found' });
    if (ext.status === 'approved') {
      return res.status(409).json({ ok: false, error: 'This extraction was already approved' });
    }

    const items = Array.isArray(req.body?.items) ? req.body.items : (ext.extracted_items || []);
    const replaceExisting = !!req.body?.replaceExisting;

    const insertedProducts = await db.withTransaction(async tx => {
      if (replaceExisting) {
        await tx.query('DELETE FROM products WHERE business_id = $1', [req.tenantId]);
      }
      const created = [];
      let orderIdx = 0;
      for (const item of items) {
        const name = String(item?.name || '').trim();
        if (!name) continue;
        const pid = makeId('prd');
        const ins = await tx.query(
          `INSERT INTO products (id, business_id, name, description, price, category, veg_type, special_offer, available, sort_order)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
          [
            pid,
            req.tenantId,
            name,
            String(item.description || '').trim(),
            String(item.price || '').trim(),
            String(item.category || 'General').trim(),
            ['veg', 'non-veg', 'unknown'].includes(item.vegType || item.veg_type) ? (item.vegType || item.veg_type) : 'unknown',
            String(item.specialOffer || '').trim(),
            item.available !== false,
            orderIdx++
          ]
        );
        created.push(ins.rows[0]);
      }

      await tx.query(
        `UPDATE pdf_extractions SET status = 'approved', extracted_items = $3::jsonb, approved_by = $4, approved_at = NOW()
         WHERE id = $1 AND business_id = $2`,
        [req.params.id, req.tenantId, JSON.stringify(items), req.auth.userId || null]
      );
      return created;
    });

    await repo.writeAuditLog({
      businessId: req.tenantId,
      userId: req.auth.userId,
      userEmail: req.auth.email,
      userRole: req.auth.role,
      action: 'menu.pdf_approved',
      resourceType: 'pdf_extraction',
      resourceId: req.params.id,
      details: { savedCount: insertedProducts.length, replaceExisting },
      ipAddress: req.ip
    });

    return res.json({ ok: true, savedCount: insertedProducts.length, products: insertedProducts });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// === ORDERS ===
router.get('/orders', requireAuth, async (req, res) => {
  const params = [req.tenantId];
  let sql = 'SELECT * FROM orders WHERE business_id = $1';
  if (req.query.status) {
    params.push(String(req.query.status));
    sql += ` AND status = $${params.length}`;
  }
  sql += ' ORDER BY created_at DESC LIMIT 500';
  const r = await db.query(sql, params);
  return res.json({ ok: true, orders: r.rows });
});

router.put('/orders/:id/status', requireAuth, requireRole('staff'), async (req, res) => {
  const allowed = new Set(['pending', 'confirmed', 'preparing', 'out_for_delivery', 'completed', 'rejected', 'cancelled']);
  const status = String(req.body?.status || '').toLowerCase();
  if (!allowed.has(status)) return res.status(400).json({ ok: false, error: 'Invalid order status' });

  const upd = await db.query(
    `UPDATE orders SET
      status = $3,
      staff_notes = COALESCE($4, staff_notes),
      confirmed_by = CASE WHEN $3 = 'confirmed' THEN $5 ELSE confirmed_by END,
      confirmed_at = CASE WHEN $3 = 'confirmed' THEN NOW() ELSE confirmed_at END,
      updated_at = NOW()
     WHERE id = $1 AND business_id = $2
     RETURNING *`,
    [req.params.id, req.tenantId, status, req.body?.staffNotes ?? null, req.auth.userId || null]
  );

  const order = upd.rows[0];
  if (!order) return res.status(404).json({ ok: false, error: 'Order not found' });

  let waNotified = false;
  if (order.jid && ['confirmed', 'preparing', 'out_for_delivery', 'completed', 'rejected', 'cancelled'].includes(status)) {
    try {
      const msgMap = {
        confirmed: `Thank you ${order.customer_name}! Your order (${order.items_summary}) is CONFIRMED by our restaurant staff.`,
        preparing: `Update for ${order.customer_name}: Your order (${order.items_summary}) is now being prepared.`,
        out_for_delivery: `Good news ${order.customer_name}! Your order is out for delivery.`,
        completed: `Your order is completed. Thank you for ordering with us!`,
        rejected: `Sorry ${order.customer_name}, your order request could not be accepted.${req.body?.staffNotes ? ' Reason: ' + req.body.staffNotes : ''}`,
        cancelled: `Your order (${order.items_summary}) has been cancelled.`
      };
      await waManager.sendText(req.tenantId, order.jid, msgMap[status], { senderType: 'staff', staffUserId: req.auth.userId, bypassThrottle: true });
      waNotified = true;
    } catch (_) {}
  }

  return res.json({ ok: true, order, waNotified });
});

module.exports = router;
