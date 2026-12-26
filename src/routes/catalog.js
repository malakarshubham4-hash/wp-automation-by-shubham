const express = require('express');
const db = require('../db/client');
const repo = require('../db/repositories');
const { requireAuth, requireRole, requireModule } = require('../middleware/auth');
const { BUSINESS_PRESETS, CONVERSATION_FLOWS } = require('../config/presets');
const {
  THEMES,
  isValidHexColor,
  isValidLogoUrl,
  getPlatformThemeSettings,
  defaultThemeIdForCategory,
  resolveBusinessTheme
} = require('../config/themes');
const { todaySlots } = require('../utils/datetime');
const { makeId, csvEscape } = require('../utils/text');

const router = express.Router();

// === FAQs ===
router.get('/api/faqs', requireAuth, requireModule('faq'), async (req, res) => {
  const r = await db.query('SELECT * FROM faqs WHERE business_id = $1 ORDER BY category, created_at DESC', [req.tenantId]);
  return res.json({ ok: true, faqs: r.rows });
});

router.post('/api/faqs', requireAuth, requireModule('faq'), requireRole('business_admin'), async (req, res) => {
  const question = String(req.body?.question || '').trim();
  const answer = String(req.body?.answer || '').trim();
  if (!question || !answer) return res.status(400).json({ ok: false, error: 'Question and answer are required' });

  const id = req.body?.id || makeId('faq');
  const category = String(req.body?.category || 'general').trim();
  const language = String(req.body?.language || 'english').trim().toLowerCase();
  const active = req.body?.active !== false;

  const existing = await db.query('SELECT id FROM faqs WHERE id = $1 AND business_id = $2', [id, req.tenantId]);
  let faq;
  if (existing.rows.length) {
    const upd = await db.query(
      `UPDATE faqs SET question=$3, answer=$4, category=$5, language=$6, active=$7, updated_at=NOW()
       WHERE id=$1 AND business_id=$2 RETURNING *`,
      [id, req.tenantId, question, answer, category, language, active]
    );
    faq = upd.rows[0];
  } else {
    const ins = await db.query(
      `INSERT INTO faqs (id, business_id, question, answer, category, language, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [id, req.tenantId, question, answer, category, language, active]
    );
    faq = ins.rows[0];
  }
  return res.json({ ok: true, faq });
});

router.delete('/api/faqs/:id', requireAuth, requireModule('faq'), requireRole('business_admin'), async (req, res) => {
  await db.query('DELETE FROM faqs WHERE id = $1 AND business_id = $2', [req.params.id, req.tenantId]);
  return res.json({ ok: true });
});

// === RATE LISTS ===
router.get('/api/rate-lists', requireAuth, requireModule('rate_lists'), async (req, res) => {
  const r = await db.query('SELECT * FROM rate_lists WHERE business_id = $1 ORDER BY category, name', [req.tenantId]);
  return res.json({ ok: true, rateLists: r.rows });
});

router.post('/api/rate-lists', requireAuth, requireModule('rate_lists'), requireRole('business_admin'), async (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ ok: false, error: 'Service/product name is required' });

  const id = req.body?.id || makeId('rat');
  const description = String(req.body?.description || '').trim();
  const price = String(req.body?.price || '').trim();
  const category = String(req.body?.category || 'General').trim();
  const available = req.body?.available !== false;

  const existing = await db.query('SELECT id FROM rate_lists WHERE id = $1 AND business_id = $2', [id, req.tenantId]);
  let item;
  if (existing.rows.length) {
    const upd = await db.query(
      `UPDATE rate_lists SET name=$3, description=$4, price=$5, category=$6, available=$7, updated_at=NOW()
       WHERE id=$1 AND business_id=$2 RETURNING *`,
      [id, req.tenantId, name, description, price, category, available]
    );
    item = upd.rows[0];
  } else {
    const ins = await db.query(
      `INSERT INTO rate_lists (id, business_id, name, description, price, category, available)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [id, req.tenantId, name, description, price, category, available]
    );
    item = ins.rows[0];
  }
  return res.json({ ok: true, item });
});

router.delete('/api/rate-lists/:id', requireAuth, requireModule('rate_lists'), requireRole('business_admin'), async (req, res) => {
  await db.query('DELETE FROM rate_lists WHERE id = $1 AND business_id = $2', [req.params.id, req.tenantId]);
  return res.json({ ok: true });
});

