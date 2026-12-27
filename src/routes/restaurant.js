const express = require('express');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const db = require('../db/client');
const env = require('../config/env');
const repo = require('../db/repositories');
const { sendTextUnified } = require('../whatsapp/connection-manager');
const { requireAuth, requireRole, requireModule } = require('../middleware/auth');
const { uploadPdfMiddleware, uploadLimiter } = require('../middleware/security');
const { extractMenuFromPdfBuffer } = require('../utils/pdf-menu');
const { makeId } = require('../utils/text');

const router = express.Router();

function parseStockQtyInput(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { ok: true, value: null };
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 100000) {
    return { ok: false, error: 'Stock quantity must be empty (unlimited) or a whole number between 0 and 100000' };
  }
  return { ok: true, value: n };
}

// === PRODUCTS / RESTAURANT MENU ===
router.get('/products', requireAuth, requireModule('products'), async (req, res) => {
  const r = await db.query(
    'SELECT * FROM products WHERE business_id = $1 ORDER BY sort_order ASC, category ASC, name ASC',
    [req.tenantId]
  );
  return res.json({ ok: true, products: r.rows });
});

router.post('/products', requireAuth, requireModule('products'), requireRole('business_admin'), async (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ ok: false, error: 'Product name is required' });

  const rawStock = req.body?.stockQty !== undefined ? req.body.stockQty : req.body?.stock_qty;
  const stockParsed = parseStockQtyInput(rawStock);
  if (!stockParsed.ok) return res.status(400).json({ ok: false, error: stockParsed.error });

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
  const rawAliases = req.body?.aliases;
  const aliases = Array.isArray(rawAliases)
    ? rawAliases.map(a => String(a).trim()).filter(Boolean)
    : typeof rawAliases === 'string'
      ? rawAliases.split(',').map(a => a.trim()).filter(Boolean)
      : [];

  const existing = await db.query('SELECT id FROM products WHERE id = $1 AND business_id = $2', [id, req.tenantId]);
  let product;
  if (existing.rows.length) {
    const upd = await db.query(
      `UPDATE products SET name=$3, description=$4, price=$5, category=$6, image_url=$7,
       veg_type=$8, special_offer=$9, available=$10, aliases=$11::jsonb, stock_qty=$12, updated_at=NOW()
       WHERE id=$1 AND business_id=$2 RETURNING *`,
      [id, req.tenantId, name, description, price, category, imageUrl, vegType, specialOffer, available, JSON.stringify(aliases), stockParsed.value]
    );
    product = upd.rows[0];
  } else {
    const ins = await db.query(
      `INSERT INTO products (id, business_id, name, description, price, category, image_url, veg_type, special_offer, available, aliases, stock_qty)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12) RETURNING *`,
      [id, req.tenantId, name, description, price, category, imageUrl, vegType, specialOffer, available, JSON.stringify(aliases), stockParsed.value]
    );
    product = ins.rows[0];
  }

  const all = await db.query('SELECT * FROM products WHERE business_id = $1 ORDER BY sort_order ASC, category ASC, name ASC', [req.tenantId]);
  return res.json({ ok: true, product, products: all.rows });
});

router.patch('/products/:id/stock', requireAuth, requireModule('products'), requireRole('staff'), async (req, res) => {
  const rawStock = req.body?.stockQty !== undefined ? req.body.stockQty : req.body?.stock_qty;
  const stockParsed = parseStockQtyInput(rawStock);
  if (!stockParsed.ok) return res.status(400).json({ ok: false, error: stockParsed.error });

  const upd = await db.query(
    `UPDATE products SET stock_qty = $3, updated_at = NOW()
     WHERE id = $1 AND business_id = $2 RETURNING *`,
    [req.params.id, req.tenantId, stockParsed.value]
  );
  if (!upd.rows.length) return res.status(404).json({ ok: false, error: 'Product not found' });

  await repo.writeAuditLog({
    businessId: req.tenantId,
    userId: req.auth.userId,
    userEmail: req.auth.email,
    userRole: req.auth.role,
    action: 'product.stock_updated',
    resourceType: 'product',
    resourceId: req.params.id,
    details: { name: upd.rows[0].name, stockQty: stockParsed.value },
    ipAddress: req.ip
  });

  const all = await db.query('SELECT * FROM products WHERE business_id = $1 ORDER BY sort_order ASC, category ASC, name ASC', [req.tenantId]);
  return res.json({ ok: true, product: upd.rows[0], products: all.rows });
});

