let state = {
  token: localStorage.getItem('bm_token') || '',
  apiKey: localStorage.getItem('bm_api_key') || '',
  tenantId: localStorage.getItem('bm_tenant_id') || '',
  user: null,
  business: null,
  modules: {},
  currentSection: 'overview',
  activeInboxJid: '',
  currentExtractionId: '',
  currentExtractionItems: [],
  contacts: [],
  templates: []
};

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toast(msg, isError = false) {
  const bar = document.getElementById('toastBar');
  const el = document.createElement('div');
  el.className = 'toast' + (isError ? ' error' : '');
  el.textContent = msg;
  bar.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function authHeaders() {
  const h = { 'content-type': 'application/json' };
  if (state.token) h.authorization = 'Bearer ' + state.token;
  else if (state.apiKey) h['x-api-key'] = state.apiKey;
  if (state.user?.role === 'super_admin' && state.tenantId) {
    h['x-business-id'] = state.tenantId;
  }
  return h;
}

async function api(path, opts = {}) {
  const isForm = opts.body instanceof FormData;
  const headers = { ...authHeaders(), ...(opts.headers || {}) };
  if (isForm) delete headers['content-type'];
  const res = await fetch(path, { ...opts, headers });
  const data = await res.json().catch(() => ({ ok: false, error: res.statusText }));
  if (!res.ok) throw new Error(data.error || res.statusText || 'Request failed');
  return data;
}

function confirmAction(message, onYes) {
  const bd = document.getElementById('modalBackdrop');
  const card = document.getElementById('modalCard');
  card.innerHTML = `
    <h3>Confirm Action</h3>
    <p style="color:var(--text);line-height:1.5">${esc(message)}</p>
    <div class="btn-row" style="justify-content:flex-end;margin-top:16px">
      <button class="secondary" onclick="closeModal()">Cancel</button>
      <button id="modalConfirmBtn">Proceed</button>
    </div>
  `;
  bd.classList.remove('hidden');
  document.getElementById('modalConfirmBtn').onclick = async () => {
    closeModal();
    await onYes();
  };
}

function closeModal() {
  document.getElementById('modalBackdrop').classList.add('hidden');
}

// === AUTH ===
function toggleAuthMode(mode) {
  document.getElementById('loginForm').classList.toggle('hidden', mode !== 'login');
  document.getElementById('registerForm').classList.toggle('hidden', mode !== 'register');
  document.getElementById('apiKeyForm').classList.toggle('hidden', mode !== 'apikey');
  document.getElementById('tabLoginBtn').className = 'small ' + (mode === 'login' ? '' : 'secondary');
  document.getElementById('tabRegisterBtn').className = 'small ' + (mode === 'register' ? '' : 'secondary');
  document.getElementById('tabKeyBtn').className = 'small ' + (mode === 'apikey' ? '' : 'secondary');
  document.getElementById('authError').textContent = '';
}

async function handleLogin(e) {
  e.preventDefault();
  try {
    const email = document.getElementById('loginEmail').value.trim();
    const password = document.getElementById('loginPassword').value;
    const r = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Login failed');
    state.token = d.token;
    state.apiKey = '';
    localStorage.setItem('bm_token', d.token);
    localStorage.removeItem('bm_api_key');
    await bootAuthenticatedApp();
  } catch (err) {
    document.getElementById('authError').textContent = err.message;
  }
}

async function handleRegister(e) {
  e.preventDefault();
  try {
    const payload = {
      businessName: document.getElementById('regBizName').value.trim(),
      businessType: document.getElementById('regBizType').value,
      name: document.getElementById('regName').value.trim(),
      email: document.getElementById('regEmail').value.trim(),
      password: document.getElementById('regPassword').value
    };
    const r = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Registration failed');
    state.token = d.token;
    localStorage.setItem('bm_token', d.token);
    await bootAuthenticatedApp();
  } catch (err) {
    document.getElementById('authError').textContent = err.message;
  }
}

async function handleApiKeyLogin(e) {
  e.preventDefault();
  try {
    const k = document.getElementById('apiKeyInput').value.trim();
    state.apiKey = k;
    state.token = '';
    localStorage.setItem('bm_api_key', k);
    localStorage.removeItem('bm_token');
    await bootAuthenticatedApp();
  } catch (err) {
    document.getElementById('authError').textContent = err.message;
  }
}

async function logoutAuth() {
  try { await fetch('/api/auth/logout', { method: 'POST' }); } catch (_) {}
  localStorage.removeItem('bm_token');
  localStorage.removeItem('bm_api_key');
  localStorage.removeItem('bm_tenant_id');
  state.token = '';
  state.apiKey = '';
  state.user = null;
  document.getElementById('appShell').classList.add('hidden');
  document.getElementById('authShell').classList.remove('hidden');
}

async function bootAuthenticatedApp() {
  const me = await api('/api/auth/me');
  state.user = me.user;
  state.business = me.business;
  state.modules = me.modules || {};

  document.getElementById('authShell').classList.add('hidden');
  document.getElementById('appShell').classList.remove('hidden');

  document.getElementById('userSummaryName').textContent = state.user.name || state.user.email;
  document.getElementById('userSummaryRole').textContent = String(state.user.role || '').toUpperCase();
  document.getElementById('activeBizName').textContent = state.business?.name || 'Platform';
  document.getElementById('activeBizType').textContent = state.business?.businessType || 'saas';

  const isSA = state.user.role === 'super_admin';
  document.getElementById('superAdminNavGroup').classList.toggle('hidden', !isSA);
  document.getElementById('superAdminTenantPicker').classList.toggle('hidden', !isSA);

  // Respect enabled business modules in navigation (Super Admin sees all)
  document.querySelectorAll('#sidebarNav .nav-btn[data-module]').forEach(btn => {
    const mod = btn.getAttribute('data-module');
    const visible = isSA || state.modules[mod] !== false;
    btn.classList.toggle('hidden', !visible);
  });

  if (isSA) {
    await loadSuperAdminTenantPicker();
    navigate('superadmin');
  } else {
    navigate('overview');
  }
  loadWaBadge();
}

async function loadSuperAdminTenantPicker() {
  try {
    const d = await api('/api/superadmin/businesses');
    const sel = document.getElementById('tenantSwitchSelect');
    sel.innerHTML = d.businesses.map(b => `<option value="${esc(b.id)}">${esc(b.name)} (${esc(b.business_type)})</option>`).join('');
    if (!state.tenantId || !d.businesses.some(b => b.id === state.tenantId)) {
      state.tenantId = d.businesses[0]?.id || 'default';
    }
    sel.value = state.tenantId;
    const activeBiz = d.businesses.find(b => b.id === state.tenantId);
    if (activeBiz) {
      document.getElementById('activeBizName').textContent = activeBiz.name;
      document.getElementById('activeBizType').textContent = activeBiz.business_type;
    }
  } catch (_) {}
}

async function switchTenant(id) {
  state.tenantId = id;
  localStorage.setItem('bm_tenant_id', id);
  await bootAuthenticatedApp();
}

function navigate(section, btnEl) {
  state.currentSection = section;
  document.querySelectorAll('.section-view').forEach(s => s.classList.add('hidden'));
  const target = document.getElementById('sec-' + section);
  if (target) target.classList.remove('hidden');

  document.querySelectorAll('#sidebarNav .nav-btn').forEach(b => b.classList.remove('active'));
  const activeBtn = btnEl || document.querySelector(`#sidebarNav .nav-btn[data-section="${section}"]`);
  if (activeBtn) activeBtn.classList.add('active');
  document.getElementById('sidebar').classList.remove('open');

  refreshCurrentSection();
}

async function refreshCurrentSection() {
  const s = state.currentSection;
  try {
    await loadWaBadge();
    if (s === 'superadmin') await loadSuperAdmin();
    else if (s === 'overview') await loadOverview();
    else if (s === 'whatsapp') await loadWhatsAppSection();
    else if (s === 'inbox') await loadInboxThreads();
    else if (s === 'contacts') await loadContacts();
    else if (s === 'leads') await loadLeadsPipeline();
    else if (s === 'appointments') await loadAppointments();
    else if (s === 'bookings') await loadBookings();
    else if (s === 'orders') await loadOrders();
    else if (s === 'products') await loadProductsAndExtractions();
    else if (s === 'faq') await loadFaqs();
    else if (s === 'ratelists') await loadRateLists();
    else if (s === 'campaigns') await loadCampaignsSection();
    else if (s === 'templates') await loadTemplates();
    else if (s === 'automations') await loadAutomations();
    else if (s === 'staff') await loadStaff();
    else if (s === 'analytics') await loadAnalyticsSection();
    else if (s === 'settings') await loadSettingsSection();
  } catch (err) {
    toast(err.message, true);
  }
}

async function loadWaBadge() {
  try {
    const s = await api('/api/status');
    const b = document.getElementById('topWaBadge');
    b.textContent = 'WA: ' + s.connection;
    b.className = 'pill ' + (s.connection === 'open' ? 'ok' : (s.connection === 'qr' ? 'qr' : 'bad'));
  } catch (_) {}
}

// === SUPER ADMIN ===
async function loadSuperAdmin() {
  const [ov, bizData] = await Promise.all([api('/api/superadmin/overview'), api('/api/superadmin/businesses')]);
  const o = ov.overview;
  document.getElementById('saKpis').innerHTML = `
    <div class="card span3"><div class="kpi-label">Total Businesses</div><div class="kpi-value">${o.totalBusinesses}</div><div class="kpi-foot">${o.activeBusinesses} active</div></div>
    <div class="card span3"><div class="kpi-label">WhatsApp Fleet</div><div class="kpi-value">${o.connectedWhatsapp}</div><div class="kpi-foot">${o.disconnectedWhatsapp} disconnected</div></div>
    <div class="card span3"><div class="kpi-label">Total Messages</div><div class="kpi-value">${o.totalMessages}</div><div class="kpi-foot">Across all tenants</div></div>
    <div class="card span3"><div class="kpi-label">Pending Queue</div><div class="kpi-value">${o.pendingAppointments + o.pendingOrders}</div><div class="kpi-foot">${o.pendingAppointments} apt · ${o.pendingOrders} orders</div></div>
  `;

  const modsMeta = bizData.availableModules || [];
  document.getElementById('saBusinessesList').innerHTML = bizData.businesses.map(b => `
    <div class="item">
      <div class="item-head">
        <div>
          <strong>${esc(b.name)}</strong> <span class="pill">${esc(b.business_type)}</span> <span class="pill ${esc(b.status)}">${esc(b.status)}</span>
          <div class="muted">ID: ${esc(b.id)} · Plan: ${esc(b.subscription_plan)} · WA: ${esc(b.whatsapp?.connection || 'disconnected')} · Msgs: ${b.counts?.messages || 0}</div>
        </div>
        <div class="btn-row">
          <button class="small outline" onclick="switchTenant('${esc(b.id)}')">Open Workspace</button>
          <button class="small ${b.status === 'active' ? 'danger' : 'success'}" onclick="saToggleBusiness('${esc(b.id)}','${b.status === 'active' ? 'inactive' : 'active'}')">${b.status === 'active' ? 'Deactivate' : 'Activate'}</button>
        </div>
      </div>
      <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap">
        ${modsMeta.map(m => `
          <label style="display:inline-flex;align-items:center;margin:0;font-size:11px;background:#161620;padding:4px 8px;border-radius:8px;border:1px solid #282835">
            <input type="checkbox" ${b.modules?.[m.key] ? 'checked' : ''} onchange="saToggleModule('${esc(b.id)}','${esc(m.key)}',this.checked)" />
            ${esc(m.name)}
          </label>
        `).join('')}
      </div>
    </div>
  `).join('');
}

async function saCreateBusiness() {
  try {
    const payload = {
      name: document.getElementById('saNewBizName').value.trim(),
      businessType: document.getElementById('saNewBizType').value,
      subscriptionPlan: document.getElementById('saNewBizPlan').value,
      adminEmail: document.getElementById('saNewAdminEmail').value.trim(),
      adminPassword: document.getElementById('saNewAdminPass').value
    };
    await api('/api/superadmin/businesses', { method: 'POST', body: JSON.stringify(payload) });
    toast('Business account created');
    document.getElementById('saNewBizName').value = '';
    document.getElementById('saNewAdminEmail').value = '';
    document.getElementById('saNewAdminPass').value = '';
    await loadSuperAdminTenantPicker();
    await loadSuperAdmin();
  } catch (err) { toast(err.message, true); }
}

async function saToggleBusiness(id, status) {
  await api('/api/superadmin/businesses/' + id, { method: 'PUT', body: JSON.stringify({ status }) });
  toast('Business status updated to ' + status);
  await loadSuperAdmin();
}

async function saToggleModule(bizId, modKey, enabled) {
  await api(`/api/superadmin/businesses/${bizId}/modules`, {
    method: 'PUT',
    body: JSON.stringify({ modules: { [modKey]: enabled } })
  });
  toast(`Module ${modKey} ${enabled ? 'enabled' : 'disabled'}`);
}

// === OVERVIEW ===
function renderTrendSvg(daily = []) {
  if (!daily.length) return '<div class="empty-state">No message history yet.</div>';
  const maxVal = Math.max(1, ...daily.map(d => d.inbound + d.outbound));
  const w = 520, h = 160, pad = 24;
  const barW = Math.floor((w - pad * 2) / daily.length) - 8;
  const bars = daily.map((d, i) => {
    const total = d.inbound + d.outbound;
    const bh = Math.round((total / maxVal) * (h - 46));
    const x = pad + i * (barW + 8);
    const y = h - 24 - bh;
    return `
      <rect x="${x}" y="${y}" width="${barW}" height="${bh}" rx="4" fill="url(#goldGrad)" />
      <text x="${x + barW / 2}" y="${h - 8}" text-anchor="middle" fill="#9b9689" font-size="10">${d.date.slice(5)}</text>
      <text x="${x + barW / 2}" y="${Math.max(12, y - 4)}" text-anchor="middle" fill="#f5d77a" font-size="10">${total}</text>
    `;
  }).join('');
  return `
    <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto">
      <defs><linearGradient id="goldGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#f5d77a"/><stop offset="100%" stop-color="#9b7a1f"/></linearGradient></defs>
      ${bars}
    </svg>
  `;
}

async function loadOverview() {
  const [anaRes, stRes, msgRes, aptRes, ordRes] = await Promise.all([
    api('/api/analytics'),
    api('/api/status'),
    api('/api/messages'),
    api('/api/appointments?status=pending').catch(() => ({ appointments: [] })),
    api('/api/orders?status=pending').catch(() => ({ orders: [] }))
  ]);

  const a = anaRes.analytics;
  document.getElementById('ovContacts').textContent = a.contacts;
  document.getElementById('ovMessages').textContent = a.messages;
  document.getElementById('ovInOut').textContent = `${a.inbound} inbound · ${a.outbound} outbound`;
  document.getElementById('ovPending').textContent = (a.pendingAppointments || 0) + (a.pendingOrders || 0) + (a.pendingBookings || 0);
  document.getElementById('ovPendingBreak').textContent = `${a.pendingAppointments || 0} apt · ${a.pendingOrders || 0} ord · ${a.pendingBookings || 0} bkg`;
  document.getElementById('ovDue').textContent = a.dueFollowUps;
  document.getElementById('ovWaStatusText').textContent = `Connection: ${stRes.connection}${stRes.phoneNumber ? ' (' + stRes.phoneNumber + ')' : ''}`;
  document.getElementById('overviewTrendChart').innerHTML = renderTrendSvg(a.dailyMessages || []);

  document.getElementById('ovRecentMsgs').innerHTML = (msgRes.messages || []).slice(0, 10).map(m => `
    <div class="item">
      <div class="item-head"><strong>${esc(m.fromMe ? 'Outbound' : m.phone)}</strong><span class="muted">${new Date(m.timestamp).toLocaleString()}</span></div>
      <div>${esc(m.text)}</div>
    </div>
  `).join('') || '<div class="empty-state">No WhatsApp messages yet.</div>';

  const pendingItems = [
    ...(aptRes.appointments || []).map(x => `<div class="item"><strong>Appointment: ${esc(x.patient_name)}</strong> <span class="pill pending">pending</span><div class="muted">${esc(x.appointment_date)} ${esc(x.appointment_time)} · ${esc(x.problem_service)}</div></div>`),
    ...(ordRes.orders || []).map(x => `<div class="item"><strong>Order: ${esc(x.customer_name)}</strong> <span class="pill pending">pending</span><div class="muted">${esc(x.items_summary)}</div></div>`)
  ];
  document.getElementById('ovPendingList').innerHTML = pendingItems.slice(0, 10).join('') || '<div class="empty-state">No pending approvals right now.</div>';
}

async function quickSendMsg() {
  const out = document.getElementById('qsSendOut');
  try {
    out.classList.remove('hidden');
    out.textContent = 'Sending...';
    const r = await api('/api/send', {
      method: 'POST',
      body: JSON.stringify({ to: document.getElementById('qsTo').value.trim(), message: document.getElementById('qsMsg').value.trim() })
    });
    out.textContent = JSON.stringify(r, null, 2);
    toast('WhatsApp message sent');
  } catch (err) {
    out.textContent = err.message;
    toast(err.message, true);
  }
}

// === WHATSAPP CONNECTIONS ===
async function loadWhatsAppSection() {
  const [st, qrRes] = await Promise.all([api('/api/status'), api('/api/qr')]);
  document.getElementById('waConnDetails').innerHTML = `
    <div class="item"><strong>Status:</strong> <span class="pill ${esc(st.connection)}">${esc(st.connection)}</span></div>
    <div class="item"><strong>Connected Number:</strong> ${esc(st.phoneNumber || 'Not linked')}</div>
    <div class="item"><strong>Reconnect Attempts:</strong> ${st.reconnectAttempts || 0}</div>
    <div class="item"><strong>Last Error:</strong> ${esc(st.lastError || 'None')}</div>
  `;
  const qrBox = document.getElementById('waQrBox');
  qrBox.innerHTML = qrRes.qrDataUrl
    ? `<div style="background:#fff;padding:12px;border-radius:14px;display:inline-block"><img src="${qrRes.qrDataUrl}" style="width:260px;height:260px;display:block" alt="WhatsApp QR" /></div><p class="muted">Scan via WhatsApp → Linked Devices → Link a Device</p>`
    : `<div class="empty-state">${st.connection === 'open' ? 'WhatsApp is connected and healthy.' : 'No QR active right now. Click "Generate New QR" to link a phone.'}</div>`;

  document.getElementById('waHealthLogs').innerHTML = (st.healthLogs || []).map(l => `
    <div class="item"><span class="pill">${esc(l.level)}</span> <span class="muted">${new Date(l.ts).toLocaleString()}</span><div style="margin-top:4px">${esc(l.message)}</div></div>
  `).join('') || '<div class="empty-state">No connection events logged yet.</div>';
}

async function waReconnect(mode) {
  try {
    await api('/api/reconnect', { method: 'POST', body: JSON.stringify({ mode }) });
    toast('WhatsApp reconnect initiated');
    setTimeout(loadWhatsAppSection, 1500);
    setTimeout(loadWhatsAppSection, 3500);
  } catch (err) { toast(err.message, true); }
}

async function waLogout() {
  await api('/api/logout', { method: 'POST' });
  toast('WhatsApp session logged out');
  await loadWhatsAppSection();
}

// === SHARED INBOX ===
async function loadInboxThreads() {
  const r = await api('/api/inbox/conversations');
  const box = document.getElementById('inboxThreads');
  box.innerHTML = (r.conversations || []).map(c => `
    <div class="thread-item ${state.activeInboxJid === c.jid ? 'active' : ''}" onclick="openInboxThread('${esc(c.jid)}')">
      <div class="item-head">
        <strong>${esc(c.contact_name || c.phone || c.jid)}</strong>
        ${c.bot_paused ? '<span class="pill pending">Bot Paused</span>' : '<span class="pill ok">Bot Active</span>'}
      </div>
      <div class="muted" style="margin-top:4px">${esc((c.last_message || '').slice(0, 65))}</div>
    </div>
  `).join('') || '<div class="empty-state" style="margin:12px">No customer threads yet.</div>';
}

async function openInboxThread(jid) {
  state.activeInboxJid = jid;
  await loadInboxThreads();
  const data = await api(`/api/inbox/conversations/${encodeURIComponent(jid)}/messages`);
  const conv = data.conversation || {};
  const contact = data.contact || {};

  document.getElementById('inboxActiveTitle').textContent = contact.name || contact.phone || jid;
  document.getElementById('inboxActiveMeta').textContent = `${contact.phone || jid} · Lang: ${contact.preferred_language || 'english'} · ${conv.bot_paused ? 'HUMAN CONTROL (Bot Paused)' : 'Bot Automated'}`;

  document.getElementById('inboxControlBtns').innerHTML = `
    ${conv.bot_paused
      ? `<button class="small success" onclick="inboxToggleBot('resume')">Resume Bot</button>`
      : `<button class="small outline" onclick="inboxToggleBot('takeover')">Take Over (Pause Bot)</button>`}
  `;

  document.getElementById('inboxMessages').innerHTML = (data.messages || []).map(m => `
    <div class="bubble ${m.from_me ? 'out' : 'in'}">
      <div>${esc(m.text)}</div>
      <div class="bubble-meta">${esc(m.sender_type)} · ${new Date(m.created_at).toLocaleTimeString()}</div>
    </div>
  `).join('') || '<div class="empty-state">No messages in this thread.</div>';

  const notes = conv.internal_notes || [];
  document.getElementById('inboxNotesList').innerHTML = notes.length
    ? 'Internal notes: ' + notes.map(n => `[${esc(n.author)}] ${esc(n.note)}`).join(' | ')
    : '';
}

async function inboxToggleBot(action) {
  if (!state.activeInboxJid) return;
  await api(`/api/inbox/conversations/${encodeURIComponent(state.activeInboxJid)}/${action}`, { method: 'POST' });
  toast(action === 'resume' ? 'Automation resumed for customer' : 'Bot paused — human control active');
  await openInboxThread(state.activeInboxJid);
}

async function inboxSendReply() {
  if (!state.activeInboxJid) return toast('Select a conversation first', true);
  const input = document.getElementById('inboxReplyInput');
  const message = input.value.trim();
  if (!message) return;
  await api(`/api/inbox/conversations/${encodeURIComponent(state.activeInboxJid)}/reply`, {
    method: 'POST',
    body: JSON.stringify({ message, pauseBot: true })
  });
  input.value = '';
  toast('Reply sent');
  await openInboxThread(state.activeInboxJid);
}

async function inboxAddNote() {
  if (!state.activeInboxJid) return;
  const input = document.getElementById('inboxNoteInput');
  const note = input.value.trim();
  if (!note) return;
  await api(`/api/inbox/conversations/${encodeURIComponent(state.activeInboxJid)}/notes`, {
    method: 'POST',
    body: JSON.stringify({ note })
  });
  input.value = '';
  toast('Internal note saved');
  await openInboxThread(state.activeInboxJid);
}

// === CONTACTS & LEADS ===
async function loadContacts() {
  const q = document.getElementById('contactSearch')?.value.trim() || '';
  const r = await api('/api/contacts' + (q ? '?q=' + encodeURIComponent(q) : ''));
  state.contacts = r.contacts || [];
  document.getElementById('contactsList').innerHTML = state.contacts.map(c => `
    <div class="item">
      <div class="item-head">
        <div><strong>${esc(c.name || c.phone)}</strong> <span class="pill">${esc(c.status)}</span></div>
        <div class="btn-row">
          <button class="small outline" onclick="prefillContact('${esc(c.phone)}')">Edit</button>
          <button class="small danger" onclick="confirmAction('Delete contact?', () => deleteContact('${esc(c.jid)}'))">Delete</button>
        </div>
      </div>
      <div class="muted">${esc(c.phone)} · Source: ${esc(c.source)} · Follow-up: ${esc(c.nextFollowUpAt || '-')}</div>
      <div>${(c.tags || []).map(t => `<span class="pill">${esc(t)}</span>`).join('')}</div>
    </div>
  `).join('') || '<div class="empty-state">No contacts found.</div>';
}

function prefillContact(phone) {
  const c = state.contacts.find(x => x.phone === phone);
  if (!c) return;
  document.getElementById('cPhone').value = c.phone || '';
  document.getElementById('cName').value = c.name || '';
  document.getElementById('cStatus').value = c.status || 'new';
  document.getElementById('cTags').value = (c.tags || []).join(', ');
  document.getElementById('cSource').value = c.source || '';
  document.getElementById('cValue').value = c.value || '';
  document.getElementById('cFollow').value = c.nextFollowUpAt || '';
  document.getElementById('cNotes').value = c.notes || '';
}

async function saveContact() {
  await api('/api/contacts', {
    method: 'POST',
    body: JSON.stringify({
      phone: document.getElementById('cPhone').value.trim(),
      name: document.getElementById('cName').value.trim(),
      status: document.getElementById('cStatus').value,
      tags: document.getElementById('cTags').value.split(',').map(x => x.trim()).filter(Boolean),
      source: document.getElementById('cSource').value.trim(),
      value: document.getElementById('cValue').value.trim(),
      nextFollowUpAt: document.getElementById('cFollow').value.trim(),
      notes: document.getElementById('cNotes').value.trim()
    })
  });
  toast('Contact saved');
  await loadContacts();
}

async function deleteContact(jid) {
  await api('/api/contacts/' + encodeURIComponent(jid), { method: 'DELETE' });
  toast('Contact deleted');
  await loadContacts();
}

async function loadLeadsPipeline() {
  const [cRes, tRes] = await Promise.all([api('/api/contacts'), api('/api/tasks')]);
  const contacts = cRes.contacts || [];
  const statuses = ['new', 'contacted', 'qualified', 'won', 'lost'];
  document.getElementById('leadsKanban').innerHTML = statuses.map(st => `
    <div class="kanban-col">
      <h4>${st} (${contacts.filter(c => (c.status || 'new') === st).length})</h4>
      ${contacts.filter(c => (c.status || 'new') === st).map(c => `
        <div class="kanban-card"><strong>${esc(c.name || c.phone)}</strong><div class="muted">${esc((c.lastMessage || '').slice(0, 50))}</div></div>
      `).join('') || '<div class="muted">Empty</div>'}
    </div>
  `).join('');

  document.getElementById('tasksList').innerHTML = (tRes.tasks || []).map(t => `
    <div class="item">
      <div class="item-head">
        <div><strong>${esc(t.title)}</strong> <span class="pill ${t.done ? 'completed' : 'pending'}">${t.done ? 'Done' : 'Open'}</span></div>
        <button class="small ${t.done ? 'secondary' : 'success'}" onclick="toggleTask('${esc(t.id)}', ${!t.done})">${t.done ? 'Reopen' : 'Mark Done'}</button>
      </div>
      <div class="muted">${esc(t.phone)} · Due: ${esc(t.dueAt || '-')}</div>
    </div>
  `).join('') || '<div class="empty-state">No tasks yet.</div>';
}

async function addTask() {
  await api('/api/tasks', {
    method: 'POST',
    body: JSON.stringify({
      title: document.getElementById('taskTitle').value.trim(),
      phone: document.getElementById('taskPhone').value.trim(),
      dueAt: document.getElementById('taskDue').value.trim()
    })
  });
  toast('Task added');
  await loadLeadsPipeline();
}

async function toggleTask(id, done) {
  await api('/api/tasks/' + id, { method: 'PUT', body: JSON.stringify({ done }) });
  await loadLeadsPipeline();
}

// === APPOINTMENTS ===
async function loadAppointments() {
  const st = document.getElementById('aptFilterStatus')?.value || '';
  const dt = document.getElementById('aptFilterDate')?.value || '';
  const qs = new URLSearchParams();
  if (st) qs.set('status', st);
  if (dt) qs.set('date', dt);
  const r = await api('/api/appointments' + (qs.toString() ? '?' + qs.toString() : ''));
  const rows = r.appointments || [];
  const wrap = document.getElementById('appointmentsTableWrap');
  if (!rows.length) {
    wrap.innerHTML = '<div class="empty-state">No appointments match the current filter.</div>';
    return;
  }
  wrap.innerHTML = `
    <table>
      <thead><tr><th>Patient</th><th>Problem / Service</th><th>Date & Time</th><th>Type</th><th>Status</th><th>Staff Actions</th></tr></thead>
      <tbody>
        ${rows.map(a => `
          <tr>
            <td><strong>${esc(a.patient_name)}</strong><div class="muted">${esc(a.patient_phone || a.phone)}</div></td>
            <td>${esc(a.problem_service)}</td>
            <td><strong>${esc(a.appointment_date)}</strong><div class="muted">${esc(a.appointment_time)}</div></td>
            <td><span class="pill">${esc(a.patient_type)}</span></td>
            <td><span class="pill ${esc(a.status)}">${esc(a.status)}</span></td>
            <td>
              <div class="btn-row">
                ${a.status === 'pending' || a.status === 'reschedule_requested' ? `<button class="small success" onclick="confirmAction('Confirm this appointment and notify patient via WhatsApp?', () => updateAptStatus('${esc(a.id)}','confirmed'))">Confirm</button>` : ''}
                ${a.status === 'pending' ? `<button class="small danger" onclick="confirmAction('Reject this appointment?', () => updateAptStatus('${esc(a.id)}','rejected'))">Reject</button>` : ''}
                ${a.status === 'confirmed' ? `<button class="small outline" onclick="updateAptStatus('${esc(a.id)}','completed')">Complete</button>` : ''}
                ${a.status !== 'cancelled' && a.status !== 'completed' ? `<button class="small secondary" onclick="updateAptStatus('${esc(a.id)}','cancelled')">Cancel</button>` : ''}
              </div>
            </td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

async function updateAptStatus(id, status) {
  try {
    const r = await api(`/api/appointments/${id}/status`, { method: 'PUT', body: JSON.stringify({ status }) });
    toast(`Appointment ${status}${r.waNotified ? ' (Patient notified)' : ''}`);
    await loadAppointments();
  } catch (err) { toast(err.message, true); }
}

function openNewAptModal() {
  const bd = document.getElementById('modalBackdrop');
  const card = document.getElementById('modalCard');
  card.innerHTML = `
    <h3>New Pending Appointment Request</h3>
    <label>Patient Name</label><input id="mAptName" />
    <label>Phone</label><input id="mAptPhone" placeholder="919876543210" />
    <label>Dental Problem / Service</label><input id="mAptConcern" />
    <label>Date</label><input id="mAptDate" type="date" />
    <label>Time</label><input id="mAptTime" placeholder="11:00 AM" />
    <label>Patient Type</label><select id="mAptType"><option value="new">New</option><option value="existing">Existing</option></select>
    <div class="btn-row" style="justify-content:flex-end">
      <button class="secondary" onclick="closeModal()">Cancel</button>
      <button onclick="submitNewAptModal()">Save Pending Request</button>
    </div>
  `;
  bd.classList.remove('hidden');
}

async function submitNewAptModal() {
  try {
    await api('/api/appointments', {
      method: 'POST',
      body: JSON.stringify({
        patientName: document.getElementById('mAptName').value.trim(),
        patientPhone: document.getElementById('mAptPhone').value.trim(),
        problemService: document.getElementById('mAptConcern').value.trim(),
        appointmentDate: document.getElementById('mAptDate').value,
        appointmentTime: document.getElementById('mAptTime').value.trim(),
        patientType: document.getElementById('mAptType').value
      })
    });
    closeModal();
    toast('Pending appointment request created');
    await loadAppointments();
  } catch (err) { toast(err.message, true); }
}

// === BOOKINGS ===
async function loadBookings() {
  const r = await api('/api/bookings');
  document.getElementById('bookingsList').innerHTML = (r.bookings || []).map(b => `
    <div class="item">
      <div class="item-head">
        <div><strong>${esc(b.booking_type)}</strong> — ${esc(b.name || b.phone)} <span class="pill ${esc(b.status)}">${esc(b.status)}</span></div>
        <div class="btn-row">
          ${b.status === 'pending' ? `<button class="small success" onclick="confirmAction('Confirm booking and notify customer?', () => updateBookingStatus('${esc(b.id)}','confirmed'))">Confirm</button>` : ''}
          ${b.status !== 'cancelled' ? `<button class="small danger" onclick="updateBookingStatus('${esc(b.id)}','cancelled')">Cancel</button>` : ''}
        </div>
      </div>
      <div class="muted">Phone: ${esc(b.phone)} · Date: ${esc(b.booking_date || '-')} ${esc(b.booking_time || '')} · Guests: ${esc(b.guests || '-')}</div>
    </div>
  `).join('') || '<div class="empty-state">No bookings yet.</div>';
}

async function updateBookingStatus(id, status) {
  await api('/api/bookings/' + id, { method: 'PUT', body: JSON.stringify({ status }) });
  toast('Booking updated: ' + status);
  await loadBookings();
}

// === ORDERS ===
async function loadOrders() {
  const st = document.getElementById('orderFilterStatus')?.value || '';
  const q = (document.getElementById('orderSearch')?.value || '').trim().toLowerCase();
  const [r, anaRes, stfRes] = await Promise.all([
    api('/api/orders' + (st ? '?status=' + encodeURIComponent(st) : '')),
    api('/api/analytics'),
    api('/api/staff').catch(() => ({ staff: [] }))
  ]);

  const a = anaRes.analytics || {};
  const kpiEl = document.getElementById('ordersKpis');
  if (kpiEl) {
    kpiEl.innerHTML = `
      <div class="card span3"><div class="kpi-label">Today's Orders</div><div class="kpi-value">${a.todayOrders || 0}</div><div class="kpi-foot">${a.orders || 0} total orders</div></div>
      <div class="card span3"><div class="kpi-label">Pending Approval</div><div class="kpi-value">${a.pendingOrders || 0}</div><div class="kpi-foot">Awaiting staff action</div></div>
      <div class="card span3"><div class="kpi-label">Accepted / Completed</div><div class="kpi-value">${(a.acceptedOrders || 0) + (a.completedOrders || 0)}</div><div class="kpi-foot">${a.acceptedOrders || 0} active · ${a.completedOrders || 0} completed</div></div>
      <div class="card span3"><div class="kpi-label">Verified Revenue</div><div class="kpi-value">₹${a.totalRevenue || 0}</div><div class="kpi-foot">From accepted/completed orders</div></div>
    `;
  }

  let orders = r.orders || [];
  if (q) {
    orders = orders.filter(o => JSON.stringify(o).toLowerCase().includes(q));
  }
  const staffList = stfRes.staff || [];

  document.getElementById('ordersList').innerHTML = orders.map(o => `
    <div class="item">
      <div class="item-head">
        <div>
          <strong>${esc(o.customer_name)}</strong> <span class="pill">${esc(o.order_type)}</span>
          <span class="pill ${esc(o.status)}">${esc(o.status)}</span>
          <span class="muted" style="margin-left:6px">${esc(o.id)}</span>
        </div>
        <div class="btn-row">
          ${o.status === 'pending' ? `<button class="small success" onclick="confirmAction('Accept order and notify customer via WhatsApp?', () => updateOrderStatus('${esc(o.id)}','accepted'))">Accept</button>` : ''}
          ${o.status === 'pending' ? `<button class="small danger" onclick="confirmAction('Reject this order and notify customer?', () => updateOrderStatus('${esc(o.id)}','rejected'))">Reject</button>` : ''}
          ${o.status === 'accepted' ? `<button class="small outline" onclick="updateOrderStatus('${esc(o.id)}','preparing')">Preparing</button>` : ''}
          ${o.status === 'preparing' ? `<button class="small outline" onclick="updateOrderStatus('${esc(o.id)}','ready')">Ready</button>` : ''}
          ${(o.status === 'ready' || o.status === 'preparing') && o.order_type === 'delivery' ? `<button class="small outline" onclick="updateOrderStatus('${esc(o.id)}','out_for_delivery')">Out for Delivery</button>` : ''}
          ${['accepted', 'preparing', 'ready', 'out_for_delivery'].includes(o.status) ? `<button class="small success" onclick="updateOrderStatus('${esc(o.id)}','completed')">Completed</button>` : ''}
          ${['pending', 'accepted', 'preparing'].includes(o.status) ? `<button class="small secondary" onclick="updateOrderStatus('${esc(o.id)}','cancelled')">Cancel</button>` : ''}
        </div>
      </div>
      <div style="margin:6px 0"><strong>${esc(o.items_summary)}</strong> ${o.total_amount ? `· <strong>₹${esc(o.total_amount)}</strong>` : ''}</div>
      <div class="muted">${o.order_type === 'delivery' ? `Address: ${esc(o.delivery_address)} · ` : 'Pickup Order · '}Contact: ${esc(o.customer_phone)} · Created: ${new Date(o.created_at).toLocaleString()}</div>
      <div class="btn-row" style="margin-top:8px">
        ${staffList.length ? `
          <select style="width:auto;margin:0;padding:5px 8px" onchange="assignOrderStaff('${esc(o.id)}', this.value)">
            <option value="">Assign Staff...</option>
            ${staffList.map(s => `<option value="${esc(s.id)}" ${o.assigned_staff_id === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
          </select>
        ` : ''}
        <input id="ordNote_${esc(o.id)}" value="${esc(o.staff_notes || '')}" placeholder="Internal staff note..." style="margin:0;padding:5px 8px;flex:1;min-width:160px" />
        <button class="small secondary" onclick="saveOrderNote('${esc(o.id)}')">Save Note</button>
      </div>
    </div>
  `).join('') || '<div class="empty-state">No orders match the current filter.</div>';
}

async function updateOrderStatus(id, status) {
  await api(`/api/orders/${id}/status`, { method: 'PUT', body: JSON.stringify({ status }) });
  toast('Order status: ' + status);
  await loadOrders();
}

async function assignOrderStaff(id, staffId) {
  await api(`/api/orders/${id}/assign`, { method: 'PUT', body: JSON.stringify({ staffId: staffId || null }) });
  toast('Staff assigned to order');
}

async function saveOrderNote(id) {
  const note = document.getElementById('ordNote_' + id)?.value || '';
  await api(`/api/orders/${id}/notes`, { method: 'PUT', body: JSON.stringify({ staffNotes: note }) });
  toast('Order note saved');
}

// === PRODUCTS & PDF MENU EXTRACTION ===
async function loadProductsAndExtractions() {
  const [pRes, eRes] = await Promise.all([api('/api/products'), api('/api/menu/pdf-extractions')]);
  document.getElementById('productsList').innerHTML = (pRes.products || []).map(p => `
    <div class="item">
      <div class="item-head">
        <div>
          <strong>${esc(p.name)}</strong>
          ${p.price ? `<span class="pill">₹${esc(p.price)}</span>` : ''}
          ${p.category ? `<span class="pill blue">${esc(p.category)}</span>` : ''}
          ${p.veg_type && p.veg_type !== 'unknown' ? `<span class="pill ${p.veg_type === 'veg' ? 'ok' : 'bad'}">${esc(p.veg_type)}</span>` : ''}
        </div>
        <button class="small danger" onclick="deleteProduct('${esc(p.id)}')">Delete</button>
      </div>
      ${p.description ? `<div class="muted">${esc(p.description)}</div>` : ''}
    </div>
  `).join('') || '<div class="empty-state">No menu items or products yet.</div>';

  const pendingExt = (eRes.extractions || []).find(x => x.status === 'pending_review');
  if (pendingExt) renderPdfReview(pendingExt);
}

async function saveProduct() {
  await api('/api/products', {
    method: 'POST',
    body: JSON.stringify({
      name: document.getElementById('prdName').value.trim(),
      category: document.getElementById('prdCat').value.trim() || 'General',
      price: document.getElementById('prdPrice').value.trim(),
      vegType: document.getElementById('prdVeg').value,
      description: document.getElementById('prdDesc').value.trim(),
      specialOffer: document.getElementById('prdOffer').value.trim(),
      available: document.getElementById('prdAvail').checked
    })
  });
  document.getElementById('prdName').value = '';
  document.getElementById('prdPrice').value = '';
  document.getElementById('prdDesc').value = '';
  toast('Item saved');
  await loadProductsAndExtractions();
}

async function deleteProduct(id) {
  await api('/api/products/' + id, { method: 'DELETE' });
  toast('Item deleted');
  await loadProductsAndExtractions();
}

async function uploadMenuPdf() {
  const fileInput = document.getElementById('menuPdfFile');
  if (!fileInput.files.length) return toast('Choose a PDF file first', true);
  const fd = new FormData();
  fd.append('menuPdf', fileInput.files[0]);
  const r = await api('/api/menu/pdf-upload', { method: 'POST', body: fd });
  toast(`Extracted ${r.extraction.extracted_items.length} items for review`);
  renderPdfReview(r.extraction);
}

function renderPdfReview(ext) {
  state.currentExtractionId = ext.id;
  state.currentExtractionItems = JSON.parse(JSON.stringify(ext.extracted_items || []));
  document.getElementById('pdfReviewPanel').classList.remove('hidden');
  document.getElementById('pdfReviewRows').innerHTML = state.currentExtractionItems.map((it, idx) => `
    <div class="item" style="display:grid;grid-template-columns:2fr 1fr 1fr 1fr auto;gap:6px;align-items:center">
      <input value="${esc(it.name)}" onchange="state.currentExtractionItems[${idx}].name=this.value" style="margin:0" />
      <input value="${esc(it.price)}" onchange="state.currentExtractionItems[${idx}].price=this.value" style="margin:0" />
      <input value="${esc(it.category)}" onchange="state.currentExtractionItems[${idx}].category=this.value" style="margin:0" />
      <select onchange="state.currentExtractionItems[${idx}].vegType=this.value" style="margin:0">
        <option value="veg" ${it.vegType === 'veg' ? 'selected' : ''}>Veg</option>
        <option value="non-veg" ${it.vegType === 'non-veg' ? 'selected' : ''}>Non-Veg</option>
        <option value="unknown" ${it.vegType === 'unknown' ? 'selected' : ''}>Other</option>
      </select>
      <button class="small danger" onclick="state.currentExtractionItems.splice(${idx},1);renderPdfReview({id:state.currentExtractionId,extracted_items:state.currentExtractionItems})">X</button>
    </div>
  `).join('') || '<div class="muted">No items extracted from PDF. Add items manually or upload a clearer PDF.</div>';
}

async function approvePdfExtraction() {
  if (!state.currentExtractionId) return;
  const replaceExisting = document.getElementById('pdfReplaceExisting').checked;
  const r = await api(`/api/menu/pdf-extractions/${state.currentExtractionId}/approve`, {
    method: 'POST',
    body: JSON.stringify({ items: state.currentExtractionItems, replaceExisting })
  });
  document.getElementById('pdfReviewPanel').classList.add('hidden');
  toast(`Approved & saved ${r.savedCount} menu items`);
  await loadProductsAndExtractions();
}

// === FAQ & RATE LISTS ===
async function loadFaqs() {
  const r = await api('/api/faqs');
  document.getElementById('faqsList').innerHTML = (r.faqs || []).map(f => `
    <div class="item">
      <div class="item-head">
        <div><strong>${esc(f.question)}</strong> <span class="pill">${esc(f.language)}</span> <span class="pill blue">${esc(f.category)}</span></div>
        <button class="small danger" onclick="deleteFaq('${esc(f.id)}')">Delete</button>
      </div>
      <div style="margin-top:6px">${esc(f.answer)}</div>
    </div>
  `).join('') || '<div class="empty-state">No FAQs configured yet.</div>';
}

async function saveFaq() {
  await api('/api/faqs', {
    method: 'POST',
    body: JSON.stringify({
      question: document.getElementById('faqQ').value.trim(),
      answer: document.getElementById('faqA').value.trim(),
      category: document.getElementById('faqCat').value.trim(),
      language: document.getElementById('faqLang').value,
      active: document.getElementById('faqActive').checked
    })
  });
  document.getElementById('faqQ').value = '';
  document.getElementById('faqA').value = '';
  toast('FAQ saved');
  await loadFaqs();
}

async function deleteFaq(id) {
  await api('/api/faqs/' + id, { method: 'DELETE' });
  await loadFaqs();
}

async function loadRateLists() {
  const r = await api('/api/rate-lists');
  document.getElementById('rateListItems').innerHTML = (r.rateLists || []).map(x => `
    <div class="item">
      <div class="item-head">
        <div><strong>${esc(x.name)}</strong> <span class="pill">₹${esc(x.price)}</span> <span class="pill blue">${esc(x.category)}</span></div>
        <button class="small danger" onclick="deleteRateItem('${esc(x.id)}')">Delete</button>
      </div>
      <div class="muted">${esc(x.description)}</div>
    </div>
  `).join('') || '<div class="empty-state">No rate list items yet.</div>';
}

async function saveRateItem() {
  await api('/api/rate-lists', {
    method: 'POST',
    body: JSON.stringify({
      name: document.getElementById('rlName').value.trim(),
      price: document.getElementById('rlPrice').value.trim(),
      category: document.getElementById('rlCat').value.trim(),
      description: document.getElementById('rlDesc').value.trim(),
      available: document.getElementById('rlAvail').checked
    })
  });
  document.getElementById('rlName').value = '';
  document.getElementById('rlPrice').value = '';
  document.getElementById('rlDesc').value = '';
  toast('Rate item saved');
  await loadRateLists();
}

async function deleteRateItem(id) {
  await api('/api/rate-lists/' + id, { method: 'DELETE' });
  await loadRateLists();
}

// === CAMPAIGNS, TEMPLATES, AUTOMATIONS ===
async function loadCampaignsSection() {
  const [cRes, tRes] = await Promise.all([api('/api/campaigns'), api('/api/templates')]);
  document.getElementById('campTpl').innerHTML = '<option value="">No template</option>' + (tRes.templates || []).map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
  document.getElementById('campaignsList').innerHTML = (cRes.campaigns || []).map(c => `
    <div class="item">
      <strong>${esc(c.name)}</strong> <span class="pill ok">Sent ${c.sent}</span> <span class="pill bad">Failed ${c.failed}</span>
      <div class="muted">${new Date(c.createdAt).toLocaleString()}</div>
    </div>
  `).join('') || '<div class="empty-state">No campaigns launched yet.</div>';
}

async function runCampaign() {
  const out = document.getElementById('campOut');
  out.classList.remove('hidden');
  out.textContent = 'Running campaign...';
  const payload = {
    name: document.getElementById('campName').value.trim(),
    templateId: document.getElementById('campTpl').value,
    message: document.getElementById('campMsg').value.trim(),
    delayMs: Number(document.getElementById('campDelay').value || 2500)
  };
  const f = document.getElementById('campFilter').value;
  if (f) payload[f] = document.getElementById('campFilterVal').value.trim();
  const r = await api('/api/campaigns', { method: 'POST', body: JSON.stringify(payload) });
  out.textContent = JSON.stringify(r.campaign, null, 2);
  toast('Campaign completed');
  await loadCampaignsSection();
}

async function loadTemplates() {
  const r = await api('/api/templates');
  state.templates = r.templates || [];
  document.getElementById('templatesList').innerHTML = state.templates.map(t => `
    <div class="item">
      <div class="item-head"><strong>${esc(t.name)}</strong><button class="small danger" onclick="deleteTemplate('${esc(t.id)}')">Delete</button></div>
      <div style="margin-top:4px">${esc(t.text)}</div>
    </div>
  `).join('') || '<div class="empty-state">No templates saved.</div>';
}

async function saveTemplate() {
  await api('/api/templates', {
    method: 'POST',
    body: JSON.stringify({ name: document.getElementById('tplName').value.trim(), text: document.getElementById('tplText').value.trim() })
  });
  document.getElementById('tplName').value = '';
  document.getElementById('tplText').value = '';
  toast('Template saved');
  await loadTemplates();
}

async function deleteTemplate(id) {
  await api('/api/templates/' + id, { method: 'DELETE' });
  await loadTemplates();
}

async function loadAutomations() {
  const [pRes, aRes] = await Promise.all([api('/api/presets'), api('/api/automations')]);
  document.getElementById('presetSelect').innerHTML = (pRes.presets || []).map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
  document.getElementById('automationsList').innerHTML = (aRes.automations || []).map(a => `
    <div class="item">
      <div class="item-head">
        <div><strong>${esc(a.type.toUpperCase())}</strong> ${a.keyword ? `<span class="pill">${esc(a.keyword)}</span>` : ''}</div>
        <span class="pill ${a.enabled ? 'ok' : 'bad'}">${a.enabled ? 'Enabled' : 'Disabled'}</span>
      </div>
      <div style="margin-top:4px">${esc(a.message)}</div>
    </div>
  `).join('') || '<div class="empty-state">No automation rules found.</div>';
}

async function applyPreset() {
  await api('/api/presets/apply', {
    method: 'POST',
    body: JSON.stringify({
      preset: document.getElementById('presetSelect').value,
      keepExisting: document.getElementById('keepExistingPreset').checked
    })
  });
  toast('Business preset applied');
  await loadAutomations();
}

async function addKeywordRule() {
  const kw = document.getElementById('autoKw').value.trim();
  const msg = document.getElementById('autoMsg').value.trim();
  if (!kw || !msg) return toast('Keyword and message are required', true);
  const current = (await api('/api/automations')).automations || [];
  current.push({ id: 'kw_' + Date.now(), type: 'keyword', keyword: kw, message: msg, enabled: true });
  await api('/api/automations', { method: 'PUT', body: JSON.stringify({ automations: current }) });
  document.getElementById('autoKw').value = '';
  document.getElementById('autoMsg').value = '';
  toast('Keyword rule added');
  await loadAutomations();
}

// === STAFF & ANALYTICS ===
async function loadStaff() {
  const r = await api('/api/staff');
  document.getElementById('staffList').innerHTML = (r.staff || []).map(u => `
    <div class="item">
      <div class="item-head">
        <div><strong>${esc(u.name)}</strong> <span class="pill">${esc(u.role_key)}</span> <span class="pill ${u.active ? 'active' : 'inactive'}">${u.active ? 'Active' : 'Disabled'}</span></div>
        <button class="small ${u.active ? 'danger' : 'success'}" onclick="toggleStaffActive('${esc(u.id)}', ${!u.active})">${u.active ? 'Disable' : 'Enable'}</button>
      </div>
      <div class="muted">${esc(u.email)}</div>
    </div>
  `).join('') || '<div class="empty-state">No staff accounts created yet.</div>';
}

async function createStaff() {
  try {
    await api('/api/staff', {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('stfName').value.trim(),
        email: document.getElementById('stfEmail').value.trim(),
        password: document.getElementById('stfPass').value,
        role: document.getElementById('stfRole').value
      })
    });
    document.getElementById('stfName').value = '';
    document.getElementById('stfEmail').value = '';
    document.getElementById('stfPass').value = '';
    toast('Staff member added');
    await loadStaff();
  } catch (err) { toast(err.message, true); }
}

async function toggleStaffActive(id, active) {
  await api('/api/staff/' + id, { method: 'PUT', body: JSON.stringify({ active }) });
  await loadStaff();
}

async function loadAnalyticsSection() {
  const [aRes, lRes] = await Promise.all([api('/api/analytics'), api('/api/audit-logs')]);
  const a = aRes.analytics;
  const statuses = Object.entries(a.byStatus || {});
  const maxSt = Math.max(1, ...statuses.map(x => x[1]));
  document.getElementById('funnelChart').innerHTML = statuses.length ? statuses.map(([k, v]) => `
    <div style="margin-bottom:8px">
      <div style="display:flex;justify-content:space-between;font-size:12px"><span>${esc(k.toUpperCase())}</span><strong>${v}</strong></div>
      <div style="background:#1c1c26;border-radius:999px;height:10px;overflow:hidden;margin-top:4px">
        <div style="width:${Math.round((v / maxSt) * 100)}%;height:100%;background:linear-gradient(90deg,#d4af37,#f5d77a)"></div>
      </div>
    </div>
  `).join('') : '<div class="empty-state">No funnel data yet.</div>';

  document.getElementById('analyticsSummary').innerHTML = `
    <div class="item">Appointments: <strong>${a.appointments}</strong> (${a.confirmedAppointments} confirmed, ${a.pendingAppointments} pending)</div>
    <div class="item">Orders: <strong>${a.orders}</strong> (${a.pendingOrders} pending)</div>
    <div class="item">Bookings: <strong>${a.bookings}</strong> (${a.pendingBookings} pending)</div>
    <div class="item">Active FAQs: <strong>${a.faqs}</strong> · Menu/Products: <strong>${a.products}</strong></div>
  `;

  const logs = lRes.logs || [];
  document.getElementById('auditLogsList').innerHTML = logs.length ? `
    <table><thead><tr><th>Time</th><th>Actor</th><th>Role</th><th>Action</th><th>Resource</th></tr></thead>
    <tbody>${logs.slice(0, 40).map(l => `<tr><td>${new Date(l.created_at).toLocaleString()}</td><td>${esc(l.user_email || '-')}</td><td>${esc(l.user_role || '-')}</td><td>${esc(l.action)}</td><td>${esc(l.resource_type)} ${esc(l.resource_id)}</td></tr>`).join('')}</tbody></table>
  ` : '<div class="empty-state">No audit logs recorded yet.</div>';
}

// === SETTINGS ===
async function loadSettingsSection() {
  const [sRes, iRes] = await Promise.all([api('/api/settings'), api('/api/integrations')]);
  const s = sRes.settings || {};
  document.getElementById('setBizName').value = s.businessName || '';
  document.getElementById('setBotName').value = s.botName || '';
  document.getElementById('setAddress').value = s.businessAddress || '';
  document.getElementById('setMaps').value = s.googleMapsLink || '';
  document.getElementById('setIntro').value = s.introText || '';
  document.getElementById('setIntroEnabled').checked = s.botIntroEnabled !== false;
  document.getElementById('setSlotsEnabled').checked = s.slotsEnabled !== false;
  document.getElementById('setTimezone').value = s.timezone || 'Asia/Kolkata';
  document.getElementById('setSlotsWd').value = (s.availableSlotsWeekday || []).join('\n');
  document.getElementById('setSlotsWe').value = (s.availableSlotsWeekend || []).join('\n');
  document.getElementById('setAiEnabled').checked = !!s.aiEnabled;
  document.getElementById('setAiProvider').value = s.aiProvider || '';
  document.getElementById('setAiModel').value = s.aiModel || '';

  const i = iRes.integrations || {};
  document.getElementById('intSheets').value = i.googleSheetsWebhook || '';
  document.getElementById('intZapier').value = i.zapierWebhook || '';
  document.getElementById('intMake').value = i.makeWebhook || '';
}

async function saveGeneralSettings() {
  await api('/api/settings', {
    method: 'PUT',
    body: JSON.stringify({
      businessName: document.getElementById('setBizName').value.trim(),
      botName: document.getElementById('setBotName').value.trim(),
      businessAddress: document.getElementById('setAddress').value.trim(),
      googleMapsLink: document.getElementById('setMaps').value.trim(),
      introText: document.getElementById('setIntro').value.trim(),
      botIntroEnabled: document.getElementById('setIntroEnabled').checked
    })
  });
  toast('Business settings saved');
  await bootAuthenticatedApp();
}

function applySlotPresetUI() {
  const map = {
    clinic: { wd: ['10:00 AM','11:00 AM','12:00 PM','2:00 PM','4:00 PM','6:00 PM'], we: ['10:00 AM','11:00 AM','12:00 PM','2:00 PM'] },
    restaurant: { wd: ['12:00 PM','1:00 PM','2:00 PM','7:00 PM','8:00 PM','9:00 PM'], we: ['12:00 PM','1:00 PM','2:00 PM','7:00 PM','8:00 PM','9:00 PM','10:00 PM'] },
    salon: { wd: ['10:00 AM','11:30 AM','1:00 PM','3:00 PM','5:00 PM','7:00 PM'], we: ['10:00 AM','12:00 PM','2:00 PM','4:00 PM','6:00 PM'] },
    tutor: { wd: ['4:00 PM','5:00 PM','6:00 PM','7:00 PM','8:00 PM'], we: ['10:00 AM','11:00 AM','12:00 PM','5:00 PM','6:00 PM'] }
  };
  const p = map[document.getElementById('slotPresetSelect').value];
  if (!p) return;
  document.getElementById('setSlotsWd').value = p.wd.join('\n');
  document.getElementById('setSlotsWe').value = p.we.join('\n');
}

async function saveSlotSettings() {
  const wd = document.getElementById('setSlotsWd').value.split(/\n|,/).map(x => x.trim()).filter(Boolean);
  const we = document.getElementById('setSlotsWe').value.split(/\n|,/).map(x => x.trim()).filter(Boolean);
  await api('/api/settings', {
    method: 'PUT',
    body: JSON.stringify({
      slotsEnabled: document.getElementById('setSlotsEnabled').checked,
      timezone: document.getElementById('setTimezone').value.trim() || 'Asia/Kolkata',
      availableSlotsWeekday: wd,
      availableSlotsWeekend: we,
      availableSlots: wd
    })
  });
  toast('Appointment slots saved');
}

async function saveAiSettings() {
  const payload = {
    aiEnabled: document.getElementById('setAiEnabled').checked,
    aiProvider: document.getElementById('setAiProvider').value,
    aiModel: document.getElementById('setAiModel').value.trim()
  };
  const key = document.getElementById('setAiKey').value.trim();
  if (key) payload.aiApiKey = key;
  await api('/api/settings', { method: 'PUT', body: JSON.stringify(payload) });
  document.getElementById('setAiKey').value = '';
  toast('AI escalation settings saved');
}

async function saveIntegrations() {
  await api('/api/integrations', {
    method: 'PUT',
    body: JSON.stringify({
      googleSheetsWebhook: document.getElementById('intSheets').value.trim(),
      zapierWebhook: document.getElementById('intZapier').value.trim(),
      makeWebhook: document.getElementById('intMake').value.trim()
    })
  });
  toast('Webhooks saved');
}

async function loadSheetLinks() {
  const r = await api('/api/sheets-links');
  const out = document.getElementById('sheetLinksOut');
  out.classList.remove('hidden');
  out.textContent = `Contacts Formula:\n${r.contactsFormula}\n\nBookings Formula:\n${r.bookingsFormula}\n\nMessages Formula:\n${r.messagesFormula}`;
}

async function downloadCsv(path, filename) {
  const res = await fetch(path, { headers: authHeaders() });
  const text = await res.text();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  a.download = filename;
  a.click();
}

// Boot
(async () => {
  if (state.token || state.apiKey) {
    try { await bootAuthenticatedApp(); } catch (_) { logoutAuth(); }
  }
})();