// === AUTOMATIONS, PRESETS, SETTINGS, INTEGRATIONS ===
router.get('/api/automations', requireAuth, requireModule('automations'), async (req, res) => {
  const r = await db.query('SELECT * FROM automations WHERE business_id = $1 ORDER BY priority ASC', [req.tenantId]);
  return res.json({ ok: true, automations: r.rows });
});

router.put('/api/automations', requireAuth, requireModule('automations'), requireRole('business_admin'), async (req, res) => {
  const list = Array.isArray(req.body?.automations) ? req.body.automations : [];
  if (req.auth.role !== 'super_admin') {
    const { getBusinessEntitlements } = require('../services/entitlements');
    const ent = await getBusinessEntitlements(req.tenantId);
    const activeCount = list.filter(r => r.enabled !== false).length;
    if (ent?.subscription && activeCount > Number(ent.maxWorkflows || 3)) {
      return res.status(403).json({
        ok: false,
        code: 'WORKFLOW_LIMIT_REACHED',
        error: `Your ${ent.planName} plan allows up to ${ent.maxWorkflows} active automation workflows. Disable an existing rule or upgrade your plan.`
      });
    }
  }
  await db.withTransaction(async tx => {
    await tx.query('DELETE FROM automations WHERE business_id = $1', [req.tenantId]);
    let prio = 10;
    for (const rule of list) {
      await tx.query(
        `INSERT INTO automations (id, business_id, rule_id, type, keyword, keywords, message, enabled, priority)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9)`,
        [
          makeId('aut'),
          req.tenantId,
          rule.rule_id || rule.id || makeId('rule'),
          rule.type || 'keyword',
          rule.keyword || '',
          JSON.stringify(rule.keywords || []),
          rule.message || '',
          rule.enabled !== false,
          prio++
        ]
      );
    }
  });
  const r = await db.query('SELECT * FROM automations WHERE business_id = $1 ORDER BY priority ASC', [req.tenantId]);
  return res.json({ ok: true, automations: r.rows });
});

router.get('/api/presets', requireAuth, (req, res) => {
  return res.json({
    ok: true,
    presets: Object.entries(BUSINESS_PRESETS).map(([id, p]) => ({ id, name: p.name, tags: p.tags }))
  });
});

router.post('/api/presets/apply', requireAuth, requireRole('business_admin'), async (req, res) => {
  const presetId = req.body?.preset || req.body?.id;
  const preset = BUSINESS_PRESETS[presetId];
  if (!preset) return res.status(404).json({ ok: false, error: 'Preset not found' });

  const biz = await repo.getBusinessById(req.tenantId);
  const keepExisting = req.body?.keepExisting !== false;

  await db.withTransaction(async tx => {
    if (!keepExisting) {
      await tx.query('DELETE FROM automations WHERE business_id = $1', [req.tenantId]);
      await tx.query('DELETE FROM templates WHERE business_id = $1', [req.tenantId]);
    }
    for (const rule of preset.automations) {
      await tx.query(
        `INSERT INTO automations (id, business_id, rule_id, type, keyword, keywords, message, enabled)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8)
         ON CONFLICT (business_id, rule_id) DO UPDATE SET
           type=EXCLUDED.type, keyword=EXCLUDED.keyword, keywords=EXCLUDED.keywords, message=EXCLUDED.message, enabled=EXCLUDED.enabled`,
        [makeId('aut'), req.tenantId, rule.id, rule.type, rule.keyword || '', JSON.stringify(rule.keywords || []), rule.message, rule.enabled !== false]
      );
    }
    for (const tpl of preset.templates) {
      await tx.query(
        `INSERT INTO templates (id, business_id, template_key, name, text)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (business_id, template_key) DO UPDATE SET name=EXCLUDED.name, text=EXCLUDED.text`,
        [makeId('tpl'), req.tenantId, tpl.id, tpl.name, tpl.text]
      );
    }
    const sysRes = await tx.query("SELECT value FROM system_settings WHERE key = 'platform'");
    const platformCfg = sysRes.rows[0]?.value || {};
    const mappedThemeId = defaultThemeIdForCategory(presetId, platformCfg);
    const nextSettings = {
      ...(biz?.settings || {}),
      businessType: presetId,
      businessTypeName: preset.name,
      availableSlotsWeekday: preset.slots?.weekday || biz?.settings?.availableSlotsWeekday,
      availableSlotsWeekend: preset.slots?.weekend || biz?.settings?.availableSlotsWeekend,
      theme: {
        ...(biz?.settings?.theme || {}),
        themeId: mappedThemeId
      }
    };
    await tx.query(
      `UPDATE businesses SET business_type = $2, settings = $3::jsonb, updated_at = NOW() WHERE id = $1`,
      [req.tenantId, presetId, JSON.stringify(nextSettings)]
    );
  });

  const [autos, tpls] = await Promise.all([
    db.query('SELECT * FROM automations WHERE business_id = $1', [req.tenantId]),
    db.query('SELECT * FROM templates WHERE business_id = $1', [req.tenantId])
  ]);
  return res.json({ ok: true, preset: { id: presetId, name: preset.name }, automations: autos.rows, templates: tpls.rows });
});