router.delete('/products/:id', requireAuth, requireModule('products'), requireRole('business_admin'), async (req, res) => {
  await db.query('DELETE FROM products WHERE id = $1 AND business_id = $2', [req.params.id, req.tenantId]);
  const all = await db.query('SELECT * FROM products WHERE business_id = $1 ORDER BY sort_order ASC, category ASC, name ASC', [req.tenantId]);
  return res.json({ ok: true, products: all.rows });
});

// === RESTAURANT PDF MENU UPLOAD -> EXTRACT -> REVIEW -> OWNER APPROVAL ===
router.post(
  '/menu/pdf-upload',
  requireAuth,
  requireModule('products'),
  requireRole('business_admin'),
  uploadLimiter,
  uploadPdfMiddleware.single('menuPdf'),
  async (req, res) => {
    try {
      if (!req.file || !req.file.buffer) {
        return res.status(400).json({ ok: false, error: 'PDF file (field name: menuPdf) is required' });
      }
      if (req.file.buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
        return res.status(400).json({ ok: false, error: 'Invalid PDF header. Please upload an authentic PDF document.' });
      }
      const extracted = await extractMenuFromPdfBuffer(req.file.buffer);
      const extractionId = makeId('pdf');

      // Store original validated PDF safely inside isolated tenant upload directory
      const safeBizDir = path.join(env.UPLOAD_DIR, String(req.tenantId).replace(/[^a-zA-Z0-9_-]/g, '_'));
      await fsp.mkdir(safeBizDir, { recursive: true });
      const storedFilename = `${extractionId}.pdf`;
      await fsp.writeFile(path.join(safeBizDir, storedFilename), req.file.buffer);

      const ins = await db.query(
        `INSERT INTO pdf_extractions (id, business_id, filename, stored_filename, raw_text, extracted_items, status, uploaded_by)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,'pending_review',$7)
         RETURNING *`,
        [
          extractionId,
          req.tenantId,
          String(req.file.originalname || 'menu.pdf').slice(0, 120),
          storedFilename,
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

router.get('/menu/pdf-extractions', requireAuth, requireModule('products'), async (req, res) => {
  const r = await db.query(
    'SELECT * FROM pdf_extractions WHERE business_id = $1 ORDER BY created_at DESC LIMIT 20',
    [req.tenantId]
  );
  return res.json({ ok: true, extractions: r.rows });
});

router.post('/menu/pdf-extractions/:id/approve', requireAuth, requireModule('products'), requireRole('business_admin'), async (req, res) => {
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
router.get('/orders', requireAuth, requireModule('orders'), async (req, res) => {
  const params = [req.tenantId];
  let sql = `SELECT o.*, u.name AS assigned_staff_name
             FROM orders o
             LEFT JOIN users u ON u.id = o.assigned_staff_id
             WHERE o.business_id = $1`;
  if (req.query.status) {
    params.push(String(req.query.status).toLowerCase());
    sql += ` AND o.status = $${params.length}`;
  }
  sql += ' ORDER BY o.created_at DESC LIMIT 500';
  const r = await db.query(sql, params);
  return res.json({ ok: true, orders: r.rows });
});

router.put('/orders/:id/status', requireAuth, requireModule('orders'), requireRole('staff'), async (req, res) => {
  const allowed = new Set(['pending', 'accepted', 'rejected', 'preparing', 'ready', 'out_for_delivery', 'completed', 'cancelled']);
  let status = String(req.body?.status || '').toLowerCase();
  // Backward-compatible alias: 'confirmed' -> 'accepted'
  if (status === 'confirmed') status = 'accepted';
  if (!allowed.has(status)) return res.status(400).json({ ok: false, error: 'Invalid order status' });

  let assignedStaffId = req.body?.assignedStaffId;
  if (assignedStaffId) {
    const uRes = await db.query('SELECT id FROM users WHERE id = $1 AND business_id = $2', [assignedStaffId, req.tenantId]);
    if (!uRes.rows.length) return res.status(404).json({ ok: false, error: 'Assigned staff member not found' });
  } else {
    assignedStaffId = null;
  }

  const txRes = await repo.updateOrderStatusTx(req.tenantId, req.params.id, {
    status,
    staffNotes: req.body?.staffNotes ?? null,
    assignedStaffId,
    staffUserId: req.auth.userId || null
  });
  if (!txRes.ok) {
    return res.status(txRes.code || 400).json({ ok: false, error: txRes.error });
  }
  const order = txRes.order;

  await repo.writeAuditLog({
    businessId: req.tenantId,
    userId: req.auth.userId,
    userEmail: req.auth.email,
    userRole: req.auth.role,
    action: `order.${status}`,
    resourceType: 'order',
    resourceId: order.id,
    details: { status, staffNotes: req.body?.staffNotes || '' },
    ipAddress: req.ip
  });

  let waNotified = false;
  if (order.jid && ['accepted', 'preparing', 'ready', 'out_for_delivery', 'completed', 'rejected', 'cancelled'].includes(status)) {
    try {
      const msgMap = {
        accepted: `Good news! 🎉 Aapka order ${order.id} restaurant ne accept kar liya hai.\n\nThank you for choosing us! 😊`,
        preparing: `Update: Aapka order ${order.id} (${order.items_summary}) abhi prepare ho raha hai. 🍳`,
        ready: `Good news! Aapka order ${order.id} ready hai! 😊`,
        out_for_delivery: `Good news! 🛵 Aapka order ${order.id} delivery ke liye nikal chuka hai.`,
        completed: `Aapka order ${order.id} complete ho gaya hai. Order karne ke liye dhanyavaad! 🙏`,
        rejected: `Sorry! Filhaal aapki order request accept nahi ho paayi.\n\nMore information ke liye hamare staff se baat kar sakte hain.`,
        cancelled: `Aapka order ${order.id} cancel kar diya gaya hai.`
      };
      await sendTextUnified(req.tenantId, order.jid, msgMap[status], { senderType: 'staff', staffUserId: req.auth.userId, bypassThrottle: true });
      waNotified = true;
    } catch (_) {}
  }

  return res.json({ ok: true, order, waNotified });
});

router.put('/orders/:id/notes', requireAuth, requireModule('orders'), requireRole('staff'), async (req, res) => {
  const notes = String(req.body?.staffNotes || '').trim();
  const upd = await db.query(
    `UPDATE orders SET staff_notes = $3, updated_at = NOW() WHERE id = $1 AND business_id = $2 RETURNING *`,
    [req.params.id, req.tenantId, notes]
  );
  if (!upd.rows.length) return res.status(404).json({ ok: false, error: 'Order not found' });
  return res.json({ ok: true, order: upd.rows[0] });
});

router.put('/orders/:id/assign', requireAuth, requireModule('orders'), requireRole('staff'), async (req, res) => {
  const staffId = req.body?.staffId || null;
  if (staffId) {
    const uRes = await db.query('SELECT id FROM users WHERE id = $1 AND business_id = $2', [staffId, req.tenantId]);
    if (!uRes.rows.length) return res.status(404).json({ ok: false, error: 'Staff member not found' });
  }
  const upd = await db.query(
    `UPDATE orders SET assigned_staff_id = $3, updated_at = NOW() WHERE id = $1 AND business_id = $2 RETURNING *`,
    [req.params.id, req.tenantId, staffId]
  );
  if (!upd.rows.length) return res.status(404).json({ ok: false, error: 'Order not found' });
  return res.json({ ok: true, order: upd.rows[0] });
});

module.exports = router;