router.post('/api/quick-setup', requireAuth, requireRole('business_admin'), async (req, res) => {
  const businessType = req.body?.businessType || 'freelancer';
  const preset = BUSINESS_PRESETS[businessType] || BUSINESS_PRESETS.freelancer;
  const biz = await repo.getBusinessById(req.tenantId);

  const nextSettings = {
    ...(biz?.settings || {}),
    botName: req.body?.botName || biz?.settings?.botName || 'ReplySetu Assistant',
    businessName: req.body?.businessName || biz?.name || 'Our Business',
    businessAddress: String(req.body?.businessAddress ?? biz?.settings?.businessAddress ?? '').trim(),
    googleMapsLink: String(req.body?.googleMapsLink ?? biz?.settings?.googleMapsLink ?? '').trim(),
    introText: req.body?.introText || 'Hi, welcome to {{botName}}.',
    botIntroEnabled: true,
    tone: 'professional',
    businessType,
    businessTypeName: preset.name
  };

  await db.query(
    `UPDATE businesses SET name = $2, business_type = $3, settings = $4::jsonb, updated_at = NOW() WHERE id = $1`,
    [req.tenantId, nextSettings.businessName, businessType, JSON.stringify(nextSettings)]
  );
  return res.json({ ok: true, message: 'Quick setup applied', settings: nextSettings, preset: preset.name });
});

// === BUSINESS THEME & BRANDING ===
router.get('/api/themes', requireAuth, async (req, res) => {
  const [biz, sysRes] = await Promise.all([
    repo.getBusinessById(req.tenantId),
    db.query("SELECT value FROM system_settings WHERE key = 'platform'")
  ]);
  const platformConfig = sysRes.rows[0]?.value || {};
  const themeSettings = getPlatformThemeSettings(platformConfig);
  const resolved = resolveBusinessTheme(biz, platformConfig);
  const availableThemes = Object.values(THEMES).filter(t => themeSettings.enabledThemes[t.id] !== false);
  return res.json({ ok: true, theme: resolved, availableThemes });
});

router.put('/api/settings/theme', requireAuth, requireRole('business_admin'), async (req, res) => {
  const [biz, sysRes] = await Promise.all([
    repo.getBusinessById(req.tenantId),
    db.query("SELECT value FROM system_settings WHERE key = 'platform'")
  ]);
  if (!biz) return res.status(404).json({ ok: false, error: 'Business not found' });

  const platformConfig = sysRes.rows[0]?.value || {};
  const { enabledThemes, defaultMode } = getPlatformThemeSettings(platformConfig);

  if (req.body?.resetToDefault) {
    const defaultId = defaultThemeIdForCategory(biz.business_type, platformConfig);
    const nextSettings = {
      ...(biz.settings || {}),
      theme: {
        themeId: defaultId,
        mode: defaultMode,
        displayName: biz.name,
        logoUrl: '',
        customColors: {}
      },
      updatedAt: new Date().toISOString()
    };
    await db.query('UPDATE businesses SET settings = $2::jsonb, updated_at = NOW() WHERE id = $1', [req.tenantId, JSON.stringify(nextSettings)]);
    const updatedBiz = await repo.getBusinessById(req.tenantId);
    return res.json({ ok: true, theme: resolveBusinessTheme(updatedBiz, platformConfig) });
  }

  const prevTheme = biz.settings?.theme || {};
  const requestedId = req.body?.themeId !== undefined ? String(req.body.themeId).trim() : (prevTheme.themeId || defaultThemeIdForCategory(biz.business_type, platformConfig));
  if (!THEMES[requestedId] || enabledThemes[requestedId] === false) {
    return res.status(400).json({ ok: false, error: 'Selected theme is invalid or disabled by Super Admin' });
  }

  const mode = req.body?.mode !== undefined ? String(req.body.mode).toLowerCase() : (prevTheme.mode || defaultMode);
  if (!['light', 'dark', 'system'].includes(mode)) {
    return res.status(400).json({ ok: false, error: 'Theme mode must be light, dark, or system' });
  }

  const displayName = req.body?.displayName !== undefined
    ? String(req.body.displayName).trim().slice(0, 80)
    : (prevTheme.displayName || biz.name);

  const logoUrl = req.body?.logoUrl !== undefined ? String(req.body.logoUrl).trim() : (prevTheme.logoUrl || '');
  if (!isValidLogoUrl(logoUrl)) {
    return res.status(400).json({ ok: false, error: 'Invalid logo URL. Use https://, http://, or a valid base64 PNG/JPEG/WEBP/SVG image.' });
  }

  const rawColors = req.body?.customColors !== undefined ? (req.body.customColors || {}) : (prevTheme.customColors || {});
  const customColors = {};
  for (const key of ['primary', 'secondary', 'accent']) {
    if (rawColors[key]) {
      if (!isValidHexColor(rawColors[key])) {
        return res.status(400).json({ ok: false, error: `Invalid hex color for ${key}. Expected #RRGGBB.` });
      }
      customColors[key] = rawColors[key].trim();
    }
  }

  const nextSettings = {
    ...(biz.settings || {}),
    businessName: displayName || biz.settings?.businessName || biz.name,
    theme: {
      themeId: requestedId,
      mode,
      displayName: displayName || biz.name,
      logoUrl,
      customColors
    },
    updatedAt: new Date().toISOString()
  };

  await db.query(
    'UPDATE businesses SET name = $2, settings = $3::jsonb, updated_at = NOW() WHERE id = $1',
    [req.tenantId, nextSettings.businessName || biz.name, JSON.stringify(nextSettings)]
  );

  await repo.writeAuditLog({
    businessId: req.tenantId,
    userId: req.auth.userId,
    userEmail: req.auth.email,
    userRole: req.auth.role,
    action: 'settings.theme.update',
    resourceType: 'business',
    resourceId: req.tenantId,
    details: { themeId: requestedId, mode, hasCustomColors: Object.keys(customColors).length > 0 },
    ipAddress: req.ip
  });

  const updatedBiz = await repo.getBusinessById(req.tenantId);
  return res.json({ ok: true, theme: resolveBusinessTheme(updatedBiz, platformConfig) });
});

router.get('/api/settings', requireAuth, async (req, res) => {
  const biz = await repo.getBusinessById(req.tenantId);
  const safeSettings = { ...(biz?.settings || {}) };
  if (safeSettings.aiApiKey) safeSettings.aiApiKeyConfigured = true;
  delete safeSettings.aiApiKey; // Never expose AI secret key back to browser!
  return res.json({ ok: true, settings: safeSettings, business: { id: biz?.id, name: biz?.name, businessType: biz?.business_type } });
});

router.put('/api/settings', requireAuth, requireRole('business_admin'), async (req, res) => {
  const biz = await repo.getBusinessById(req.tenantId);
  const patch = { ...(req.body || {}) };
  if (patch.aiApiKey === '' || patch.aiApiKey === undefined) {
    patch.aiApiKey = biz?.settings?.aiApiKey || '';
  }
  const next = { ...(biz?.settings || {}), ...patch, updatedAt: new Date().toISOString() };
  const nextName = next.businessName || biz?.name;
  const nextType = next.businessType || biz?.business_type;

  await db.query(
    `UPDATE businesses SET name = $2, business_type = $3, settings = $4::jsonb, updated_at = NOW() WHERE id = $1`,
    [req.tenantId, nextName, nextType, JSON.stringify(next)]
  );
  const safeSettings = { ...next };
  if (safeSettings.aiApiKey) safeSettings.aiApiKeyConfigured = true;
  delete safeSettings.aiApiKey;
  return res.json({ ok: true, settings: safeSettings });
});

router.get('/api/integrations', requireAuth, async (req, res) => {
  const biz = await repo.getBusinessById(req.tenantId);
  return res.json({ ok: true, integrations: biz?.integrations || {} });
});

router.put('/api/integrations', requireAuth, requireRole('business_admin'), async (req, res) => {
  const biz = await repo.getBusinessById(req.tenantId);
  const next = { ...(biz?.integrations || {}), ...(req.body || {}) };
  await db.query('UPDATE businesses SET integrations = $2::jsonb, updated_at = NOW() WHERE id = $1', [req.tenantId, JSON.stringify(next)]);
  return res.json({ ok: true, integrations: next });
});

router.get('/api/flows', requireAuth, (req, res) => {
  return res.json({
    ok: true,
    flows: Object.entries(CONVERSATION_FLOWS).map(([id, f]) => ({ id, name: f.name, intents: f.intents, steps: f.steps }))
  });
});

router.get('/api/options', requireAuth, async (req, res) => {
  const biz = await repo.getBusinessById(req.tenantId);
  return res.json({
    ok: true,
    menu: ['BOOK', 'APPOINTMENT', 'DEMO', 'ORDER', 'PRICE'],
    timezone: biz?.settings?.timezone || 'Asia/Kolkata',
    slots: todaySlots(biz?.settings || {})
  });
});

// === GOOGLE SHEETS EASY LINKS (Scoped by per-business sheet_token) ===
router.get('/api/sheets-links', requireAuth, async (req, res) => {
  const biz = await repo.getBusinessById(req.tenantId);
  const token = biz?.sheet_token || '';
  const base = `${req.protocol}://${req.get('host')}`;
  return res.json({
    ok: true,
    contactsCsv: `${base}/sheets/contacts.csv?token=${encodeURIComponent(token)}`,
    messagesCsv: `${base}/sheets/messages.csv?token=${encodeURIComponent(token)}`,
    bookingsCsv: `${base}/sheets/bookings.csv?token=${encodeURIComponent(token)}`,
    contactsFormula: `=IMPORTDATA("${base}/sheets/contacts.csv?token=${token}")`,
    messagesFormula: `=IMPORTDATA("${base}/sheets/messages.csv?token=${token}")`,
    bookingsFormula: `=IMPORTDATA("${base}/sheets/bookings.csv?token=${token}")`
  });
});

async function resolveSheetBusiness(req, res, next) {
  const token = String(req.query.token || req.headers['x-sheet-token'] || '');
  if (!token) return res.status(401).send('Unauthorized');
  const r = await db.query('SELECT id FROM businesses WHERE sheet_token = $1 AND status = $2', [token, 'active']);
  if (!r.rows.length) return res.status(401).send('Unauthorized');
  req.sheetBusinessId = r.rows[0].id;
  return next();
}

router.get('/sheets/contacts.csv', resolveSheetBusiness, async (req, res) => {
  const r = await db.query('SELECT * FROM contacts WHERE business_id = $1 ORDER BY updated_at DESC', [req.sheetBusinessId]);
  const headers = ['phone', 'name', 'status', 'tags', 'source', 'value', 'next_follow_up_at', 'notes', 'last_message', 'updated_at'];
  const csv = [
    headers.join(','),
    ...r.rows.map(c => headers.map(h => csvEscape(Array.isArray(c[h]) ? c[h].join('|') : c[h])).join(','))
  ].join('\n');
  res.setHeader('content-type', 'text/csv; charset=utf-8');
  return res.send(csv);
});

router.get('/sheets/messages.csv', resolveSheetBusiness, async (req, res) => {
  const r = await db.query('SELECT created_at, phone, from_me, text, msg_type, id FROM messages WHERE business_id = $1 ORDER BY created_at DESC LIMIT 1000', [req.sheetBusinessId]);
  const headers = ['created_at', 'phone', 'from_me', 'text', 'msg_type', 'id'];
  const csv = [
    headers.join(','),
    ...r.rows.map(m => headers.map(h => csvEscape(m[h])).join(','))
  ].join('\n');
  res.setHeader('content-type', 'text/csv; charset=utf-8');
  return res.send(csv);
});

router.get('/sheets/bookings.csv', resolveSheetBusiness, async (req, res) => {
  const r = await db.query('SELECT * FROM bookings WHERE business_id = $1 ORDER BY created_at DESC', [req.sheetBusinessId]);
  const headers = ['created_at', 'booking_type', 'status', 'phone', 'name', 'booking_date', 'booking_time', 'details'];
  const csv = [
    headers.join(','),
    ...r.rows.map(b => headers.map(h => csvEscape(h === 'details' ? JSON.stringify(b.details || {}) : b[h])).join(','))
  ].join('\n');
  res.setHeader('content-type', 'text/csv; charset=utf-8');
  return res.send(csv);
});

module.exports = router;
