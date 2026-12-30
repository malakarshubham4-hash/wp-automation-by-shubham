let state = {
  token: localStorage.getItem('bm_token') || sessionStorage.getItem('bm_token') || '',
  apiKey: localStorage.getItem('bm_api_key') || '',
  tenantId: localStorage.getItem('bm_tenant_id') || '',
  adminAccessSessionId: localStorage.getItem('bm_admin_access_id') || '',
  adminAccessSession: null,
  user: null,
  business: null,
  modules: {},
  theme: null,
  availableThemes: [],
  categories: [],
  saThemes: [],
  saEnabledThemes: {},
  saCategoryMap: {},
  saBusinessesCache: [],
  saBizPage: 1,
  saPlatformConfig: {},
  currentSection: localStorage.getItem('bm_section') || 'overview',
  activeInboxJid: '',
  currentExtractionId: '',
  currentExtractionItems: [],
  contacts: [],
  templates: []
};

const INDUSTRY_ICONS = {
  utensils: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2v0a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/></svg>',
  medical: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 6v12"/><path d="M6 12h12"/><rect x="3" y="3" width="18" height="18" rx="4"/></svg>',
  sparkles: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z"/></svg>',
  building: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 21v-4h6v4"/><path d="M8 7h2M14 7h2M8 11h2M14 11h2"/></svg>',
  academic: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 10l-10-5L2 10l10 5 10-5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/></svg>',
  bag: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>',
  briefcase: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/></svg>',
  crown: '<svg width="20" height="20" viewBox="0 0 64 64" fill="none"><path d="M14 22L20 10L32 18L44 10L50 22H14Z" fill="currentColor"/><rect x="14" y="24" width="36" height="28" rx="9" stroke="currentColor" stroke-width="3"/><circle cx="25" cy="36" r="3.5" fill="currentColor"/><circle cx="39" cy="36" r="3.5" fill="currentColor"/><path d="M24 44H40" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>'
};

function resolveEffectiveColorMode(prefMode = 'light') {
  if (prefMode === 'dark') return 'dark';
  if (prefMode === 'system') {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

function getStoredModeOverride(businessId) {
  if (!businessId) return null;
  const v = localStorage.getItem('bm_theme_mode_' + businessId);
  return ['light', 'dark', 'system'].includes(v) ? v : null;
}

function applyThemeTokens(resolvedTheme, overrideMode = null, isPlatformSection = false) {
  const root = document.documentElement.style;
  const active = isPlatformSection
    ? {
        themeId: 'platform',
        mode: overrideMode || 'dark',
        displayName: 'ReplySetu',
        logoUrl: '',
        customColors: {},
        theme: (state.availableThemes || []).find(t => t.id === 'platform') || resolvedTheme?.theme
      }
    : resolvedTheme;

  if (!active || !active.theme) return;

  const bizId = state.business?.id || 'platform';
  const prefMode = overrideMode || getStoredModeOverride(bizId) || active.mode || 'light';
  const effectiveMode = resolveEffectiveColorMode(prefMode);
  const palette = { ...(active.theme[effectiveMode] || active.theme.light || {}) };

  if (active.customColors?.primary) palette.primary = active.customColors.primary;
  if (active.customColors?.secondary) palette.secondary = active.customColors.secondary;
  if (active.customColors?.accent) palette.accent = active.customColors.accent;

  root.setProperty('--bm-primary', palette.primary || '#1d4ed8');
  root.setProperty('--bm-secondary', palette.secondary || '#334155');
  root.setProperty('--bm-accent', palette.accent || palette.primary || '#d97706');
  root.setProperty('--bm-bg', palette.bg || '#f5f7fa');
  root.setProperty('--bm-bg-elev', palette.bgElev || '#eaeef4');
  root.setProperty('--bm-surface', palette.surface || '#ffffff');
  root.setProperty('--bm-surface-hover', palette.surfaceHover || '#f9fafc');
  root.setProperty('--bm-text', palette.text || '#0f172a');
  root.setProperty('--bm-text-muted', palette.textMuted || '#475569');
  root.setProperty('--bm-border', palette.border || '#dbe1ea');
  root.setProperty('--bm-border-accent', palette.borderAccent || 'rgba(0,0,0,0.2)');
  root.setProperty('--bm-success', palette.success || '#16a34a');
  root.setProperty('--bm-warning', palette.warning || '#d97706');
  root.setProperty('--bm-danger', palette.danger || '#dc2626');
  root.setProperty('--bm-sidebar-bg', palette.sidebarBg || '#111827');
  root.setProperty('--bm-sidebar-text', palette.sidebarText || '#f8fafc');
  root.setProperty('--bm-sidebar-muted', palette.sidebarMuted || '#9ca3af');
  root.setProperty('--bm-sidebar-active-bg', palette.sidebarActiveBg || 'rgba(59,130,246,0.25)');
  root.setProperty('--bm-sidebar-active-text', palette.sidebarActiveText || '#93c5fd');
  root.setProperty('--bm-header-bg', palette.headerBg || 'rgba(255,255,255,0.92)');
  root.setProperty('--bm-btn-text', palette.btnText || '#ffffff');
  root.setProperty('--bm-font', active.theme.fontFamily || "'Inter', system-ui, sans-serif");
  root.setProperty('--bm-shadow', effectiveMode === 'dark' ? '0 14px 34px rgba(0,0,0,0.45)' : '0 8px 24px rgba(15,23,42,0.06)');

  // Brand Separation: Super Admin platform sections use the official ReplySetu emblem;
  // Business workspaces display the Business Name + Business Logo/Industry Icon!
  const emblemEl = document.getElementById('sidebarBrandEmblem');
  const titleEl = document.getElementById('sidebarBrandTitle');
  const tagEl = document.getElementById('sidebarBrandTagline');
  const topBadge = document.getElementById('topbarBrandBadge');
  if (titleEl) titleEl.textContent = isPlatformSection ? 'ReplySetu' : (active.displayName || state.business?.name || 'Workspace');
  if (tagEl) tagEl.textContent = isPlatformSection ? 'Aapka Business, Ab Smart!' : (active.theme?.name || state.business?.businessType || 'Business Suite');
  if (emblemEl) {
    if (isPlatformSection) {
      emblemEl.className = 'brand-emblem brand-logo-box';
      emblemEl.innerHTML = `<img src="/assets/replysetu-logo-sm.png" alt="ReplySetu" />`;
    } else if (active.logoUrl) {
      emblemEl.className = 'brand-emblem brand-logo-box';
      emblemEl.innerHTML = `<img src="${esc(active.logoUrl)}" alt="${esc(active.displayName || 'Business Logo')}" />`;
    } else {
      emblemEl.className = 'brand-emblem';
      const iconKey = active.theme?.iconType || 'briefcase';
      emblemEl.innerHTML = INDUSTRY_ICONS[iconKey] || INDUSTRY_ICONS.briefcase;
    }
  }
  if (topBadge) {
    if (isPlatformSection) {
      topBadge.className = 'topbar-brand-badge';
      topBadge.innerHTML = `<img src="/assets/replysetu-logo-sm.png" alt="ReplySetu" />`;
    } else if (active.logoUrl) {
      topBadge.className = 'topbar-brand-badge';
      topBadge.innerHTML = `<img src="${esc(active.logoUrl)}" alt="Logo" />`;
    } else {
      topBadge.className = 'brand-emblem';
      topBadge.style.width = '32px';
      topBadge.style.height = '32px';
      topBadge.innerHTML = INDUSTRY_ICONS[active.theme?.iconType || 'briefcase'] || INDUSTRY_ICONS.briefcase;
    }
  }

  // Update Mode Switch buttons
  ['light', 'dark', 'system'].forEach(m => {
    const b = document.getElementById('mode' + m[0].toUpperCase() + m.slice(1) + 'Btn');
    if (b) b.classList.toggle('active', prefMode === m);
  });
}

function isPlatformSec(section = state.currentSection) {
  return section === 'superadmin' || String(section || '').startsWith('sa-');
}

function setThemeModeQuick(mode) {
  const inPlatform = isPlatformSec(state.currentSection);
  const bizId = inPlatform ? 'platform' : (state.business?.id || 'default');
  localStorage.setItem('bm_theme_mode_' + bizId, mode);
  if (state.theme) {
    state.theme.mode = mode;
  }
  applyThemeTokens(state.theme, mode, inPlatform);
  if (!inPlatform && state.user?.role && ['business_admin', 'super_admin'].includes(state.user.role)) {
    api('/api/settings/theme', { method: 'PUT', body: JSON.stringify({ mode }) }).catch(() => {});
  }
  toast('Switched to ' + mode + ' mode');
}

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
  if ((!state.user || state.user.role === 'super_admin') && state.adminAccessSessionId) {
    h['x-admin-access-id'] = state.adminAccessSessionId;
  }
  if ((!state.user || state.user.role === 'super_admin') && state.tenantId) {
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
  state.activeProfile = null;
  document.getElementById('modalBackdrop').classList.add('hidden');
}

// === AUTH ===
state.authProviders = { googleEnabled: false, googleClientId: '', googleOAuthRedirectEnabled: false };
state.googleSignupTicket = '';

function togglePasswordVis(inputId, btn) {
  const inp = document.getElementById(inputId);
  if (!inp) return;
  const show = inp.type === 'password';
  inp.type = show ? 'text' : 'password';
  if (btn) btn.style.color = show ? '#38bdf8' : '#94a3b8';
}

// Auto-open register tab if linked from /landing ("/?mode=register")
try {
  const params = new URLSearchParams(window.location.search);
  if (params.get('mode') === 'register') {
    window.addEventListener('DOMContentLoaded', () => {
      if (typeof toggleAuthMode === 'function') toggleAuthMode('register');
    });
  }
} catch (_) {}

const AUTH_MODE_COPY = {
  login: {
    html: 'Welcome Back',
    sub: 'Login to your ReplySetu account'
  },
  register: {
    html: 'Create Your Account',
    sub: 'Start your 7-day free trial — no card required'
  },
  otp: {
    html: 'Quick OTP Sign In <span class="wave-hand" aria-hidden="true">🔐</span>',
    sub: 'Sign in using a 6-digit WhatsApp or Email OTP'
  },
  'otp-signup': {
    html: 'Set Up Your Business <span class="wave-hand" aria-hidden="true">🎉</span>',
    sub: 'Email verified — complete your workspace setup'
  },
  'google-signup': {
    html: 'Complete Google Setup <span class="wave-hand" aria-hidden="true">✨</span>',
    sub: 'One last step to launch your ReplySetu dashboard'
  },
  apikey: {
    html: 'API Key Access <span class="wave-hand" aria-hidden="true">🔑</span>',
    sub: 'Connect securely with your scoped business API key'
  },
  forgot: {
    html: 'Forgot Password? <span class="wave-hand" aria-hidden="true">🔄</span>',
    sub: 'Enter your registered email to receive a reset code'
  },
  reset: {
    html: 'Reset Password <span class="wave-hand" aria-hidden="true">🛡️</span>',
    sub: 'Set a new strong password with your reset token'
  }
};

function toggleAuthMode(mode) {
  const map = {
    login: 'loginForm',
    otp: 'otpForm',
    'otp-signup': 'otpSignupForm',
    'google-signup': 'googleSignupForm',
    register: 'registerForm',
    apikey: 'apiKeyForm',
    forgot: 'forgotPasswordForm',
    reset: 'resetTokenForm'
  };
  Object.entries(map).forEach(([k, id]) => {
    const el = document.getElementById(id);
    if (!el) return;
    const isActive = k === mode;
    el.classList.toggle('hidden', !isActive);
    if (isActive) {
      el.classList.remove('auth-form-enter');
      void el.offsetWidth;
      el.classList.add('auth-form-enter');
    }
  });
  const copy = AUTH_MODE_COPY[mode] || AUTH_MODE_COPY.login;
  const titleEl = document.getElementById('authWelcomeTitle');
  const subEl = document.getElementById('authWelcomeSub');
  if (titleEl) titleEl.innerHTML = copy.html;
  if (subEl) subEl.textContent = copy.sub;

  document.getElementById('tabLoginBtn').className = 'small ' + (mode === 'login' ? '' : 'secondary');
  if (document.getElementById('tabOtpBtn')) document.getElementById('tabOtpBtn').className = 'small ' + (mode === 'otp' ? '' : 'secondary');
  document.getElementById('tabRegisterBtn').className = 'small ' + (mode === 'register' ? '' : 'secondary');
  document.getElementById('tabKeyBtn').className = 'small ' + (mode === 'apikey' ? '' : 'secondary');
  document.getElementById('tabResetBtn').className = 'small ' + (mode === 'reset' ? '' : 'secondary');
  document.getElementById('authError').textContent = '';
}

async function initAuthProviders() {
  try {
    const p = await fetch('/api/auth/providers').then(r => r.json());
    if (!p?.ok) return;
    state.authProviders = p;
    const label = document.getElementById('googleBtnLabel');
    const hint = document.getElementById('googleSetupHint');
    if (p.googleEnabled && p.googleClientId) {
      if (label) label.textContent = 'Continue with Google';
      if (hint) hint.classList.add('hidden');
      loadGoogleIdentityScript(p.googleClientId);
    } else {
      if (label) label.textContent = 'Connect Google Account (Configure Client ID)';
    }
  } catch (_) {}
}

function loadGoogleIdentityScript(clientId) {
  if (!clientId || window.google?.accounts?.id) {
    if (window.google?.accounts?.id && clientId) renderGoogleGisButton(clientId);
    return;
  }
  const s = document.createElement('script');
  s.src = 'https://accounts.google.com/gsi/client';
  s.async = true;
  s.defer = true;
  s.onload = () => renderGoogleGisButton(clientId);
  document.head.appendChild(s);
}

function renderGoogleGisButton(clientId) {
  const container = document.getElementById('googleGisBtnContainer');
  if (!container || !window.google?.accounts?.id) return;
  try {
    window.google.accounts.id.initialize({
      client_id: clientId,
      callback: handleGoogleCredentialCallback
    });
    container.innerHTML = '';
    window.google.accounts.id.renderButton(container, { theme: 'outline', size: 'large', width: 320, text: 'continue_with' });
    document.getElementById('googleConnectBtn')?.classList.add('hidden');
  } catch (_) {}
}

async function handleGoogleCredentialCallback(response) {
  try {
    if (!response?.credential) throw new Error('No credential received from Google');
    const r = await fetch('/api/auth/google', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ credential: response.credential })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Google Sign-In failed');
    if (d.needsBusinessSetup && d.signupTicket) {
      state.googleSignupTicket = d.signupTicket;
      document.getElementById('gSignupEmail').textContent = d.profile?.email || '';
      toggleAuthMode('google-signup');
      return;
    }
    state.token = d.token;
    state.apiKey = '';
    state.tenantId = '';
    state.adminAccessSessionId = '';
    state.adminAccessSession = null;
    localStorage.setItem('bm_token', d.token);
    localStorage.removeItem('bm_api_key');
    localStorage.removeItem('bm_tenant_id');
    localStorage.removeItem('bm_admin_access_id');
    localStorage.removeItem('bm_section');
    await bootAuthenticatedApp();
  } catch (err) {
    document.getElementById('authError').textContent = err.message;
  }
}

function startGoogleLogin() {
  const p = state.authProviders || {};
  const hint = document.getElementById('googleSetupHint');
  if (p.googleOAuthRedirectEnabled) {
    window.location.href = '/api/auth/google/start';
    return;
  }
  if (p.googleEnabled && p.googleClientId && window.google?.accounts?.id) {
    window.google.accounts.id.prompt();
    return;
  }
  if (hint) {
    hint.textContent = p.googleEnabled
      ? 'Google popup blocked or Client Secret needed for redirect — check browser popup permissions or configure GOOGLE_CLIENT_SECRET.'
      : 'Google Sign-In setup pending: Super Admin System Settings ya .env mein GOOGLE_CLIENT_ID add karein (Redirect URI: ' + window.location.origin + '/api/auth/google/callback).';
    hint.classList.remove('hidden');
  }
}

async function handleGoogleSignupComplete(e) {
  e.preventDefault();
  try {
    const r = await fetch('/api/auth/google/complete-signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        signupTicket: state.googleSignupTicket,
        businessName: document.getElementById('gBizName').value.trim(),
        businessType: document.getElementById('gBizType').value,
        phone: document.getElementById('gPhone').value.trim()
      })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Google registration failed');
    state.token = d.token;
    state.googleSignupTicket = '';
    localStorage.setItem('bm_token', d.token);
    await bootAuthenticatedApp();
  } catch (err) {
    document.getElementById('authError').textContent = err.message;
  }
}

async function handleOtpRequest() {
  const errEl = document.getElementById('authError');
  const banner = document.getElementById('otpStatusBanner');
  errEl.textContent = '';
  try {
    const identifier = document.getElementById('otpIdentifier').value.trim();
    const channel = document.getElementById('otpChannel').value;
    if (!identifier) throw new Error('Mobile number, Email, or Login ID enter karein');

    const r = await fetch('/api/auth/otp/request', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier, channel })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Could not send OTP');

    state.otpSignupChallenge = d.mode === 'signup' ? (d.signupChallenge || '') : '';
    document.getElementById('otpCodeGroup').classList.remove('hidden');
    if (banner) {
      banner.classList.remove('hidden');
      let channelLabel = '';
      if (d.mode === 'signup') {
        channelLabel = `Naya email hai! Verification OTP bhej diya gaya hai (${d.maskedTarget}) — OTP daal kar apna business register karein`;
      } else {
        channelLabel = d.deliveryMethod === 'whatsapp'
          ? `WhatsApp par OTP bhej diya gaya hai (${d.maskedTarget})`
          : `OTP bhej diya gaya hai (${d.maskedTarget})`;
      }
      banner.innerHTML = `${esc(channelLabel)} · Valid ${d.expiresInMinutes || 10} mins` +
        (d.devOtp ? `<div class="otp-dev-badge">Local Dev Preview OTP: ${esc(d.devOtp)}</div>` : '');
    }
    document.getElementById('otpCodeInput')?.focus();
  } catch (err) {
    errEl.textContent = err.message;
  }
}

async function handleOtpVerify(e) {
  e.preventDefault();
  try {
    const identifier = document.getElementById('otpIdentifier').value.trim();
    const otp = document.getElementById('otpCodeInput').value.trim();
    const mfaCode = document.getElementById('otpMfaCode')?.value?.trim() || '';
    const r = await fetch('/api/auth/otp/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        identifier,
        otp,
        ...(mfaCode ? { mfaCode } : {}),
        ...(state.otpSignupChallenge ? { signupChallenge: state.otpSignupChallenge } : {})
      })
    });
    const d = await r.json();
    if (!r.ok) {
      if (d.mfaRequired) {
        document.getElementById('otpMfaGroup')?.classList.remove('hidden');
        document.getElementById('otpMfaCode')?.focus();
      }
      throw new Error(d.error || 'OTP verification failed');
    }
    if (d.needsBusinessSetup && d.signupTicket) {
      state.otpSignupTicket = d.signupTicket;
      state.otpSignupChallenge = '';
      document.getElementById('otpSignupEmail').textContent = d.profile?.email || identifier;
      toggleAuthMode('otp-signup');
      return;
    }
    state.otpSignupChallenge = '';
    state.token = d.token;
    state.apiKey = '';
    state.tenantId = '';
    state.adminAccessSessionId = '';
    state.adminAccessSession = null;
    localStorage.setItem('bm_token', d.token);
    localStorage.removeItem('bm_api_key');
    localStorage.removeItem('bm_tenant_id');
    localStorage.removeItem('bm_admin_access_id');
    localStorage.removeItem('bm_section');
    document.getElementById('otpMfaGroup')?.classList.add('hidden');
    await bootAuthenticatedApp();
  } catch (err) {
    document.getElementById('authError').textContent = err.message;
  }
}

async function handleOtpSignupComplete(e) {
  e.preventDefault();
  try {
    const r = await fetch('/api/auth/otp/complete-signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        signupTicket: state.otpSignupTicket,
        businessName: document.getElementById('otpBizName').value.trim(),
        businessType: document.getElementById('otpBizType').value,
        name: document.getElementById('otpOwnerName').value.trim(),
        phone: document.getElementById('otpBizPhone').value.trim(),
        password: document.getElementById('otpBizPassword').value
      })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Registration failed');
    state.token = d.token;
    state.apiKey = '';
    state.otpSignupTicket = '';
    localStorage.setItem('bm_token', d.token);
    localStorage.removeItem('bm_api_key');
    localStorage.removeItem('bm_tenant_id');
    localStorage.removeItem('bm_admin_access_id');
    localStorage.removeItem('bm_section');
    await bootAuthenticatedApp();
  } catch (err) {
    document.getElementById('authError').textContent = err.message;
  }
}

function restoreRememberedEmail() {
  try {
    const saved = localStorage.getItem('bm_remember_email') || '';
    const emailEl = document.getElementById('loginEmail');
    const remEl = document.getElementById('loginRememberMe');
    if (saved) {
      if (emailEl && !emailEl.value) emailEl.value = saved;
      if (remEl) remEl.checked = true;
    } else if (remEl) {
      remEl.checked = localStorage.getItem('bm_remember_pref') !== '0';
    }
  } catch (_) {}
}

window.addEventListener('DOMContentLoaded', restoreRememberedEmail);

async function handleLogin(e) {
  e.preventDefault();
  try {
    const email = document.getElementById('loginEmail').value.trim();
    const password = document.getElementById('loginPassword').value;
    const mfaCode = document.getElementById('loginMfaCode')?.value?.trim() || '';
    const rememberMe = document.getElementById('loginRememberMe')
      ? !!document.getElementById('loginRememberMe').checked
      : true;
    const r = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, rememberMe, ...(mfaCode ? { mfaCode } : {}) })
    });
    const d = await r.json();
    if (!r.ok) {
      if (d.mfaRequired) {
        document.getElementById('loginMfaGroup').classList.remove('hidden');
        document.getElementById('loginMfaCode').focus();
      }
      throw new Error(d.error || 'Login failed');
    }
    state.token = d.token;
    state.apiKey = '';
    state.tenantId = '';
    state.adminAccessSessionId = '';
    state.adminAccessSession = null;
    if (rememberMe) {
      localStorage.setItem('bm_token', d.token);
      sessionStorage.removeItem('bm_token');
      localStorage.setItem('bm_remember_email', email);
      localStorage.setItem('bm_remember_pref', '1');
    } else {
      sessionStorage.setItem('bm_token', d.token);
      localStorage.removeItem('bm_token');
      localStorage.removeItem('bm_remember_email');
      localStorage.setItem('bm_remember_pref', '0');
    }
    localStorage.removeItem('bm_api_key');
    localStorage.removeItem('bm_tenant_id');
    localStorage.removeItem('bm_admin_access_id');
    localStorage.removeItem('bm_section');
    document.getElementById('loginMfaGroup').classList.add('hidden');
    if (document.getElementById('loginMfaCode')) document.getElementById('loginMfaCode').value = '';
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
      phone: document.getElementById('regPhone')?.value?.trim() || '',
      loginId: document.getElementById('regLoginId')?.value?.trim() || '',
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

async function handleForgotPasswordRequest() {
  const errEl = document.getElementById('authError');
  const banner = document.getElementById('fpStatusBanner');
  errEl.textContent = '';
  try {
    const identifier = document.getElementById('fpIdentifier').value.trim();
    if (!identifier) throw new Error('Registered email ya Login ID enter karein');
    const r = await fetch('/api/auth/forgot-password/request', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Could not send reset code');
    document.getElementById('fpConfirmGroup')?.classList.remove('hidden');
    if (banner) {
      banner.classList.remove('hidden');
      banner.innerHTML = esc(d.message || 'If an active account exists, a 6-digit reset code has been sent.') +
        (d.devOtp ? `<div class="otp-dev-badge">Local Dev Preview Code: ${esc(d.devOtp)}</div>` : '');
    }
    document.getElementById('fpCodeInput')?.focus();
  } catch (err) {
    errEl.textContent = err.message;
  }
}

async function handleForgotPasswordConfirm(e) {
  e.preventDefault();
  const errEl = document.getElementById('authError');
  errEl.textContent = '';
  try {
    const identifier = document.getElementById('fpIdentifier').value.trim();
    const otp = document.getElementById('fpCodeInput').value.trim();
    const newPassword = document.getElementById('fpNewPassword').value;
    const r = await fetch('/api/auth/forgot-password/confirm', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier, otp, newPassword })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Password reset failed');
    toast(d.message || 'Password updated! Please sign in.');
    document.getElementById('loginEmail').value = identifier;
    document.getElementById('loginPassword').value = '';
    document.getElementById('fpCodeInput').value = '';
    document.getElementById('fpNewPassword').value = '';
    document.getElementById('fpConfirmGroup')?.classList.add('hidden');
    document.getElementById('fpStatusBanner')?.classList.add('hidden');
    toggleAuthMode('login');
  } catch (err) {
    errEl.textContent = err.message;
  }
}

async function handleResetTokenSubmit(e) {
  e.preventDefault();
  try {
    const resetToken = document.getElementById('rstTokenInput').value.trim();
    const newPassword = document.getElementById('rstNewPassInput').value;
    const r = await fetch('/api/auth/password-reset/confirm', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ resetToken, newPassword })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Reset failed');
    toast(d.message || 'Password updated. Please sign in.');
    toggleAuthMode('login');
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
  try { await fetch('/api/auth/logout', { method: 'POST', headers: authHeaders() }); } catch (_) {}
  const splash = document.getElementById('appLoadingScreen');
  if (splash) splash.classList.add('hidden');
  localStorage.removeItem('bm_token');
  sessionStorage.removeItem('bm_token');
  localStorage.removeItem('bm_api_key');
  localStorage.removeItem('bm_tenant_id');
  localStorage.removeItem('bm_section');
  localStorage.removeItem('bm_admin_access_id');
  state.token = '';
  state.apiKey = '';
  state.tenantId = '';
  state.adminAccessSessionId = '';
  state.adminAccessSession = null;
  state.user = null;
  state.business = null;
  state.theme = null;
  document.body.classList.remove('role-viewer');
  document.getElementById('adminAccessBanner').classList.add('hidden');
  document.getElementById('appShell').classList.add('hidden');
  document.getElementById('authShell').classList.remove('hidden');
  const pwdEl = document.getElementById('loginPassword');
  if (pwdEl) pwdEl.value = '';
  restoreRememberedEmail();
}

function updateAdminAccessBanner() {
  const banner = document.getElementById('adminAccessBanner');
  if (!banner) return;
  const ses = state.adminAccessSession;
  if (!ses || !state.adminAccessSessionId) {
    banner.classList.add('hidden');
    return;
  }
  banner.classList.remove('hidden');
  document.getElementById('adminAccessText').textContent = `Administrative Support Session Active — Viewing "${ses.businessName || ses.businessId}"`;
  document.getElementById('adminAccessMeta').textContent = `Reason: ${ses.reason || 'Support'} · Expires: ${new Date(ses.expiresAt).toLocaleTimeString()}`;
}

async function bootAuthenticatedApp() {
  const splash = document.getElementById('appLoadingScreen');
  if (splash) splash.classList.remove('hidden');
  let me;
  try {
    me = await api('/api/auth/me');
  } catch (err) {
    if (state.adminAccessSessionId) {
      state.adminAccessSessionId = '';
      localStorage.removeItem('bm_admin_access_id');
    }
    if (state.tenantId) {
      state.tenantId = '';
      localStorage.removeItem('bm_tenant_id');
      try {
        me = await api('/api/auth/me');
      } catch (err2) {
        if (splash) splash.classList.add('hidden');
        throw err2;
      }
    } else {
      if (splash) splash.classList.add('hidden');
      throw err;
    }
  }
  state.user = me.user;
  state.business = me.business;
  state.modules = me.modules || {};
  state.theme = me.theme || null;
  state.availableThemes = me.availableThemes || [];
  state.categories = me.categories || [];
  state.adminAccessSession = me.adminAccessSession || null;
  if (!state.adminAccessSession) {
    state.adminAccessSessionId = '';
    localStorage.removeItem('bm_admin_access_id');
  }
  updateAdminAccessBanner();

  if (splash) splash.classList.add('hidden');
  document.getElementById('authShell').classList.add('hidden');
  document.getElementById('appShell').classList.remove('hidden');

  document.body.classList.toggle('role-viewer', state.user.role === 'viewer');
  document.getElementById('userSummaryName').textContent = state.user.name || state.user.email;
  document.getElementById('userSummaryRole').textContent = state.user.role === 'viewer'
    ? 'VIEWER (READ-ONLY)'
    : String(state.user.role || '').toUpperCase();
  const isSA = state.user.role === 'super_admin';
  const isOwner = state.user.role === 'business_admin';
  const isPlatformOnly = isSA && !state.adminAccessSession;

  if (isPlatformOnly) {
    state.tenantId = '';
    localStorage.removeItem('bm_tenant_id');
    document.getElementById('activeBizName').textContent = 'ReplySetu';
    document.getElementById('activeBizType').textContent = 'Super Admin';
  } else {
    document.getElementById('activeBizName').textContent = state.theme?.displayName || state.business?.name || 'Platform';
    document.getElementById('activeBizType').textContent = state.business?.businessType || 'saas';
  }

  document.getElementById('superAdminNavGroup').classList.toggle('hidden', !isSA);
  document.getElementById('businessNavWrapper')?.classList.toggle('hidden', isPlatformOnly);
  document.getElementById('superAdminTenantPicker').classList.toggle('hidden', true);

  // Respect enabled business modules and role rules in navigation
  document.querySelectorAll('#sidebarNav .nav-btn[data-module]').forEach(btn => {
    const mod = btn.getAttribute('data-module');
    const visible = isSA || state.modules[mod] !== false;
    btn.classList.toggle('hidden', !visible);
  });

  // Hide empty nav groups if all their modules are disabled and restore saved collapse state
  document.querySelectorAll('#sidebarNav .nav-group').forEach(grp => {
    const anyVisibleBtn = Array.from(grp.querySelectorAll('.nav-btn')).some(b => !b.classList.contains('hidden'));
    grp.classList.toggle('hidden', !anyVisibleBtn);
  });
  applyNavGroupStates();

  if (isSA) {
    if (isPlatformOnly) {
      applyThemeTokens(state.theme, null, true);
      const savedSec = localStorage.getItem('bm_section');
      const safeSaSec = savedSec && isPlatformSec(savedSec) ? (savedSec === 'superadmin' ? 'sa-overview' : savedSec) : 'sa-overview';
      navigate(safeSaSec);
    } else {
      await loadSuperAdminTenantPicker();
      navigate('overview');
    }
  } else {
    state.tenantId = state.business?.id || '';
    localStorage.removeItem('bm_tenant_id');
    applyThemeTokens(state.theme, null, false);
    const savedSec = localStorage.getItem('bm_section');
    const safeSec = savedSec && !isPlatformSec(savedSec) ? savedSec : 'overview';
    navigate(safeSec);
  }
  loadWaBadge();
  if (state.user.mustResetPassword && (isSA || isOwner) && !sessionStorage.getItem('bm_pw_prompt_seen_' + state.user.id)) {
    sessionStorage.setItem('bm_pw_prompt_seen_' + state.user.id, '1');
    openForcePasswordUpdateModal();
  }
}

function openForcePasswordUpdateModal() {
  const bd = document.getElementById('modalBackdrop');
  const card = document.getElementById('modalCard');
  card.className = 'modal-card';
  card.innerHTML = `
    <h2>Update Temporary Password</h2>
    <p class="muted">Your password was recently reset by an administrator. For your account security, please set a new personal password now.</p>
    <label>Current Temporary Password</label><input id="mForceCurPw" type="password" />
    <label>New Password (min 8 chars)</label><input id="mForceNewPw" type="password" minlength="8" />
    <div class="btn-row" style="justify-content:flex-end;margin-top:12px">
      <button class="secondary" onclick="closeModal()">Later</button>
      <button onclick="submitForcePasswordUpdate()">Update Password</button>
    </div>
  `;
  bd.classList.remove('hidden');
}

async function submitForcePasswordUpdate() {
  try {
    await api('/api/auth/password', {
      method: 'PUT',
      body: JSON.stringify({
        currentPassword: document.getElementById('mForceCurPw').value,
        newPassword: document.getElementById('mForceNewPw').value
      })
    });
    if (state.user) state.user.mustResetPassword = false;
    closeModal();
    toast('Personal password updated cleanly');
  } catch (err) { toast(err.message, true); }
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
  if (state.adminAccessSessionId && state.adminAccessSession?.businessId !== id) {
    await api('/api/superadmin/access/end', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.adminAccessSessionId })
    }).catch(() => {});
    state.adminAccessSessionId = '';
    state.adminAccessSession = null;
    localStorage.removeItem('bm_admin_access_id');
    updateAdminAccessBanner();
  }
  state.tenantId = id;
  localStorage.setItem('bm_tenant_id', id);
  state.currentSection = 'overview';
  localStorage.setItem('bm_section', 'overview');
  await bootAuthenticatedApp();
}

function toggleMobileSidebar(forceOpen) {
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('mobileDrawerBackdrop');
  if (!sidebar) return;
  const open = typeof forceOpen === 'boolean' ? forceOpen : !sidebar.classList.contains('open');
  sidebar.classList.toggle('open', open);
  if (backdrop) backdrop.classList.toggle('hidden', !open);
}

function getCollapsedGroups() {
  try {
    return JSON.parse(localStorage.getItem('bm_collapsed_groups') || '{}') || {};
  } catch (_) {
    return {};
  }
}

function applyNavGroupStates() {
  const collapsed = getCollapsedGroups();
  document.querySelectorAll('#sidebarNav .nav-group[data-group]').forEach(grp => {
    const id = grp.getAttribute('data-group');
    const isCollapsed = !!collapsed[id];
    grp.classList.toggle('collapsed', isCollapsed);
    const btn = grp.querySelector('.nav-group-toggle');
    if (btn) btn.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
  });
}

function toggleNavGroup(groupId, btnEl) {
  const collapsed = getCollapsedGroups();
  const nextCollapsed = !collapsed[groupId];
  collapsed[groupId] = nextCollapsed;
  localStorage.setItem('bm_collapsed_groups', JSON.stringify(collapsed));
  const grp = btnEl?.closest('.nav-group') || document.querySelector(`#sidebarNav .nav-group[data-group="${groupId}"]`);
  if (grp) {
    grp.classList.toggle('collapsed', nextCollapsed);
    const tBtn = grp.querySelector('.nav-group-toggle');
    if (tBtn) tBtn.setAttribute('aria-expanded', nextCollapsed ? 'false' : 'true');
  }
}

function pulseNavProgress() {
  let bar = document.getElementById('rsNavProgress');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'rsNavProgress';
    bar.className = 'rs-nav-progress';
    bar.setAttribute('aria-hidden', 'true');
    document.body.appendChild(bar);
  }
  bar.classList.remove('active');
  void bar.offsetWidth;
  bar.classList.add('active');
  clearTimeout(window.__rsProgTimer);
  window.__rsProgTimer = setTimeout(() => bar.classList.remove('active'), 480);
}

// Smooth cross-page fade transition for links to /landing or /
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href]');
  if (!a || a.target === '_blank' || e.metaKey || e.ctrlKey || e.shiftKey) return;
  const href = a.getAttribute('href') || '';
  if (href === '/landing' || href === '/home' || href === '/docs.html') {
    e.preventDefault();
    pulseNavProgress();
    document.body.classList.add('rs-page-leaving');
    setTimeout(() => { window.location.href = href; }, 210);
  }
});

function navigate(section, btnEl) {
  if (section === 'superadmin') section = 'sa-overview';
  if (state.user?.role === 'super_admin' && !state.adminAccessSession && !isPlatformSec(section)) {
    section = 'sa-overview';
  }
  if (state.user && state.user.role !== 'super_admin' && isPlatformSec(section)) {
    section = 'overview';
  }
  const changed = state.currentSection !== section;
  state.currentSection = section;
  localStorage.setItem('bm_section', section);
  document.querySelectorAll('.section-view').forEach(s => {
    s.classList.add('hidden');
    s.classList.remove('page-entering');
  });
  const target = document.getElementById('sec-' + section);
  if (target) {
    target.classList.remove('hidden');
    void target.offsetWidth;
    target.classList.add('page-entering');
  }
  if (changed) {
    pulseNavProgress();
    const contentEl = document.querySelector('.content');
    if (contentEl && contentEl.scrollTop > 40) contentEl.scrollTo({ top: 0, behavior: 'smooth' });
  }

  document.querySelectorAll('#sidebarNav .nav-btn').forEach(b => b.classList.remove('active'));
  const activeBtn = btnEl || document.querySelector(`#sidebarNav .nav-btn[data-section="${section}"]`);
  if (activeBtn) {
    activeBtn.classList.add('active');
    const parentGrp = activeBtn.closest('.nav-group');
    if (parentGrp?.classList.contains('collapsed')) {
      const grpId = parentGrp.getAttribute('data-group');
      const collapsed = getCollapsedGroups();
      delete collapsed[grpId];
      localStorage.setItem('bm_collapsed_groups', JSON.stringify(collapsed));
      parentGrp.classList.remove('collapsed');
      const tBtn = parentGrp.querySelector('.nav-group-toggle');
      if (tBtn) tBtn.setAttribute('aria-expanded', 'true');
    }
  }
  toggleMobileSidebar(false);

  applyThemeTokens(state.theme, null, isPlatformSec(section));
  refreshCurrentSection();
}

async function refreshCurrentSection() {
  const s = state.currentSection;
  try {
    await loadWaBadge();
    if (s === 'sa-overview') await loadSaOverview();
    else if (s === 'sa-businesses') await loadSaBusinesses();
    else if (s === 'sa-owners') await loadSaOwners();
    else if (s === 'sa-staff') await loadSaStaff();
    else if (s === 'sa-whatsapp') await loadSaWhatsApp();
    else if (s === 'sa-subscriptions') await loadSaSubscriptions();
    else if (s === 'sa-modules') await loadSaModules();
    else if (s === 'sa-themes') await loadSaThemes();
    else if (s === 'sa-analytics') await loadSaAnalytics();
    else if (s === 'sa-audit') await loadSaAuditLogs();
    else if (s === 'sa-settings') await loadSaSettings();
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
    else if (s === 'billing') await loadBillingSection();
    else if (s === 'settings') await loadSettingsSection();
  } catch (err) {
    toast(err.message, true);
  }
}

async function loadWaBadge() {
  try {
    const b = document.getElementById('topWaBadge');
    if (state.user?.role === 'super_admin' && !state.adminAccessSession) {
      b.textContent = 'Platform Control';
      b.className = 'pill ok';
      return;
    }
    const [connRes, s] = await Promise.all([
      api('/api/whatsapp/connections').catch(() => null),
      api('/api/status').catch(() => ({ connection: 'disconnected' }))
    ]);
    const cloud = connRes?.connections?.find(c => c.provider === 'cloud_api') || null;
    const primary = connRes?.primaryProvider || 'baileys';
    if (primary === 'cloud_api' && cloud?.connection === 'connected') {
      b.textContent = 'WA: Cloud API Connected ✓';
      b.className = 'pill ok';
    } else {
      b.textContent = 'WA: ' + (s.connection || 'disconnected');
      b.className = 'pill ' + (s.connection === 'open' ? 'ok' : (s.connection === 'qr' ? 'qr' : 'bad'));
    }
  } catch (_) {}
}

// === SUPER ADMIN CONTROL CENTER (11 MODULES) ===
function saCategoryOptionsHtml(selected = '') {
  const list = state.categories?.length ? state.categories : [
    { key: 'doctor', label: 'Dental Clinic' },
    { key: 'medical_clinic', label: 'Medical Clinic' },
    { key: 'restaurant', label: 'Restaurant / Cafe' },
    { key: 'salon', label: 'Salon / Spa' },
    { key: 'realestate', label: 'Real Estate' },
    { key: 'tutor', label: 'Coaching / Education' },
    { key: 'ecommerce', label: 'E-commerce Store' },
    { key: 'freelancer', label: 'Other Services' }
  ];
  return list.map(c => `<option value="${esc(c.key)}" ${selected === c.key ? 'selected' : ''}>${esc(c.label)}</option>`).join('');
}

async function loadSaOverview() {
  const ov = await api('/api/superadmin/overview');
  const o = ov.overview;
  document.getElementById('saKpis').innerHTML = `
    <div class="card span3"><div class="kpi-label">Total Businesses</div><div class="kpi-value">${o.totalBusinesses}</div><div class="kpi-foot">${o.activeBusinesses} active · ${o.suspendedBusinesses} suspended</div></div>
    <div class="card span3"><div class="kpi-label">Owners &amp; Staff</div><div class="kpi-value">${o.totalBusinessOwners}</div><div class="kpi-foot">${o.totalBusinessOwners} owners · ${o.totalStaff} staff/viewers</div></div>
    <div class="card span3"><div class="kpi-label">WhatsApp Fleet</div><div class="kpi-value">${o.connectedWhatsapp}</div><div class="kpi-foot">${o.connectedWhatsapp} connected · ${o.disconnectedWhatsapp} disconnected</div></div>
    <div class="card span3"><div class="kpi-label">Messages &amp; Issues</div><div class="kpi-value">${o.totalMessages}</div><div class="kpi-foot">${o.pendingSystemIssues || 0} system issues · ${o.pendingAppointments + o.pendingOrders + (o.pendingBookings || 0)} pending</div></div>
  `;

  const byPlan = Object.entries(o.subscriptionStats?.byPlan || {});
  const bySt = Object.entries(o.subscriptionStats?.byStatus || {});
  document.getElementById('saSubStatsBox').innerHTML = `
    <div class="item">
      <strong>Plans Distribution</strong>
      <div class="btn-row" style="margin-top:8px">${byPlan.map(([k, v]) => `<span class="pill">${esc(k.toUpperCase())}: ${v}</span>`).join('') || '<span class="muted">None</span>'}</div>
    </div>
    <div class="item">
      <strong>Subscription Billing Statuses</strong>
      <div class="btn-row" style="margin-top:8px">${bySt.map(([k, v]) => `<span class="pill ${esc(k)}">${esc(k)}: ${v}</span>`).join('') || '<span class="muted">None</span>'}</div>
    </div>
  `;

  document.getElementById('saSystemHealthBox').innerHTML = `
    <div class="item"><strong>Database Engine:</strong> <span class="pill ok">${esc(o.systemHealth?.dbMode || 'postgres')}</span> · <strong>Uptime:</strong> ${o.systemHealth?.uptimeSec || 0}s · <strong>Memory:</strong> ${o.systemHealth?.memoryMb || 0} MB</div>
    <div class="item"><strong>Pending Work Queue:</strong> ${o.pendingAppointments || 0} appointments · ${o.pendingOrders || 0} orders · ${o.pendingBookings || 0} bookings · ${o.failedJobs || 0} failed jobs</div>
    <div class="btn-row">
      <button class="small" onclick="navigate('sa-businesses')">Manage Businesses</button>
      <button class="small outline" onclick="navigate('sa-owners')">Manage Owners</button>
      <button class="small secondary" onclick="navigate('sa-whatsapp')">Monitor WhatsApp</button>
      <button class="small secondary" onclick="navigate('sa-audit')">Inspect Audit Logs</button>
    </div>
  `;
}

function saBizFilterChanged() {
  state.saBizPage = 1;
  loadSaBusinesses();
}

async function loadSaBusinesses() {
  const catSel = document.getElementById('saBizCatFilter');
  if (catSel && catSel.options.length <= 1) {
    catSel.innerHTML = `<option value="all">All Categories</option>` + saCategoryOptionsHtml();
  }
  const q = document.getElementById('saBizSearch')?.value?.trim() || '';
  const category = document.getElementById('saBizCatFilter')?.value || 'all';
  const status = document.getElementById('saBizStatusFilter')?.value || 'all';
  const sortBy = document.getElementById('saBizSortBy')?.value || 'created_at';

  const params = new URLSearchParams({
    q,
    category,
    status,
    sortBy,
    page: String(state.saBizPage || 1),
    limit: '15'
  });
  const d = await api('/api/superadmin/businesses?' + params.toString());
  state.saBusinessesCache = d.businesses || [];
  if (d.categories) state.categories = d.categories;

  const tbody = document.getElementById('saBusinessesTableBody');
  tbody.innerHTML = state.saBusinessesCache.map(b => `
    <tr>
      <td>
        <strong>${esc(b.name)}</strong>
        <div class="muted">${esc(b.id)}</div>
      </td>
      <td><span class="pill">${esc(b.business_type)}</span></td>
      <td>
        ${b.owner ? `<strong>${esc(b.owner.name)}</strong><div class="muted">${esc(b.owner.email)}</div>` : '<span class="muted">Unassigned</span>'}
      </td>
      <td><span class="pill ${esc(b.whatsapp?.connection === 'open' ? 'ok' : 'bad')}">${esc(b.whatsapp?.connection || 'disconnected')}</span><div class="muted">${esc(b.whatsapp?.phoneNumber || '-')}</div></td>
      <td><span class="pill blue">${esc(b.subscription_plan)}</span> <span class="pill ${esc(b.status)}">${esc(b.status)}</span></td>
      <td class="muted">${new Date(b.created_at).toLocaleDateString()}</td>
      <td>
        <div class="btn-row">
          <button class="small" onclick="openSaBusinessProfileModal('${esc(b.id)}','overview')">View / Edit</button>
          <button class="small outline" onclick="openSaBusinessProfileModal('${esc(b.id)}','owner')">Owner / Password</button>
          <button class="small secondary" onclick="openSaBusinessProfileModal('${esc(b.id)}','modules')">Modules</button>
          ${b.status === 'active'
            ? `<button class="small danger" onclick="saSuspendBusinessPrompt('${esc(b.id)}','${esc(b.name)}')">Suspend</button>`
            : `<button class="small success" onclick="saActivateBusiness('${esc(b.id)}')">Activate</button>`}
          <button class="small danger" onclick="saDeleteBusinessPrompt('${esc(b.id)}','${esc(b.name)}','${esc(b.status)}')">Delete</button>
        </div>
      </td>
    </tr>
  `).join('') || `<tr><td colspan="7"><div class="empty-state"><img class="empty-logo" src="/assets/replysetu-logo-sm.png" alt="ReplySetu" />No businesses match your current filters.</div></td></tr>`;

  const p = d.pagination || { page: 1, totalPages: 1, total: state.saBusinessesCache.length };
  document.getElementById('saBizPagination').innerHTML = `
    <span>Showing page ${p.page} of ${p.totalPages} (${p.total} businesses)</span>
    <div class="btn-row">
      <button class="small secondary" ${p.page <= 1 ? 'disabled' : ''} onclick="state.saBizPage=${p.page - 1};loadSaBusinesses()">Previous</button>
      <button class="small secondary" ${p.page >= p.totalPages ? 'disabled' : ''} onclick="state.saBizPage=${p.page + 1};loadSaBusinesses()">Next</button>
    </div>
  `;
}

function openSaCreateBusinessModal() {
  const bd = document.getElementById('modalBackdrop');
  const card = document.getElementById('modalCard');
  card.className = 'modal-card';
  card.innerHTML = `
    <h2>Create Business Account</h2>
    <label>Business Name</label><input id="mSaBizName" placeholder="e.g. Royal Spice Kitchen" />
    <label>Business Category</label><select id="mSaBizType">${saCategoryOptionsHtml('doctor')}</select>
    <label>Subscription Plan</label><select id="mSaBizPlan"><option value="starter">Starter</option><option value="pro" selected>Pro</option><option value="enterprise">Enterprise</option></select>
    <label>Owner Full Name</label><input id="mSaOwnName" placeholder="e.g. Dr. Aarav Mehta" />
    <label>Owner Email</label><input id="mSaOwnEmail" type="email" placeholder="owner@business.com" />
    <label>Owner Login ID (optional)</label><input id="mSaOwnLoginId" placeholder="e.g. aarav_dental" />
    <label>Owner Password (min 8 chars)</label><input id="mSaOwnPass" type="password" placeholder="Strong password" />
    <div class="btn-row" style="justify-content:flex-end;margin-top:14px">
      <button class="secondary" onclick="closeModal()">Cancel</button>
      <button onclick="submitSaCreateBusiness()">Create Business + Owner</button>
    </div>
  `;
  bd.classList.remove('hidden');
}

async function submitSaCreateBusiness() {
  try {
    await api('/api/superadmin/businesses', {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('mSaBizName').value.trim(),
        businessType: document.getElementById('mSaBizType').value,
        subscriptionPlan: document.getElementById('mSaBizPlan').value,
        adminName: document.getElementById('mSaOwnName').value.trim(),
        adminEmail: document.getElementById('mSaOwnEmail').value.trim(),
        adminLoginId: document.getElementById('mSaOwnLoginId').value.trim() || null,
        adminPassword: document.getElementById('mSaOwnPass').value
      })
    });
    closeModal();
    toast('Business and owner account created');
    await loadSuperAdminTenantPicker();
    await loadSaBusinesses();
  } catch (err) { toast(err.message, true); }
}

async function saSuspendBusinessPrompt(id, name) {
  confirmAction(`Temporarily suspend "${name}"? Business data, orders, appointments, and WhatsApp session credentials are preserved safely.`, async () => {
    await api(`/api/superadmin/businesses/${id}/suspend`, { method: 'POST', body: JSON.stringify({ reason: 'Suspended by Super Admin', revokeSessions: true }) });
    toast('Business suspended cleanly');
    await loadSuperAdminTenantPicker();
    await loadSaBusinesses();
  });
}

async function saActivateBusiness(id) {
  await api(`/api/superadmin/businesses/${id}/activate`, { method: 'POST', body: '{}' });
  toast('Business activated');
  await loadSuperAdminTenantPicker();
  await loadSaBusinesses();
}

function saDeleteBusinessPrompt(id, name, status) {
  const bd = document.getElementById('modalBackdrop');
  const card = document.getElementById('modalCard');
  card.className = 'modal-card';
  const canPermanent = ['suspended', 'inactive', 'deleted'].includes(status);
  card.innerHTML = `
    <h2>Delete Business: ${esc(name)}</h2>
    <p class="muted">Soft delete preserves all historical records and disables logins. Permanent purge destroys all records and is only enabled after suspension.</p>
    <div class="list" style="margin-top:10px">
      <button onclick="api('/api/superadmin/businesses/${esc(id)}',{method:'DELETE'}).then(()=>{closeModal();toast('Business soft-deleted');loadSuperAdminTenantPicker();loadSaBusinesses();}).catch(e=>toast(e.message,true))">Soft Delete (Recommended)</button>
      ${canPermanent ? `
        <div class="item" style="border-color:var(--bm-danger)">
          <strong style="color:var(--bm-danger)">Permanent Purge (Irreversible)</strong>
          <label>Type exact business name ("${esc(name)}") to confirm:</label>
          <input id="mPurgeConfirmName" placeholder="${esc(name)}" />
          <button class="danger" onclick="saConfirmPurge('${esc(id)}')">Permanently Erase Business</button>
        </div>
      ` : '<div class="muted">Suspend business first before permanent purge becomes available.</div>'}
    </div>
    <div class="btn-row" style="justify-content:flex-end;margin-top:12px"><button class="secondary" onclick="closeModal()">Cancel</button></div>
  `;
  bd.classList.remove('hidden');
}

async function saConfirmPurge(id) {
  try {
    const confirmName = document.getElementById('mPurgeConfirmName').value.trim();
    await api(`/api/superadmin/businesses/${id}?permanent=1`, { method: 'DELETE', body: JSON.stringify({ permanent: true, confirmName }) });
    closeModal();
    toast('Business permanently deleted');
    await loadSuperAdminTenantPicker();
    await loadSaBusinesses();
  } catch (err) { toast(err.message, true); }
}

// === 8-TAB BUSINESS PROFILE MODAL ===
async function openSaBusinessProfileModal(bizId, activeTab = 'overview') {
  const res = await api(`/api/superadmin/businesses/${bizId}`);
  const p = res.profile;
  state.activeProfile = p;
  state.activeProfileTab = activeTab;
  renderSaBusinessProfileModal();
}

function renderSaBusinessProfileModal() {
  const p = state.activeProfile;
  if (!p) return;
  const tab = state.activeProfileTab || 'overview';
  const b = p.business;
  const bd = document.getElementById('modalBackdrop');
  const card = document.getElementById('modalCard');
  card.className = 'modal-card modal-wide';

  const tabs = [
    ['overview', 'Overview'],
    ['owner', 'Owner'],
    ['staff', 'Staff'],
    ['whatsapp', 'WhatsApp'],
    ['modules', 'Modules'],
    ['subscription', 'Subscription'],
    ['theme', 'Theme'],
    ['logs', 'Activity Logs']
  ];

  let bodyHtml = '';
  if (tab === 'overview') {
    bodyHtml = `
      <div class="grid">
        <div class="span6">
          <label>Business Name</label><input id="bpName" value="${esc(b.name)}" />
          <label>Category</label><select id="bpType">${saCategoryOptionsHtml(b.business_type)}</select>
          <label>Contact Phone</label><input id="bpPhone" value="${esc(b.phone || '')}" />
          <label>Business Email</label><input id="bpEmail" value="${esc(b.email || '')}" />
          <label>Business Logo URL</label><input id="bpLogo" value="${esc(b.logo_url || b.settings?.theme?.logoUrl || '')}" />
        </div>
        <div class="span6">
          <label>Address</label><input id="bpAddr" value="${esc(b.address || b.settings?.businessAddress || '')}" />
          <label>Timezone</label><input id="bpTz" value="${esc(b.timezone || b.settings?.timezone || 'Asia/Kolkata')}" />
          <label>Status</label>
          <select id="bpStatus">
            <option value="active" ${b.status === 'active' ? 'selected' : ''}>Active</option>
            <option value="suspended" ${b.status === 'suspended' ? 'selected' : ''}>Suspended</option>
            <option value="inactive" ${b.status === 'inactive' ? 'selected' : ''}>Inactive</option>
          </select>
          <label>Description</label><textarea id="bpDesc">${esc(b.description || '')}</textarea>
          <label>Bot Display Name</label><input id="bpBotName" value="${esc(b.settings?.botName || '')}" placeholder="e.g. ReplySetu Assistant" />
          <label>Google Maps Link</label><input id="bpMapsLink" value="${esc(b.settings?.googleMapsLink || '')}" placeholder="https://maps.google.com/..." />
          <label>Custom Intro Text</label><input id="bpIntroText" value="${esc(b.settings?.introText || '')}" />
          <label><input id="bpIntroEnabled" type="checkbox" ${b.settings?.botIntroEnabled !== false ? 'checked' : ''} /> Enable Bot Intro</label>
          <label><input id="bpAiEnabled" type="checkbox" ${b.settings?.aiEnabled ? 'checked' : ''} /> Enable Optional AI Fallback</label>
        </div>
      </div>
      <div class="btn-row" style="margin-top:10px">
        <button onclick="saveSaBusinessProfileOverview('${esc(b.id)}')">Save Business Profile &amp; Settings</button>
      </div>
      <div class="item" style="margin-top:14px">
        <strong>Database Metrics:</strong> ${p.counts.contacts} contacts · ${p.counts.messages} messages · ${p.counts.orders} orders · ${p.counts.appointments} appointments · ${p.counts.bookings} bookings
      </div>
    `;
  } else if (tab === 'owner') {
    const o = p.owner;
    bodyHtml = `
      <div class="list">
        ${o ? `
          <div class="item">
            <div class="item-head">
              <div>
                <strong>${esc(o.name)}</strong> <span class="pill ${o.active ? 'ok' : 'bad'}">${o.active ? 'active' : 'suspended'}</span>
                <div class="muted">User ID: ${esc(o.id)} · Email: ${esc(o.email)} · Login ID: ${esc(o.login_id || '-')} · Last Login: ${o.last_login_at ? new Date(o.last_login_at).toLocaleString() : 'Never'}</div>
                <div class="muted">Active Sessions: ${o.active_sessions || 0}</div>
              </div>
              <div class="btn-row">
                <button class="small" onclick="openSaEditOwnerModal('${esc(o.id)}','${esc(b.id)}')">Edit Owner</button>
                <button class="small outline" onclick="openSaResetOwnerPasswordModal('${esc(o.id)}','${esc(b.id)}','${esc(o.email)}')">Reset Password</button>
                <button class="small secondary" onclick="saRevokeOwnerSessions('${esc(o.id)}','${esc(b.id)}')">Revoke Sessions</button>
                <button class="small ${o.active ? 'danger' : 'success'}" onclick="saToggleOwnerActive('${esc(o.id)}',${!o.active},'${esc(b.id)}')">${o.active ? 'Suspend Owner' : 'Activate Owner'}</button>
              </div>
            </div>
          </div>
        ` : '<div class="empty-state">No Business Admin owner assigned yet.</div>'}
        <div class="btn-row">
          <button class="outline" onclick="openSaAssignOwnerModal('${esc(b.id)}')">Assign / Create New Business Owner</button>
          ${o ? `<button class="secondary" onclick="openSaOwnerActivityModal('${esc(o.id)}')">View Owner Activity History</button>` : ''}
        </div>
      </div>
    `;
  } else if (tab === 'staff') {
    bodyHtml = `
      <div class="list">
        ${p.users.map(u => `
          <div class="item">
            <div class="item-head">
              <div><strong>${esc(u.name)}</strong> <span class="pill blue">${esc(u.role_key)}</span> <span class="pill ${u.active ? 'ok' : 'bad'}">${u.active ? 'active' : 'suspended'}</span><div class="muted">${esc(u.email)} · Login ID: ${esc(u.login_id || '-')} · Sessions: ${u.active_sessions || 0}</div></div>
              <div class="btn-row">
                <button class="small outline" onclick="openSaResetOwnerPasswordModal('${esc(u.id)}','${esc(b.id)}','${esc(u.email)}')">Reset Password</button>
                <button class="small secondary" onclick="saRevokeOwnerSessions('${esc(u.id)}','${esc(b.id)}')">Revoke</button>
                <button class="small ${u.active ? 'danger' : 'success'}" onclick="saToggleStaffFromModal('${esc(u.id)}',${!u.active},'${esc(b.id)}')">${u.active ? 'Suspend' : 'Activate'}</button>
              </div>
            </div>
          </div>
        `).join('') || '<div class="empty-state">No users found for this business.</div>'}
      </div>
    `;
  } else if (tab === 'whatsapp') {
    const w = p.whatsapp;
    bodyHtml = `
      <div class="list">
        <div class="item"><strong>Connection Status:</strong> <span class="pill ${w.connection === 'open' ? 'ok' : 'bad'}">${esc(w.connection)}</span> · <strong>Phone:</strong> ${esc(w.phoneNumber || 'Not linked')}</div>
        <div class="item"><strong>Last Connected:</strong> ${w.lastConnectedAt ? new Date(w.lastConnectedAt).toLocaleString() : 'Never'} · <strong>Reconnect Status:</strong> ${esc(w.reconnectStatus || 'idle')} (${w.reconnectAttempts || 0} attempts)</div>
        <div class="item"><strong>Last Error:</strong> ${esc(w.lastError || 'None')}</div>
        <div class="btn-row"><button onclick="saReconnectWhatsapp('${esc(b.id)}').then(()=>openSaBusinessProfileModal('${esc(b.id)}','whatsapp'))">Trigger Reconnect</button></div>
      </div>
    `;
  } else if (tab === 'modules') {
    bodyHtml = `
      <div class="theme-grid">
        ${(p.availableModules || []).map(m => `
          <label class="item" style="display:flex;align-items:flex-start;gap:8px;margin:0;cursor:pointer">
            <input type="checkbox" ${p.modules?.[m.key] ? 'checked' : ''} onchange="saToggleModule('${esc(b.id)}','${esc(m.key)}',this.checked)" />
            <div><strong style="font-size:13px">${esc(m.name)}</strong><div class="muted">${esc(m.description)}</div></div>
          </label>
        `).join('')}
      </div>
    `;
  } else if (tab === 'subscription') {
    bodyHtml = `
      <label>Plan</label>
      <select id="bpSubPlan">
        <option value="starter" ${b.subscription_plan === 'starter' ? 'selected' : ''}>Starter</option>
        <option value="pro" ${b.subscription_plan === 'pro' ? 'selected' : ''}>Pro</option>
        <option value="enterprise" ${b.subscription_plan === 'enterprise' ? 'selected' : ''}>Enterprise</option>
      </select>
      <label>Billing Status</label>
      <select id="bpSubStatus">
        <option value="active" ${b.subscription_status === 'active' ? 'selected' : ''}>Active</option>
        <option value="trial" ${b.subscription_status === 'trial' ? 'selected' : ''}>Trial</option>
        <option value="past_due" ${b.subscription_status === 'past_due' ? 'selected' : ''}>Past Due</option>
        <option value="suspended" ${b.subscription_status === 'suspended' ? 'selected' : ''}>Suspended</option>
        <option value="cancelled" ${b.subscription_status === 'cancelled' ? 'selected' : ''}>Cancelled</option>
      </select>
      <label>Expiry Date (optional)</label>
      <input id="bpSubExpiry" type="date" value="${b.subscription_expires_at ? new Date(b.subscription_expires_at).toISOString().slice(0, 10) : ''}" />
      <button onclick="saveSaBusinessProfileSub('${esc(b.id)}')">Save Subscription</button>
    `;
  } else if (tab === 'theme') {
    bodyHtml = `
      <label>Assigned Theme Preset</label>
      <select id="bpThemeId">
        ${(p.availableThemes || []).map(t => `<option value="${esc(t.id)}" ${p.theme?.themeId === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
      </select>
      <label>Default Color Mode</label>
      <select id="bpThemeMode">
        <option value="light" ${p.theme?.mode === 'light' ? 'selected' : ''}>Light</option>
        <option value="dark" ${p.theme?.mode === 'dark' ? 'selected' : ''}>Dark</option>
        <option value="system" ${p.theme?.mode === 'system' ? 'selected' : ''}>System</option>
      </select>
      <button onclick="saveSaBusinessProfileTheme('${esc(b.id)}')">Save Business Theme</button>
    `;
  } else {
    bodyHtml = `
      <div class="list">
        ${(p.activityLogs || []).slice(0, 30).map(l => `
          <div class="item">
            <div class="item-head"><strong>${esc(l.action)}</strong><span class="muted">${new Date(l.created_at).toLocaleString()}</span></div>
            <div class="muted">Actor: ${esc(l.user_email || '-')} (${esc(l.user_role || '-')}) · Details: ${esc(JSON.stringify(l.details || {}))}</div>
          </div>
        `).join('') || '<div class="empty-state">No audit events for this business yet.</div>'}
      </div>
    `;
  }

  card.innerHTML = `
    <div class="item-head" style="margin-bottom:10px">
      <div>
        <h2 style="margin:0">${esc(b.name)}</h2>
        <div class="muted">ID: ${esc(b.id)} · Category: ${esc(b.business_type)} · Status: ${esc(b.status)}</div>
      </div>
      <button class="small secondary" onclick="closeModal()">Close</button>
    </div>
    <div class="tab-strip">
      ${tabs.map(([k, lbl]) => `<button type="button" class="tab-btn ${tab === k ? 'active' : ''}" onclick="state.activeProfileTab='${k}';renderSaBusinessProfileModal()">${lbl}</button>`).join('')}
    </div>
    ${bodyHtml}
  `;
  bd.classList.remove('hidden');
}

async function saveSaBusinessProfileOverview(bizId) {
  try {
    await api(`/api/superadmin/businesses/${bizId}`, {
      method: 'PUT',
      body: JSON.stringify({
        name: document.getElementById('bpName').value.trim(),
        businessType: document.getElementById('bpType').value,
        phone: document.getElementById('bpPhone').value.trim(),
        email: document.getElementById('bpEmail').value.trim(),
        logoUrl: document.getElementById('bpLogo').value.trim(),
        address: document.getElementById('bpAddr').value.trim(),
        timezone: document.getElementById('bpTz').value.trim(),
        status: document.getElementById('bpStatus').value,
        description: document.getElementById('bpDesc').value.trim(),
        botName: document.getElementById('bpBotName')?.value?.trim(),
        googleMapsLink: document.getElementById('bpMapsLink')?.value?.trim(),
        introText: document.getElementById('bpIntroText')?.value?.trim(),
        botIntroEnabled: document.getElementById('bpIntroEnabled')?.checked,
        aiEnabled: document.getElementById('bpAiEnabled')?.checked
      })
    });
    toast('Business profile & settings updated');
    await loadSuperAdminTenantPicker();
    await openSaBusinessProfileModal(bizId, 'overview');
    if (state.currentSection === 'sa-businesses') await loadSaBusinesses();
  } catch (err) { toast(err.message, true); }
}

async function saveSaBusinessProfileSub(bizId) {
  await api(`/api/superadmin/businesses/${bizId}/subscription`, {
    method: 'PUT',
    body: JSON.stringify({
      subscriptionPlan: document.getElementById('bpSubPlan').value,
      subscriptionStatus: document.getElementById('bpSubStatus').value,
      subscriptionExpiresAt: document.getElementById('bpSubExpiry').value || null
    })
  });
  toast('Subscription updated');
  await openSaBusinessProfileModal(bizId, 'subscription');
}

async function saveSaBusinessProfileTheme(bizId) {
  await api(`/api/superadmin/businesses/${bizId}`, {
    method: 'PUT',
    body: JSON.stringify({
      themeId: document.getElementById('bpThemeId').value,
      themeMode: document.getElementById('bpThemeMode').value
    })
  });
  toast('Business theme updated');
  await openSaBusinessProfileModal(bizId, 'theme');
}

async function saToggleStaffFromModal(userId, active, bizId) {
  await api(`/api/superadmin/staff/${userId}`, { method: 'PUT', body: JSON.stringify({ active }) });
  toast(active ? 'User activated' : 'User suspended');
  await openSaBusinessProfileModal(bizId, 'staff');
}

// === BUSINESS OWNERS MANAGEMENT ===
async function loadSaOwners() {
  const q = document.getElementById('saOwnerSearch')?.value?.trim() || '';
  const status = document.getElementById('saOwnerStatusFilter')?.value || '';
  const params = new URLSearchParams({ q, status });
  const r = await api('/api/superadmin/owners?' + params.toString());
  const owners = r.owners || [];
  document.getElementById('saOwnersTableBody').innerHTML = owners.map(o => `
    <tr>
      <td><strong>${esc(o.name)}</strong><div class="muted">ID: ${esc(o.id)}</div></td>
      <td><div>${esc(o.email)}</div><div class="muted">Login ID: ${esc(o.login_id || '—')}</div></td>
      <td><strong>${esc(o.business_name)}</strong> <span class="pill">${esc(o.business_type)}</span><div class="muted">${esc(o.business_id)}</div></td>
      <td><span class="pill ${o.active ? 'ok' : 'bad'}">${o.active ? 'active' : 'suspended'}</span><div class="muted">${o.active_sessions || 0} active sessions</div></td>
      <td class="muted">${o.last_login_at ? new Date(o.last_login_at).toLocaleString() : 'Never'}</td>
      <td>
        <div class="btn-row">
          <button class="small" onclick="openSaEditOwnerModal('${esc(o.id)}','${esc(o.business_id)}')">Edit Email / ID</button>
          <button class="small outline" onclick="openSaResetOwnerPasswordModal('${esc(o.id)}','${esc(o.business_id)}','${esc(o.email)}')">Reset Password</button>
          <button class="small secondary" onclick="saRevokeOwnerSessions('${esc(o.id)}')">Revoke Sessions</button>
          <button class="small secondary" onclick="openSaOwnerActivityModal('${esc(o.id)}')">Activity</button>
          <button class="small ${o.active ? 'danger' : 'success'}" onclick="saToggleOwnerActive('${esc(o.id)}',${!o.active})">${o.active ? 'Suspend' : 'Activate'}</button>
        </div>
      </td>
    </tr>
  `).join('') || `<tr><td colspan="6"><div class="empty-state">No business owners found.</div></td></tr>`;
}

async function openSaEditOwnerModal(ownerId, businessId) {
  const res = await api(`/api/superadmin/owners/${ownerId}/activity`);
  const o = res.owner;
  const bd = document.getElementById('modalBackdrop');
  const card = document.getElementById('modalCard');
  card.className = 'modal-card';
  card.innerHTML = `
    <h2>Edit Business Owner Account</h2>
    <p class="muted">Scoped strictly to Business "${esc(o.business_name)}" (${esc(o.business_id)}). Editing this owner never modifies any other business.</p>
    <label>Owner Name</label><input id="mEditOwnName" value="${esc(o.name)}" />
    <label>Login Email (validated &amp; uniqueness-checked)</label><input id="mEditOwnEmail" type="email" value="${esc(o.email)}" />
    <label>Login ID (optional username)</label><input id="mEditOwnLoginId" value="${esc(o.login_id || '')}" placeholder="e.g. shivam_owner" />
    <div class="btn-row" style="justify-content:flex-end;margin-top:14px">
      <button class="secondary" onclick="closeModal()">Cancel</button>
      <button onclick="submitSaEditOwner('${esc(o.id)}','${esc(o.business_id)}')">Save Owner Changes</button>
    </div>
  `;
  bd.classList.remove('hidden');
}

async function submitSaEditOwner(ownerId, businessId) {
  try {
    await api(`/api/superadmin/owners/${ownerId}`, {
      method: 'PUT',
      body: JSON.stringify({
        businessId,
        name: document.getElementById('mEditOwnName').value.trim(),
        email: document.getElementById('mEditOwnEmail').value.trim(),
        loginId: document.getElementById('mEditOwnLoginId').value.trim() || null
      })
    });
    closeModal();
    toast('Owner account updated and audited');
    if (state.currentSection === 'sa-owners') await loadSaOwners();
    if (state.currentSection === 'sa-businesses') await loadSaBusinesses();
  } catch (err) { toast(err.message, true); }
}

function openSaResetOwnerPasswordModal(ownerId, businessId, email) {
  const bd = document.getElementById('modalBackdrop');
  const card = document.getElementById('modalCard');
  card.className = 'modal-card';
  card.innerHTML = `
    <h2>Secure Password Reset</h2>
    <p class="muted">Target: ${esc(email)} · Business: ${esc(businessId)}. Existing passwords are never stored in readable form.</p>
    <label>Set New Password (min 8 chars, leave empty to issue a 24h reset token instead)</label>
    <input id="mResetPassVal" type="password" placeholder="New strong password (or leave blank for token)" />
    <label><input id="mResetRevoke" type="checkbox" checked /> Revoke all active sessions immediately after reset</label>
    <div id="mResetTokenOut" class="item hidden" style="margin-top:10px"></div>
    <div class="btn-row" style="justify-content:flex-end;margin-top:14px">
      <button class="secondary" onclick="closeModal()">Close</button>
      <button onclick="submitSaResetOwnerPassword('${esc(ownerId)}','${esc(businessId)}')">Execute Reset</button>
    </div>
  `;
  bd.classList.remove('hidden');
}

async function submitSaResetOwnerPassword(ownerId, businessId) {
  try {
    const newPassword = document.getElementById('mResetPassVal').value;
    const revokeSessions = document.getElementById('mResetRevoke').checked;
    const payload = newPassword
      ? { businessId, newPassword, revokeSessions }
      : { businessId, generateToken: true, revokeSessions };
    const r = await api(`/api/superadmin/owners/${ownerId}/reset-password`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    if (r.resetToken) {
      const box = document.getElementById('mResetTokenOut');
      box.classList.remove('hidden');
      box.innerHTML = `<strong>One-Time Reset Token (share securely):</strong><pre class="out" style="margin-top:6px">${esc(r.resetToken)}</pre>`;
      toast('One-time password reset token issued');
    } else {
      closeModal();
      toast('Password reset and sessions updated');
    }
    if (state.currentSection === 'sa-owners') await loadSaOwners();
  } catch (err) { toast(err.message, true); }
}

async function saRevokeOwnerSessions(ownerId, reopenBizId = null) {
  await api(`/api/superadmin/owners/${ownerId}/revoke-sessions`, { method: 'POST', body: '{}' });
  toast('All active sessions revoked');
  if (reopenBizId) await openSaBusinessProfileModal(reopenBizId, state.activeProfileTab || 'owner');
  else if (state.currentSection === 'sa-owners') await loadSaOwners();
  else if (state.currentSection === 'sa-staff') await loadSaStaff();
}

async function saToggleOwnerActive(ownerId, active, reopenBizId = null) {
  await api(`/api/superadmin/owners/${ownerId}`, { method: 'PUT', body: JSON.stringify({ active }) });
  toast(active ? 'Owner account activated' : 'Owner account suspended');
  if (reopenBizId) await openSaBusinessProfileModal(reopenBizId, 'owner');
  else if (state.currentSection === 'sa-owners') await loadSaOwners();
}

async function openSaOwnerActivityModal(ownerId) {
  const r = await api(`/api/superadmin/owners/${ownerId}/activity`);
  const bd = document.getElementById('modalBackdrop');
  const card = document.getElementById('modalCard');
  card.className = 'modal-card modal-wide';
  card.innerHTML = `
    <div class="item-head" style="margin-bottom:10px">
      <div><h2>Owner Activity: ${esc(r.owner.name)}</h2><div class="muted">${esc(r.owner.email)} · ${esc(r.owner.business_name || '')} · Last Login: ${r.owner.last_login_at ? new Date(r.owner.last_login_at).toLocaleString() : 'Never'}</div></div>
      <button class="small secondary" onclick="closeModal()">Close</button>
    </div>
    <h3>Recent Audit Events</h3>
    <div class="list" style="margin-bottom:14px">
      ${(r.logs || []).slice(0, 20).map(l => `<div class="item"><strong>${esc(l.action)}</strong> <span class="muted">${new Date(l.created_at).toLocaleString()}</span><div class="muted">${esc(JSON.stringify(l.details || {}))}</div></div>`).join('') || '<div class="empty-state">No activity recorded yet.</div>'}
    </div>
    <h3>Notifications Delivered</h3>
    <div class="list">
      ${(r.notifications || []).map(n => `<div class="item"><strong>${esc(n.subject)}</strong> <span class="muted">${new Date(n.created_at).toLocaleString()}</span><div class="muted">${esc(n.message)}</div></div>`).join('') || '<div class="empty-state">No owner notifications recorded.</div>'}
    </div>
  `;
  bd.classList.remove('hidden');
}

function openSaAssignOwnerModal(bizId) {
  const bd = document.getElementById('modalBackdrop');
  const card = document.getElementById('modalCard');
  card.className = 'modal-card';
  card.innerHTML = `
    <h2>Assign New Business Owner</h2>
    <label>Full Name</label><input id="mAssName" placeholder="Owner Full Name" />
    <label>Work Email</label><input id="mAssEmail" type="email" placeholder="owner@business.com" />
    <label>Login ID (optional)</label><input id="mAssLoginId" placeholder="owner_login" />
    <label>Initial Password (min 8 chars)</label><input id="mAssPass" type="password" />
    <div class="btn-row" style="justify-content:flex-end;margin-top:12px">
      <button class="secondary" onclick="closeModal()">Cancel</button>
      <button onclick="submitSaAssignOwner('${esc(bizId)}')">Assign Owner</button>
    </div>
  `;
  bd.classList.remove('hidden');
}

async function submitSaAssignOwner(bizId) {
  try {
    await api(`/api/superadmin/businesses/${bizId}/assign-owner`, {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('mAssName').value.trim(),
        email: document.getElementById('mAssEmail').value.trim(),
        loginId: document.getElementById('mAssLoginId').value.trim() || null,
        password: document.getElementById('mAssPass').value
      })
    });
    toast('New Business Owner assigned');
    await openSaBusinessProfileModal(bizId, 'owner');
  } catch (err) { toast(err.message, true); }
}

// === PLATFORM STAFF, WHATSAPP, SUBSCRIPTIONS, MODULES, ANALYTICS, AUDIT, SYSTEM SETTINGS ===
async function loadSaStaff() {
  const bizSel = document.getElementById('saStaffBizFilter');
  if (bizSel && bizSel.options.length <= 1) {
    const bRes = await api('/api/superadmin/businesses');
    bizSel.innerHTML = `<option value="">All Businesses</option>` + (bRes.businesses || []).map(b => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
  }
  const params = new URLSearchParams({
    q: document.getElementById('saStaffSearch')?.value?.trim() || '',
    businessId: document.getElementById('saStaffBizFilter')?.value || '',
    role: document.getElementById('saStaffRoleFilter')?.value || ''
  });
  const r = await api('/api/superadmin/staff?' + params.toString());
  document.getElementById('saStaffTableBody').innerHTML = (r.staff || []).map(u => `
    <tr>
      <td><strong>${esc(u.name)}</strong><div class="muted">${esc(u.id)}</div></td>
      <td>${esc(u.email)}<div class="muted">${esc(u.login_id || '—')}</div></td>
      <td>${esc(u.business_name)} <span class="pill">${esc(u.business_type)}</span></td>
      <td><span class="pill blue">${esc(u.role_key)}</span></td>
      <td><span class="pill ${u.active ? 'ok' : 'bad'}">${u.active ? 'active' : 'suspended'}</span></td>
      <td>
        <div class="btn-row">
          <button class="small outline" onclick="openSaResetOwnerPasswordModal('${esc(u.id)}','${esc(u.business_id)}','${esc(u.email)}')">Reset Password</button>
          <button class="small secondary" onclick="saRevokeOwnerSessions('${esc(u.id)}')">Revoke Sessions</button>
          <button class="small ${u.active ? 'danger' : 'success'}" onclick="api('/api/superadmin/staff/${esc(u.id)}',{method:'PUT',body:JSON.stringify({active:${!u.active}})}).then(()=>{toast('Updated');loadSaStaff();})">${u.active ? 'Suspend' : 'Activate'}</button>
        </div>
      </td>
    </tr>
  `).join('') || `<tr><td colspan="6"><div class="empty-state">No users found.</div></td></tr>`;
}

async function openSaAddStaffModal() {
  const bRes = await api('/api/superadmin/businesses');
  const bd = document.getElementById('modalBackdrop');
  const card = document.getElementById('modalCard');
  card.className = 'modal-card';
  card.innerHTML = `
    <h2>Add Business User</h2>
    <label>Business</label>
    <select id="mSaStfBiz">${(bRes.businesses || []).map(b => `<option value="${esc(b.id)}">${esc(b.name)} (${esc(b.business_type)})</option>`).join('')}</select>
    <label>Full Name</label><input id="mSaStfName" />
    <label>Email</label><input id="mSaStfEmail" type="email" />
    <label>Login ID (optional)</label><input id="mSaStfLoginId" />
    <label>Role</label><select id="mSaStfRole"><option value="staff">Staff</option><option value="viewer">Viewer</option><option value="business_admin">Business Admin</option></select>
    <label>Password (min 8 chars)</label><input id="mSaStfPass" type="password" />
    <div class="btn-row" style="justify-content:flex-end;margin-top:12px">
      <button class="secondary" onclick="closeModal()">Cancel</button>
      <button onclick="submitSaAddStaff()">Add User</button>
    </div>
  `;
  bd.classList.remove('hidden');
}

async function submitSaAddStaff() {
  try {
    const bizId = document.getElementById('mSaStfBiz').value;
    await api(`/api/superadmin/businesses/${bizId}/admins`, {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('mSaStfName').value.trim(),
        email: document.getElementById('mSaStfEmail').value.trim(),
        loginId: document.getElementById('mSaStfLoginId').value.trim() || null,
        role: document.getElementById('mSaStfRole').value,
        password: document.getElementById('mSaStfPass').value
      })
    });
    closeModal();
    toast('Business user added');
    await loadSaStaff();
  } catch (err) { toast(err.message, true); }
}

async function loadSaWhatsApp() {
  const r = await api('/api/superadmin/whatsapp');
  document.getElementById('saWaTableBody').innerHTML = (r.connections || []).map(c => `
    <tr>
      <td><strong>${esc(c.businessName)}</strong><div class="muted">${esc(c.businessId)} · ${esc(c.businessType)}</div></td>
      <td>${esc(c.phoneNumber || 'Not linked')}</td>
      <td><span class="pill ${c.connection === 'open' ? 'ok' : (c.connection === 'qr' ? 'qr' : 'bad')}">${esc(c.connection)}</span></td>
      <td class="muted">${c.lastConnectedAt ? new Date(c.lastConnectedAt).toLocaleString() : 'Never'}</td>
      <td><span class="pill">${esc(c.reconnectStatus || 'idle')}</span> <span class="muted">(${c.reconnectAttempts || 0})</span></td>
      <td class="muted">${esc(c.lastError || 'None')}</td>
      <td><button class="small outline" onclick="saReconnectWhatsapp('${esc(c.businessId)}')">Reconnect</button></td>
    </tr>
  `).join('') || `<tr><td colspan="7"><div class="empty-state">No WhatsApp sessions yet.</div></td></tr>`;
}

async function saReconnectWhatsapp(bizId) {
  try {
    await api(`/api/superadmin/whatsapp/${bizId}/reconnect`, { method: 'POST', body: '{}' });
    toast('WhatsApp reconnection triggered');
    if (state.currentSection === 'sa-whatsapp') await loadSaWhatsApp();
  } catch (err) { toast(err.message, true); }
}

async function loadSaSubscriptions() {
  const [ovRes, plansRes, subsRes, payRes, setRes] = await Promise.all([
    api('/api/admin/billing/overview'),
    api('/api/admin/plans'),
    api('/api/admin/subscriptions'),
    api('/api/admin/payments'),
    api('/api/admin/billing/settings')
  ]);
  const ov = ovRes.overview || {};
  const kpiEl = document.getElementById('saBillingKpis');
  if (kpiEl) {
    kpiEl.innerHTML = `
      <div class="card span3"><div class="kpi-label">Monthly Recurring Revenue</div><div class="kpi-value">${esc(ov.mrrInr || '₹0')}</div><div class="kpi-foot">${ov.activeSubscriptions || 0} active paid</div></div>
      <div class="card span3"><div class="kpi-label">Trial Accounts</div><div class="kpi-value">${ov.trialAccounts || 0}</div><div class="kpi-foot">${ov.expiredSubscriptions || 0} expired</div></div>
      <div class="card span3"><div class="kpi-label">Total Collected</div><div class="kpi-value">${esc(ov.totalCollectedInr || '₹0')}</div><div class="kpi-foot">${ov.paidPayments || 0} paid orders</div></div>
      <div class="card span3"><div class="kpi-label">Pending / Failed</div><div class="kpi-value">${(ov.pendingPayments || 0) + (ov.failedPayments || 0)}</div><div class="kpi-foot">${ov.pendingPayments || 0} pending · ${ov.failedPayments || 0} failed</div></div>
    `;
  }

  const bs = setRes.settings || {};
  if (document.getElementById('saBilTrialDays')) {
    document.getElementById('saBilTrialDays').value = bs.trialDays || 7;
    document.getElementById('saBilGraceDays').value = bs.graceDays || 3;
    document.getElementById('saBilTrialConv').value = bs.trialConversationLimit || 200;
    document.getElementById('saBilTaxPct').value = bs.taxRatePercent || 0;
    document.getElementById('saBilRzpKeyId').value = bs.razorpayKeyId || '';
    document.getElementById('saBilRzpSecBadge').textContent = bs.razorpayKeySecretSet ? 'Configured' : 'Not Set';
    document.getElementById('saBilRzpWhBadge').textContent = bs.razorpayWebhookSecretSet ? 'Configured' : 'Not Set';
  }

  const plansEl = document.getElementById('saPlansEditorList');
  if (plansEl) {
    plansEl.innerHTML = (plansRes.plans || []).map(p => `
      <div class="item">
        <div class="item-head">
          <strong>${esc(p.name)}</strong>
          <span class="pill ok">Baileys + Cloud API</span>
        </div>
        <div class="btn-row" style="gap:8px;margin-top:8px">
          <input id="plM_${esc(p.id)}" type="number" value="${Math.round(p.monthly_price_paise / 100)}" style="width:90px;margin:0" title="Monthly INR" />
          <input id="plS_${esc(p.id)}" type="number" value="${Math.round(p.setup_fee_paise / 100)}" style="width:90px;margin:0" title="Setup Fee INR" />
          <input id="plC_${esc(p.id)}" type="number" value="${p.conversation_limit}" style="width:95px;margin:0" title="Conv Limit" />
          <input id="plW_${esc(p.id)}" type="number" value="${p.max_workflows}" style="width:70px;margin:0" title="Workflows" />
          <input id="plT_${esc(p.id)}" type="number" value="${p.max_staff_accounts}" style="width:70px;margin:0" title="Staff" />
          <button class="small" type="button" onclick="saveSaPlan('${esc(p.id)}')">Save</button>
        </div>
        <div class="muted" style="font-size:11px;margin-top:4px">Monthly ₹ · Setup ₹ · Conversations/mo · Workflows · Staff</div>
      </div>
    `).join('');
  }

  document.getElementById('saSubsTableBody').innerHTML = (subsRes.subscriptions || []).map(s => `
    <tr>
      <td><strong>${esc(s.business_name)}</strong><div class="muted">${esc(s.business_id)}</div></td>
      <td>${esc(s.business_type)}</td>
      <td><span class="pill blue">${esc(s.plan_name || s.plan_id)}</span></td>
      <td><span class="pill ${esc(s.status)}">${esc(s.status)}</span></td>
      <td class="muted">${s.current_period_end ? new Date(s.current_period_end).toLocaleDateString() : 'No expiry'}</td>
      <td>
        <div class="btn-row">
          <button class="small outline" onclick="api('/api/admin/subscriptions/${esc(s.id)}',{method:'PATCH',body:JSON.stringify({extendDays:30,status:'active'})}).then(()=>{toast('Extended +30 days');loadSaSubscriptions();})">+30d</button>
          <button class="small danger" onclick="api('/api/admin/subscriptions/${esc(s.id)}',{method:'PATCH',body:JSON.stringify({status:'suspended'})}).then(()=>{toast('Suspended');loadSaSubscriptions();})">Suspend</button>
        </div>
      </td>
    </tr>
  `).join('') || '<tr><td colspan="6"><div class="empty-state">No subscription records yet. Businesses can start a 7-day trial or checkout from Billing &amp; Plans.</div></td></tr>';

  const payWrap = document.getElementById('saPaymentsTableWrap');
  if (payWrap) {
    const pays = payRes.payments || [];
    payWrap.innerHTML = pays.length ? `
      <table><thead><tr><th>Business</th><th>Order / Plan</th><th>Amount</th><th>Status</th><th>Action</th></tr></thead>
      <tbody>${pays.map(p => `
        <tr>
          <td><strong>${esc(p.business_name)}</strong></td>
          <td>${esc(p.plan_id)} (${esc(p.billing_cycle)})<div class="muted">${esc(p.provider_order_id || p.id)}</div></td>
          <td>₹${Math.round(Number(p.total_paise || 0) / 100)} <span class="muted">(setup ₹${Math.round(Number(p.setup_fee_paise || 0) / 100)})</span></td>
          <td><span class="pill ${p.status === 'paid' ? 'ok' : (p.status === 'failed' ? 'bad' : '')}">${esc(p.status)}</span></td>
          <td>
            ${p.status === 'created' ? `<button class="small" onclick="api('/api/admin/payments/${esc(p.id)}/settle',{method:'POST',body:JSON.stringify({method:'manual_upi'})}).then(()=>{toast('Payment settled');loadSaSubscriptions();})">Mark Paid</button>` : ''}
            ${p.status === 'paid' ? `<button class="small danger" onclick="api('/api/admin/payments/${esc(p.id)}/refund',{method:'POST',body:JSON.stringify({reason:'Admin refund'})}).then(()=>{toast('Refund recorded');loadSaSubscriptions();})">Refund</button>` : ''}
          </td>
        </tr>
      `).join('')}</tbody></table>
    ` : '<div class="empty-state">No payments recorded yet.</div>';
  }
}

async function saveSaPlan(planId) {
  await api(`/api/admin/plans/${planId}`, {
    method: 'PATCH',
    body: JSON.stringify({
      monthlyPricePaise: Math.round(Number(document.getElementById('plM_' + planId).value || 0) * 100),
      setupFeePaise: Math.round(Number(document.getElementById('plS_' + planId).value || 0) * 100),
      conversationLimit: Number(document.getElementById('plC_' + planId).value || 500),
      maxWorkflows: Number(document.getElementById('plW_' + planId).value || 3),
      maxStaffAccounts: Number(document.getElementById('plT_' + planId).value || 1)
    })
  });
  toast(`Plan ${planId} updated`);
  await loadSaSubscriptions();
}

async function saveSaBillingSettings() {
  const payload = {
    trialDays: Number(document.getElementById('saBilTrialDays').value || 7),
    graceDays: Number(document.getElementById('saBilGraceDays').value || 3),
    trialConversationLimit: Number(document.getElementById('saBilTrialConv').value || 200),
    taxRatePercent: Number(document.getElementById('saBilTaxPct').value || 0),
    razorpayKeyId: document.getElementById('saBilRzpKeyId').value.trim()
  };
  const s1 = document.getElementById('saBilRzpSecret').value.trim();
  const s2 = document.getElementById('saBilRzpWhSecret').value.trim();
  if (s1) payload.razorpayKeySecret = s1;
  if (s2) payload.razorpayWebhookSecret = s2;
  await api('/api/admin/billing/settings', { method: 'PUT', body: JSON.stringify(payload) });
  toast('Billing & Razorpay settings saved');
  await loadSaSubscriptions();
}

async function loadBillingSection() {
  const [plansRes, subRes, histRes, invRes] = await Promise.all([
    api('/api/plans'),
    api('/api/subscription'),
    api('/api/billing/history'),
    api('/api/billing/invoices')
  ]);
  const s = subRes.subscription;
  const ent = subRes.entitlements || {};
  const u = subRes.usage || {};
  const pct = Number(u.percentUsed || 0);

  document.getElementById('bizSubStatusBody').innerHTML = `
    <div class="item"><strong>Plan:</strong> ${esc(ent.planName || 'Starter')} <span class="pill ${ent.automationAllowed ? 'ok' : 'bad'}">${esc(ent.subscriptionStatus || 'active')}</span></div>
    <div class="item"><strong>Setup Fee:</strong> ${s?.setup_fee_paid ? '✅ Paid (one-time)' : (s?.setup_fee_waived ? 'Waived' : 'Due on first paid checkout')}</div>
    <div class="item"><strong>Period Ends:</strong> ${s?.current_period_end ? new Date(s.current_period_end).toLocaleDateString() : '—'} ${s?.trial_ends_at && s.status === 'trialing' ? `(Trial ends ${new Date(s.trial_ends_at).toLocaleDateString()})` : ''}</div>
    <div class="btn-row">
      ${(!s || (!s.trial_started_at && s.status !== 'active')) ? `<button onclick="startBizFreeTrial()">Start 7-Day Free Trial (Growth)</button>` : ''}
      ${(s && ['trialing','active'].includes(s.status) && !s.cancel_at_period_end) ? `<button class="small danger" onclick="confirmAction('Cancel subscription at period end?',()=>api('/api/subscription/cancel',{method:'POST',body:'{}'}).then(()=>loadBillingSection()))">Cancel Subscription</button>` : ''}
    </div>
  `;

  document.getElementById('bizUsageBody').innerHTML = `
    <div class="item">
      <div style="display:flex;justify-content:space-between"><strong>Automated Conversations (24h window)</strong><span>${u.conversationsUsed || 0} / ${u.conversationLimit || 500} (${pct}%)</span></div>
      <div style="background:var(--bm-bg-elev);height:12px;border-radius:999px;overflow:hidden;margin-top:8px">
        <div style="width:${pct}%;height:100%;background:${pct >= 100 ? '#ef4444' : (pct >= 80 ? '#f59e0b' : '#22c55e')}"></div>
      </div>
      ${pct >= 100 ? '<div class="muted" style="color:#ef4444;margin-top:8px">Limit reached — automated replies paused. Human inbox remains OPEN.</div>' : (pct >= 80 ? '<div class="muted" style="color:#f59e0b;margin-top:8px">Warning: 80%+ monthly quota used. Consider upgrading.</div>' : '<div class="muted" style="margin-top:8px">Staff &amp; human replies never consume automation quota.</div>')}
    </div>
  `;

  document.getElementById('bizPlansGrid').innerHTML = (plansRes.plans || []).map(p => `
    <div class="card span3" style="border:1px solid ${ent.planId === p.id ? 'var(--bm-primary)' : 'var(--bm-border)'}">
      <h3 style="margin:0">${esc(p.name)}</h3>
      <div style="font-size:24px;font-weight:800;margin:6px 0">${p.is_custom ? 'Custom' : esc(p.monthlyPriceInr + '/mo')}</div>
      <div class="muted" style="font-size:12px;margin-bottom:8px">${p.is_custom ? 'Contact ReplySetu' : `One-time Setup: ${esc(p.setupFeeInr)}`}</div>
      <ul style="padding-left:16px;font-size:12px;line-height:1.6;margin:0 0 12px">
        <li>Baileys QR <strong>+</strong> Cloud API</li>
        <li>${p.conversation_limit.toLocaleString()} conversations/mo</li>
        <li>${p.max_workflows} workflows · ${p.max_staff_accounts} staff</li>
      </ul>
      ${p.is_custom
        ? '<span class="pill blue">Contact Sales</span>'
        : `<button class="small" style="width:100%" onclick="startPlanCheckout('${esc(p.id)}')">${ent.planId === p.id && s?.status === 'active' ? 'Renew Plan' : 'Select ' + esc(p.name)}</button>`}
    </div>
  `).join('');

  document.getElementById('bizPaymentsList').innerHTML = (histRes.payments || []).map(p => `
    <div class="item"><div class="item-head"><strong>${esc(p.plan_id)} (${esc(p.billing_cycle)})</strong><span class="pill ${p.status === 'paid' ? 'ok' : ''}">${esc(p.status)}</span></div><div class="muted">₹${Math.round(Number(p.total_paise || 0) / 100)} · ${new Date(p.created_at).toLocaleDateString()}</div></div>
  `).join('') || '<div class="empty-state">No payments yet.</div>';

  document.getElementById('bizInvoicesList').innerHTML = (invRes.invoices || []).map(inv => `
    <div class="item"><div class="item-head"><strong>${esc(inv.invoice_number)}</strong><a class="small outline" href="/api/billing/invoices/${esc(inv.id)}/download" target="_blank">Download</a></div><div class="muted">₹${Math.round(Number(inv.total_paise || 0) / 100)} · ${new Date(inv.issued_at).toLocaleDateString()}</div></div>
  `).join('') || '<div class="empty-state">No invoices generated yet.</div>';
}

async function startBizFreeTrial() {
  try {
    await api('/api/trial/start', { method: 'POST', body: '{}' });
    toast('7-day free trial (Growth features) activated!');
    await loadBillingSection();
  } catch (err) { toast(err.message, true); }
}

async function startPlanCheckout(planId) {
  try {
    const billingCycle = document.getElementById('bizBillCycle')?.value || 'monthly';
    const couponCode = document.getElementById('bizCouponCode')?.value?.trim() || '';
    const r = await api('/api/checkout', {
      method: 'POST',
      body: JSON.stringify({ planId, billingCycle, couponCode })
    });
    const out = document.getElementById('bizCheckoutOut');
    if (out) {
      out.classList.remove('hidden');
      out.textContent = `Order Created: ${r.gateway.orderId}\nPlan: ${r.breakdown.formatted.subscription} | Setup Fee: ${r.breakdown.formatted.setupFee} | Discount: -${r.breakdown.formatted.discount} | Tax: ${r.breakdown.formatted.tax}\nTotal Payable: ${r.breakdown.formatted.total}\nGateway Mode: ${r.gateway.mode} (Subscription activates only after signed webhook or verified settlement.)`;
    }
    toast('Checkout order prepared');
    await loadBillingSection();
  } catch (err) { toast(err.message, true); }
}

async function selectWaProvider(provider) {
  try {
    await api('/api/whatsapp/connect', {
      method: 'POST',
      body: JSON.stringify({ provider, authorizeSwitch: true, acknowledgeBaileysRisk: provider === 'baileys' })
    });
    toast(`Switched active WhatsApp provider to ${provider}`);
    await loadWhatsAppSection();
  } catch (err) { toast(err.message, true); }
}

async function connectCloudApi() {
  try {
    await api('/api/whatsapp/connect', {
      method: 'POST',
      body: JSON.stringify({
        provider: 'cloud_api',
        authorizeSwitch: true,
        config: {
          phoneNumberId: document.getElementById('waCloudPhoneId').value.trim(),
          wabaId: document.getElementById('waCloudWabaId').value.trim(),
          accessToken: document.getElementById('waCloudToken').value.trim(),
          verifyToken: document.getElementById('waCloudVerifyTok').value.trim()
        }
      })
    });
    document.getElementById('waCloudToken').value = '';
    toast('Official Meta Cloud API connected (credentials encrypted)');
    await loadWhatsAppSection();
  } catch (err) { toast(err.message, true); }
}

async function testCloudApi() {
  try {
    const r = await api('/api/whatsapp/cloud/test', {
      method: 'POST',
      body: JSON.stringify({
        phoneNumberId: document.getElementById('waCloudPhoneId')?.value?.trim() || '',
        accessToken: document.getElementById('waCloudToken')?.value?.trim() || ''
      })
    });
    toast(r.message || 'Meta Cloud API connection verified!');
  } catch (err) { toast(err.message, true); }
}

async function loadSaModules() {
  const bRes = await api('/api/superadmin/businesses');
  state.saBusinessesCache = bRes.businesses || [];
  state.saAllModulesMeta = bRes.availableModules || [];
  const sel = document.getElementById('saModBizSelect');
  const prev = sel.value || state.tenantId;
  sel.innerHTML = state.saBusinessesCache.map(b => `<option value="${esc(b.id)}">${esc(b.name)} (${esc(b.business_type)})</option>`).join('');
  if (prev && state.saBusinessesCache.some(b => b.id === prev)) sel.value = prev;
  loadSaModulesForSelected();
}

function loadSaModulesForSelected() {
  const bizId = document.getElementById('saModBizSelect').value;
  const biz = (state.saBusinessesCache || []).find(b => b.id === bizId);
  const grid = document.getElementById('saModulesGrid');
  if (!biz) {
    grid.innerHTML = '<div class="empty-state">Select a business to configure enabled SaaS modules.</div>';
    return;
  }
  grid.innerHTML = (state.saAllModulesMeta || []).map(m => `
    <label class="theme-card" style="display:flex;align-items:flex-start;gap:10px;margin:0">
      <input type="checkbox" ${biz.modules?.[m.key] ? 'checked' : ''} onchange="saToggleModule('${esc(biz.id)}','${esc(m.key)}',this.checked)" />
      <div>
        <strong style="font-size:13px">${esc(m.name)}</strong>
        <div class="muted" style="margin-top:4px">${esc(m.description)}</div>
      </div>
    </label>
  `).join('');
}

async function saToggleModule(bizId, modKey, enabled) {
  await api(`/api/superadmin/businesses/${bizId}/modules`, {
    method: 'PUT',
    body: JSON.stringify({ modules: { [modKey]: enabled } })
  });
  const biz = (state.saBusinessesCache || []).find(b => b.id === bizId);
  if (biz) biz.modules[modKey] = enabled;
  toast(`Module ${modKey} ${enabled ? 'enabled' : 'disabled'} (existing data preserved)`);
}

async function loadSaThemes() {
  const themeData = await api('/api/superadmin/themes');
  state.saThemes = themeData.themes || [];
  state.saEnabledThemes = { ...(themeData.enabledThemes || {}) };
  state.saCategoryMap = { ...(themeData.defaultThemeByCategory || {}) };
  document.getElementById('saDefaultThemeMode').value = themeData.defaultMode || 'light';

  document.getElementById('saThemesGrid').innerHTML = state.saThemes.map(t => {
    const p = t.light || t.dark;
    const enabled = state.saEnabledThemes[t.id] !== false;
    return `
      <div class="theme-card">
        <div class="item-head">
          <strong style="font-size:13px">${esc(t.name)}</strong>
          <label style="margin:0;font-size:11px"><input type="checkbox" ${enabled ? 'checked' : ''} onchange="state.saEnabledThemes['${esc(t.id)}']=this.checked" /> Enabled</label>
        </div>
        <div class="swatch-row">
          <span class="swatch" style="background:${esc(p.primary)}" title="Primary"></span>
          <span class="swatch" style="background:${esc(p.secondary)}" title="Secondary"></span>
          <span class="swatch" style="background:${esc(p.accent)}" title="Accent"></span>
          <span class="swatch" style="background:${esc(p.bg)}" title="Background"></span>
          <span class="swatch" style="background:${esc(p.sidebarBg)}" title="Sidebar"></span>
        </div>
        <div class="muted" style="margin-bottom:8px">${esc(t.description)}</div>
        <button class="small outline" type="button" onclick="saPreviewTheme('${esc(t.id)}')">Preview Theme</button>
      </div>
    `;
  }).join('');

  const categories = state.categories?.length ? state.categories : [
    { key: 'restaurant', label: 'Restaurant / Cafe' },
    { key: 'doctor', label: 'Dental Clinic' },
    { key: 'medical_clinic', label: 'Medical Clinic' },
    { key: 'salon', label: 'Salon / Beauty' },
    { key: 'realestate', label: 'Real Estate' },
    { key: 'tutor', label: 'Coaching / Education' },
    { key: 'ecommerce', label: 'E-commerce' },
    { key: 'freelancer', label: 'Other Services' }
  ];
  document.getElementById('saCategoryThemeMap').innerHTML = categories.map(cat => `
    <div class="item" style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:8px 12px">
      <strong style="font-size:12px">${esc(cat.label)}</strong>
      <select style="width:auto;margin:0;padding:5px 8px" onchange="state.saCategoryMap['${esc(cat.key)}']=this.value">
        ${state.saThemes.map(t => `<option value="${esc(t.id)}" ${state.saCategoryMap[cat.key] === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
      </select>
    </div>
  `).join('');
}

function saPreviewTheme(themeId) {
  const t = state.saThemes.find(x => x.id === themeId);
  if (!t) return;
  applyThemeTokens({ themeId, mode: 'light', displayName: 'Preview: ' + t.name, logoUrl: '', customColors: {}, theme: t }, 'light', false);
  toast('Previewing ' + t.name + ' (refresh or navigate to restore)');
}

async function saSaveThemeConfig() {
  const res = await api('/api/superadmin/themes', {
    method: 'PUT',
    body: JSON.stringify({
      enabledThemes: state.saEnabledThemes,
      defaultThemeByCategory: state.saCategoryMap,
      defaultMode: document.getElementById('saDefaultThemeMode').value
    })
  });
  state.saThemes = res.themes || state.saThemes;
  toast('Platform theme governance rules saved');
}

async function loadSaAnalytics() {
  const r = await api('/api/superadmin/analytics');
  const a = r.analytics || {};
  document.getElementById('saPlatformTrendChart').innerHTML = renderTrendSvg(a.dailyMessages || []);
  document.getElementById('saCategoryBreakdown').innerHTML = Object.entries(a.byCategory || {}).map(([k, v]) => `
    <div class="item" style="display:flex;justify-content:space-between"><strong>${esc(k)}</strong><span class="pill">${v} businesses</span></div>
  `).join('') || '<div class="empty-state">No businesses yet.</div>';
  document.getElementById('saTopBusinessesTable').innerHTML = `
    <table><thead><tr><th>Business</th><th>Category</th><th>Status</th><th>Messages</th><th>Orders</th><th>Appointments</th></tr></thead>
    <tbody>${(a.topBusinesses || []).map(b => `<tr><td><strong>${esc(b.name)}</strong></td><td>${esc(b.business_type)}</td><td><span class="pill ${esc(b.status)}">${esc(b.status)}</span></td><td>${b.messages}</td><td>${b.orders}</td><td>${b.appointments}</td></tr>`).join('')}</tbody></table>
  `;
}

async function loadSaAuditLogs() {
  const bizSel = document.getElementById('saAuditBizFilter');
  if (bizSel && bizSel.options.length <= 1) {
    const bRes = await api('/api/superadmin/businesses?status=all');
    bizSel.innerHTML = `<option value="">All Businesses</option>` + (bRes.businesses || []).map(b => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
  }
  const params = new URLSearchParams({
    businessId: document.getElementById('saAuditBizFilter')?.value || '',
    action: document.getElementById('saAuditActionFilter')?.value?.trim() || '',
    actor: document.getElementById('saAuditActorFilter')?.value?.trim() || '',
    limit: '150'
  });
  const r = await api('/api/superadmin/audit-logs?' + params.toString());
  const logs = r.logs || [];
  document.getElementById('saAuditLogsWrap').innerHTML = logs.length ? `
    <table><thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Target Business</th><th>Resource</th><th>Metadata</th></tr></thead>
    <tbody>${logs.map(l => `
      <tr>
        <td class="muted">${new Date(l.created_at).toLocaleString()}</td>
        <td>${esc(l.user_email || '-')} <div class="muted">${esc(l.user_role || '')}</div></td>
        <td><strong>${esc(l.action)}</strong></td>
        <td>${esc(l.business_name || l.business_id || 'Platform')}</td>
        <td class="muted">${esc(l.resource_type)} ${esc(l.resource_id)}</td>
        <td class="muted">${esc(JSON.stringify(l.details || {}))}</td>
      </tr>
    `).join('')}</tbody></table>
  ` : '<div class="empty-state">No audit logs match filters.</div>';
}

async function loadSaSettings() {
  const cfgRes = await api('/api/superadmin/config');
  const cfg = cfgRes.config || {};
  state.saPlatformConfig = cfg;
  state.saCustomCategories = Array.isArray(cfg.customCategories) ? [...cfg.customCategories] : [];
  document.getElementById('saCfgSelfSignup').checked = cfg.allowSelfSignup !== false;
  document.getElementById('saCfgDefaultPlan').value = cfg.defaultPlan || 'starter';
  if (document.getElementById('saCfgGoogleClientId')) {
    document.getElementById('saCfgGoogleClientId').value = cfg.googleClientId || '';
  }
  const gBadge = document.getElementById('saGoogleSecretBadge');
  if (gBadge) {
    gBadge.textContent = cfg.googleClientSecretSet ? 'Configured' : 'Not Set';
    gBadge.className = 'pill ' + (cfg.googleClientSecretSet ? 'ok' : '');
  }
  if (document.getElementById('saCfgGoogleClientSecret')) {
    document.getElementById('saCfgGoogleClientSecret').value = '';
  }
  if (document.getElementById('saCfgSmtpHost')) {
    document.getElementById('saCfgSmtpHost').value = cfg.smtpHost || '';
    document.getElementById('saCfgSmtpPort').value = cfg.smtpPort || 587;
    document.getElementById('saCfgSmtpUser').value = cfg.smtpUser || '';
    document.getElementById('saCfgSmtpPass').value = '';
    document.getElementById('saCfgSmtpFrom').value = cfg.smtpFrom || '';
  }
  if (document.getElementById('saCfgBrevoApiKey')) document.getElementById('saCfgBrevoApiKey').value = '';
  if (document.getElementById('saCfgResendApiKey')) document.getElementById('saCfgResendApiKey').value = '';
  const bBadge = document.getElementById('saBrevoBadge');
  if (bBadge) { bBadge.textContent = cfg.brevoApiKeySet ? 'Configured' : 'Not Set'; bBadge.className = 'pill ' + (cfg.brevoApiKeySet ? 'ok' : ''); }
  const rBadge = document.getElementById('saResendBadge');
  if (rBadge) { rBadge.textContent = cfg.resendApiKeySet ? 'Configured' : 'Not Set'; rBadge.className = 'pill ' + (cfg.resendApiKeySet ? 'ok' : ''); }
  const smtpBadge = document.getElementById('saSmtpStatusBadge');
  if (smtpBadge) {
    smtpBadge.textContent = cfg.smtpConfigured ? 'Configured' : 'Not Configured';
    smtpBadge.className = 'pill ' + (cfg.smtpConfigured ? 'ok' : '');
  }
  const redirPrev = document.getElementById('saGoogleRedirectPreview');
  if (redirPrev) redirPrev.textContent = window.location.origin + '/api/auth/google/callback';
  const metaWebhookPrev = document.getElementById('saMetaWebhookPreview');
  if (metaWebhookPrev) metaWebhookPrev.textContent = window.location.origin + (cfg.metaWebhookUrlPath || '/api/webhooks/whatsapp');
  const waCloudWebhookPrev = document.getElementById('waCloudWebhookPreview');
  if (waCloudWebhookPrev) waCloudWebhookPrev.textContent = window.location.origin + '/api/webhooks/whatsapp';
  if (document.getElementById('saCfgMetaVerifyToken')) document.getElementById('saCfgMetaVerifyToken').value = '';
  if (document.getElementById('saCfgMetaAppSecret')) document.getElementById('saCfgMetaAppSecret').value = '';
  if (document.getElementById('saCfgMetaGraphVersion')) document.getElementById('saCfgMetaGraphVersion').value = cfg.metaGraphVersion || 'v21.0';
  const vBadge = document.getElementById('saVaultStatusBadge');
  if (vBadge) {
    vBadge.textContent = cfg.vaultDedicatedKeySet ? 'Dedicated Key' : 'JWT Fallback';
    vBadge.className = 'pill ' + (cfg.vaultDedicatedKeySet ? 'ok' : '');
  }
  const mvBadge = document.getElementById('saMetaVerifyBadge');
  if (mvBadge) {
    const src = cfg.metaVerifyTokenSource === 'env' ? ' (Env)' : (cfg.metaVerifyTokenSource === 'dashboard' ? ' (Dashboard)' : '');
    mvBadge.textContent = cfg.metaVerifyTokenSet ? `Configured${src}` : 'Not Set';
    mvBadge.className = 'pill ' + (cfg.metaVerifyTokenSet ? 'ok' : '');
  }
  const msBadge = document.getElementById('saMetaAppSecretBadge');
  if (msBadge) {
    const src = cfg.metaAppSecretSource === 'env' ? ' (Env)' : (cfg.metaAppSecretSource === 'dashboard' ? ' (Dashboard)' : '');
    msBadge.textContent = cfg.metaAppSecretSet ? `Configured${src}` : 'Not Set';
    msBadge.className = 'pill ' + (cfg.metaAppSecretSet ? 'ok' : '');
  }
  const mBadge = document.getElementById('saMetaStatusBadge');
  if (mBadge) { mBadge.textContent = cfg.metaConfigured ? 'Configured' : 'Not Configured'; mBadge.className = 'pill ' + (cfg.metaConfigured ? 'ok' : ''); }
  renderSaCustomCategories();
  await renderAccountSecurityBox('saSecurityBox');
}

async function saGenerateMetaToken() {
  try {
    const r = await api('/api/superadmin/config/generate-meta-token', { method: 'POST' });
    const inp = document.getElementById('saCfgMetaVerifyToken');
    if (inp && r.token) {
      inp.value = r.token;
      inp.type = 'text';
      copyTextValue(r.token, 'Generated & copied Verify Token — click Save Platform Settings!');
    }
  } catch (err) { toast(err.message, true); }
}

function copyTextValue(val, msg = 'Copied!') {
  if (!val) return;
  navigator.clipboard?.writeText(val).then(() => toast(msg)).catch(() => toast(val));
}

async function saClearSecret(which) {
  const payload = {};
  if (which === 'brevo') payload.clearBrevoKey = true;
  else if (which === 'resend') payload.clearResendKey = true;
  else if (which === 'google') payload.clearGoogleSecret = true;
  else if (which === 'smtp') payload.clearSmtpPass = true;
  else if (which === 'meta_verify') payload.clearMetaVerifyToken = true;
  else if (which === 'meta_secret') payload.clearMetaAppSecret = true;
  await api('/api/superadmin/config', { method: 'PUT', body: JSON.stringify(payload) });
  toast(`${which.toUpperCase()} secret cleared`);
  await loadSaSettings();
}

async function saSendTestEmail() {
  try {
    const to = document.getElementById('saTestEmailTo')?.value?.trim() || state.user?.email || '';
    const r = await api('/api/superadmin/config/test-email', {
      method: 'POST',
      body: JSON.stringify({ to })
    });
    toast(r.message || 'Test email sent!');
  } catch (err) {
    toast(err.message, true);
  }
}

function renderSaCustomCategories() {
  const box = document.getElementById('saCustomCategoriesList');
  if (!box) return;
  box.innerHTML = (state.saCustomCategories || []).map((c, idx) => `
    <div class="item" style="display:flex;justify-content:space-between;align-items:center">
      <span><strong>${esc(c.label)}</strong> <span class="muted">(${esc(c.key)})</span></span>
      <button class="small danger" type="button" onclick="state.saCustomCategories.splice(${idx},1);renderSaCustomCategories()">Remove</button>
    </div>
  `).join('') || '<div class="muted">Default 8 categories active (Dental Clinic, Medical Clinic, Restaurant, Salon, Real Estate, Coaching, E-commerce, Other Services).</div>';
}

function saAddCustomCategory() {
  const key = document.getElementById('saNewCatKey').value.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
  const label = document.getElementById('saNewCatLabel').value.trim();
  if (!key || !label) return toast('Category key and label required', true);
  if ((state.saCustomCategories || []).some(c => c.key === key)) return toast('Category key already exists', true);
  state.saCustomCategories.push({ key, label, preset: 'freelancer' });
  document.getElementById('saNewCatKey').value = '';
  document.getElementById('saNewCatLabel').value = '';
  renderSaCustomCategories();
}

async function saSavePlatformConfig() {
  const payload = {
    allowSelfSignup: document.getElementById('saCfgSelfSignup').checked,
    defaultPlan: document.getElementById('saCfgDefaultPlan').value,
    googleClientId: document.getElementById('saCfgGoogleClientId')?.value?.trim() || '',
    smtpHost: document.getElementById('saCfgSmtpHost')?.value?.trim() || '',
    smtpPort: Number(document.getElementById('saCfgSmtpPort')?.value || 587),
    smtpUser: document.getElementById('saCfgSmtpUser')?.value?.trim() || '',
    smtpFrom: document.getElementById('saCfgSmtpFrom')?.value?.trim() || '',
    customCategories: state.saCustomCategories || []
  };
  const gSec = document.getElementById('saCfgGoogleClientSecret')?.value?.trim() || '';
  if (gSec) payload.googleClientSecret = gSec;
  const sPass = document.getElementById('saCfgSmtpPass')?.value?.trim() || '';
  if (sPass) payload.smtpPass = sPass;
  const bKey = document.getElementById('saCfgBrevoApiKey')?.value?.trim() || '';
  if (bKey) payload.brevoApiKey = bKey;
  const rKey = document.getElementById('saCfgResendApiKey')?.value?.trim() || '';
  if (rKey) payload.resendApiKey = rKey;
  const mvTok = document.getElementById('saCfgMetaVerifyToken')?.value?.trim() || '';
  if (mvTok) payload.metaVerifyToken = mvTok;
  const mSec = document.getElementById('saCfgMetaAppSecret')?.value?.trim() || '';
  if (mSec) payload.metaAppSecret = mSec;
  const mVer = document.getElementById('saCfgMetaGraphVersion')?.value?.trim() || '';
  if (mVer) payload.metaGraphVersion = mVer;

  await api('/api/superadmin/config', {
    method: 'PUT',
    body: JSON.stringify(payload)
  });
  toast('Platform, Google OAuth & SMTP settings saved');
  await loadSaSettings();
}

// === CONTROLLED ADMINISTRATIVE BUSINESS ACCESS (PART 12) ===
async function startAdminAccessSession(bizId) {
  const r = await api(`/api/superadmin/businesses/${bizId}/access`, {
    method: 'POST',
    body: JSON.stringify({ reason: 'Super Admin dashboard troubleshooting', durationMinutes: 30 })
  });
  state.adminAccessSessionId = r.session.id;
  state.adminAccessSession = r.session;
  state.tenantId = r.session.business_id;
  localStorage.setItem('bm_admin_access_id', r.session.id);
  localStorage.setItem('bm_tenant_id', r.session.business_id);
  localStorage.setItem('bm_section', 'overview');
  updateAdminAccessBanner();
  await bootAuthenticatedApp();
  toast(`Entered audited access session for ${r.session.businessName}`);
}

async function endAdminAccessSession() {
  await api('/api/superadmin/access/end', {
    method: 'POST',
    body: JSON.stringify({ sessionId: state.adminAccessSessionId || null })
  }).catch(() => {});
  state.adminAccessSessionId = '';
  state.adminAccessSession = null;
  localStorage.removeItem('bm_admin_access_id');
  updateAdminAccessBanner();
  navigate('sa-overview');
  toast('Administrative business access ended and audited');
}

// === ACCOUNT SECURITY, SESSIONS & TOTP MFA ===
async function renderAccountSecurityBox(targetId) {
  const box = document.getElementById(targetId);
  if (!box) return;
  const sRes = await api('/api/auth/sessions').catch(() => ({ sessions: [] }));
  const mfaOn = !!state.user?.mfaEnabled;
  const gLinked = !!state.user?.googleLinked;
  box.innerHTML = `
    <div class="item">
      <strong>Profile &amp; WhatsApp OTP Number</strong>
      <label>Full Name</label><input id="${targetId}_profName" value="${esc(state.user?.name || '')}" />
      <label>Mobile Number (for WhatsApp OTP Login)</label><input id="${targetId}_profPhone" value="${esc(state.user?.phone || '')}" placeholder="e.g. 919876543210" />
      <button class="small" type="button" onclick="saveOwnProfile('${targetId}')">Save Profile &amp; OTP Number</button>
    </div>
    <div class="item">
      <div class="item-head">
        <div><strong>Google Sign-In Connection</strong><div class="muted">Status: ${gLinked ? 'Connected to Google' : 'Not Connected'}</div></div>
        ${gLinked ? `<button class="small danger" type="button" onclick="unlinkOwnGoogle('${targetId}')">Disconnect Google</button>` : `<span class="pill">${state.authProviders?.googleEnabled ? 'Ready on Sign-In' : 'Set GOOGLE_CLIENT_ID to enable'}</span>`}
      </div>
    </div>
    ${['super_admin', 'business_admin'].includes(state.user?.role) ? `
    <div class="item">
      <strong>Change Account Password</strong>
      <label>Current Password</label><input id="${targetId}_curPw" type="password" />
      <label>New Password (min 8 chars)</label><input id="${targetId}_newPw" type="password" />
      <button class="small" type="button" onclick="changeOwnPassword('${targetId}')">Update Password</button>
    </div>` : `
    <div class="item">
      <strong>Password Management</strong>
      <div class="muted">Password edits are restricted to the Business Owner or Super Admin. Contact your administrator to reset your password.</div>
    </div>`}
    <div class="item">
      <div class="item-head">
        <div><strong>Multi-Factor Authentication (TOTP Authenticator)</strong><div class="muted">Status: ${mfaOn ? 'Enabled' : 'Disabled'}</div></div>
        ${mfaOn
          ? `<button class="small danger" type="button" onclick="disableOwnMfa()">Disable MFA</button>`
          : `<button class="small outline" type="button" onclick="startMfaSetupModal()">Enable Authenticator MFA</button>`}
      </div>
    </div>
    <div class="item">
      <div class="item-head">
        <div><strong>Active Login Sessions (${(sRes.sessions || []).filter(s => !s.revoked_at).length})</strong></div>
        <button class="small danger" type="button" onclick="revokeAllOwnSessions()">Revoke All Sessions</button>
      </div>
    </div>
  `;
}

async function saveOwnProfile(prefix) {
  try {
    const name = document.getElementById(`${prefix}_profName`)?.value?.trim() || '';
    const phone = document.getElementById(`${prefix}_profPhone`)?.value?.trim() || '';
    const r = await api('/api/auth/profile', {
      method: 'PUT',
      body: JSON.stringify({ name, phone })
    });
    if (state.user) {
      state.user.name = r.name;
      state.user.phone = r.phone;
    }
    const nameEl = document.getElementById('userSummaryName');
    if (nameEl) nameEl.textContent = r.name || state.user?.email || '-';
    toast('Profile & OTP mobile number updated');
  } catch (err) { toast(err.message, true); }
}

async function unlinkOwnGoogle(prefix) {
  try {
    await api('/api/auth/google/unlink', { method: 'POST', body: '{}' });
    if (state.user) state.user.googleLinked = false;
    await renderAccountSecurityBox(prefix);
    toast('Google account disconnected');
  } catch (err) { toast(err.message, true); }
}

async function changeOwnPassword(prefix) {
  try {
    await api('/api/auth/password', {
      method: 'PUT',
      body: JSON.stringify({
        currentPassword: document.getElementById(`${prefix}_curPw`).value,
        newPassword: document.getElementById(`${prefix}_newPw`).value
      })
    });
    document.getElementById(`${prefix}_curPw`).value = '';
    document.getElementById(`${prefix}_newPw`).value = '';
    toast('Password updated');
  } catch (err) { toast(err.message, true); }
}

async function revokeAllOwnSessions() {
  await api('/api/auth/sessions/revoke-all', { method: 'POST', body: '{}' });
  toast('All sessions revoked. Please sign in again.');
  await logoutAuth();
}

async function startMfaSetupModal() {
  const r = await api('/api/auth/mfa/setup', { method: 'POST', body: '{}' });
  const bd = document.getElementById('modalBackdrop');
  const card = document.getElementById('modalCard');
  card.className = 'modal-card';
  card.innerHTML = `
    <h2>Enable Authenticator MFA</h2>
    <p class="muted">Add this secret key to Google Authenticator, Authy, or 1Password, then enter the 6-digit code below.</p>
    <div class="item"><strong>Secret Key:</strong> <pre class="out" style="margin-top:6px">${esc(r.secret)}</pre></div>
    <label>6-Digit Verification Code</label><input id="mfaEnableCode" inputmode="numeric" maxlength="6" placeholder="123456" />
    <div class="btn-row" style="justify-content:flex-end;margin-top:12px">
      <button class="secondary" onclick="closeModal()">Cancel</button>
      <button onclick="confirmEnableMfa()">Verify &amp; Enable</button>
    </div>
  `;
  bd.classList.remove('hidden');
}

async function confirmEnableMfa() {
  try {
    await api('/api/auth/mfa/enable', {
      method: 'POST',
      body: JSON.stringify({ code: document.getElementById('mfaEnableCode').value.trim() })
    });
    state.user.mfaEnabled = true;
    closeModal();
    toast('MFA enabled for your account');
    refreshCurrentSection();
  } catch (err) { toast(err.message, true); }
}

function disableOwnMfa() {
  const bd = document.getElementById('modalBackdrop');
  const card = document.getElementById('modalCard');
  card.className = 'modal-card';
  card.innerHTML = `
    <h2>Disable MFA</h2>
    <label>Confirm Current Password</label><input id="mfaDisablePw" type="password" />
    <div class="btn-row" style="justify-content:flex-end;margin-top:12px">
      <button class="secondary" onclick="closeModal()">Cancel</button>
      <button class="danger" onclick="api('/api/auth/mfa/disable',{method:'POST',body:JSON.stringify({password:document.getElementById('mfaDisablePw').value})}).then(()=>{state.user.mfaEnabled=false;closeModal();toast('MFA disabled');refreshCurrentSection();}).catch(e=>toast(e.message,true))">Disable MFA</button>
    </div>
  `;
  bd.classList.remove('hidden');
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
      <rect x="${x}" y="${y}" width="${barW}" height="${bh}" rx="4" fill="var(--bm-primary)" opacity="0.88" />
      <text x="${x + barW / 2}" y="${h - 8}" text-anchor="middle" fill="var(--bm-text-muted)" font-size="10">${d.date.slice(5)}</text>
      <text x="${x + barW / 2}" y="${Math.max(12, y - 4)}" text-anchor="middle" fill="var(--bm-text)" font-size="10">${total}</text>
    `;
  }).join('');
  return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto">${bars}</svg>`;
}

function renderIndustryOverviewKpis(a, bizType) {
  if (bizType === 'restaurant') {
    return `
      <div class="card span3"><div class="kpi-label">Today's Orders</div><div class="kpi-value">${a.todayOrders || 0}</div><div class="kpi-foot">${a.orders || 0} total orders</div></div>
      <div class="card span3"><div class="kpi-label">Pending Orders</div><div class="kpi-value">${a.pendingOrders || 0}</div><div class="kpi-foot">${a.acceptedOrders || 0} accepted · ${a.completedOrders || 0} completed</div></div>
      <div class="card span3"><div class="kpi-label">Verified Revenue</div><div class="kpi-value">₹${a.totalRevenue || 0}</div><div class="kpi-foot">From accepted &amp; completed orders</div></div>
      <div class="card span3"><div class="kpi-label">Menu &amp; Tables</div><div class="kpi-value">${a.products || 0}</div><div class="kpi-foot">${a.bookings || 0} table reservations</div></div>
    `;
  }
  if (['doctor', 'dental_clinic', 'medical_clinic', 'clinic', 'dental'].includes(bizType)) {
    return `
      <div class="card span3"><div class="kpi-label">Total Appointments</div><div class="kpi-value">${a.appointments || 0}</div><div class="kpi-foot">${a.confirmedAppointments || 0} confirmed</div></div>
      <div class="card span3"><div class="kpi-label">Pending Approval</div><div class="kpi-value">${a.pendingAppointments || 0}</div><div class="kpi-foot">Awaiting staff verification</div></div>
      <div class="card span3"><div class="kpi-label">Patients</div><div class="kpi-value">${a.contacts || 0}</div><div class="kpi-foot">${a.dueFollowUps || 0} due follow-ups</div></div>
      <div class="card span3"><div class="kpi-label">Messages</div><div class="kpi-value">${a.messages || 0}</div><div class="kpi-foot">${a.inbound || 0} in · ${a.outbound || 0} out</div></div>
    `;
  }
  if (bizType === 'salon') {
    return `
      <div class="card span3"><div class="kpi-label">Bookings</div><div class="kpi-value">${(a.bookings || 0) + (a.appointments || 0)}</div><div class="kpi-foot">${(a.pendingBookings || 0) + (a.pendingAppointments || 0)} pending</div></div>
      <div class="card span3"><div class="kpi-label">Salon Customers</div><div class="kpi-value">${a.contacts || 0}</div><div class="kpi-foot">${a.dueFollowUps || 0} follow-ups</div></div>
      <div class="card span3"><div class="kpi-label">Services</div><div class="kpi-value">${a.products || 0}</div><div class="kpi-foot">${a.faqs || 0} FAQs active</div></div>
      <div class="card span3"><div class="kpi-label">Messages</div><div class="kpi-value">${a.messages || 0}</div><div class="kpi-foot">${a.inbound || 0} in · ${a.outbound || 0} out</div></div>
    `;
  }
  if (bizType === 'ecommerce') {
    return `
      <div class="card span3"><div class="kpi-label">Orders</div><div class="kpi-value">${a.orders || 0}</div><div class="kpi-foot">${a.pendingOrders || 0} pending · ${a.completedOrders || 0} completed</div></div>
      <div class="card span3"><div class="kpi-label">Verified Sales</div><div class="kpi-value">₹${a.totalRevenue || 0}</div><div class="kpi-foot">${a.todayOrders || 0} orders today</div></div>
      <div class="card span3"><div class="kpi-label">Catalog Products</div><div class="kpi-value">${a.products || 0}</div><div class="kpi-foot">${a.contacts || 0} customers</div></div>
      <div class="card span3"><div class="kpi-label">Messages</div><div class="kpi-value">${a.messages || 0}</div><div class="kpi-foot">${a.inbound || 0} in · ${a.outbound || 0} out</div></div>
    `;
  }
  return `
    <div class="card span3"><div class="kpi-label">Total Contacts / Leads</div><div class="kpi-value">${a.contacts}</div><div class="kpi-foot">CRM records</div></div>
    <div class="card span3"><div class="kpi-label">Messages</div><div class="kpi-value">${a.messages}</div><div class="kpi-foot">${a.inbound} inbound · ${a.outbound} outbound</div></div>
    <div class="card span3"><div class="kpi-label">Pending Approvals</div><div class="kpi-value">${(a.pendingAppointments || 0) + (a.pendingOrders || 0) + (a.pendingBookings || 0)}</div><div class="kpi-foot">${a.pendingAppointments || 0} apt · ${a.pendingOrders || 0} ord · ${a.pendingBookings || 0} bkg</div></div>
    <div class="card span3"><div class="kpi-label">Due Follow-ups</div><div class="kpi-value">${a.dueFollowUps}</div><div class="kpi-foot">Requires staff attention</div></div>
  `;
}

async function loadOverview() {
  const [anaRes, stRes, connRes, msgRes, aptRes, ordRes] = await Promise.all([
    api('/api/analytics'),
    api('/api/status'),
    api('/api/whatsapp/connections').catch(() => null),
    api('/api/messages'),
    api('/api/appointments?status=pending').catch(() => ({ appointments: [] })),
    api('/api/orders?status=pending').catch(() => ({ orders: [] }))
  ]);

  const a = anaRes.analytics;
  const bizType = state.business?.businessType || 'freelancer';
  const ovTitle = document.getElementById('overviewTitle');
  const ovSub = document.getElementById('overviewSub');
  if (ovTitle) ovTitle.textContent = `${state.theme?.displayName || state.business?.name || 'Workspace'} Overview`;
  if (ovSub) ovSub.textContent = `Tailored ${bizType} operations, WhatsApp automation, and staff approval queue.`;

  const kpiGrid = document.getElementById('overviewKpiGrid');
  if (kpiGrid) kpiGrid.innerHTML = renderIndustryOverviewKpis(a, bizType);

  const cloudConn = connRes?.connections?.find(c => c.provider === 'cloud_api') || null;
  const ovText = (connRes?.primaryProvider === 'cloud_api' && cloudConn?.connection === 'connected')
    ? `Connection: Official Cloud API Connected ✓${cloudConn.phoneNumber ? ' (' + cloudConn.phoneNumber + ')' : ''}`
    : `Connection: ${stRes.connection}${stRes.phoneNumber ? ' (' + stRes.phoneNumber + ')' : ''}`;
  document.getElementById('ovWaStatusText').textContent = ovText;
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
  const [st, qrRes, connRes] = await Promise.all([
    api('/api/status'),
    api('/api/qr'),
    api('/api/whatsapp/connections').catch(() => null)
  ]);

  const cloud = connRes?.connections?.find(c => c.provider === 'cloud_api') || null;
  const primaryProvider = connRes?.primaryProvider || 'baileys';

  const webhookPrev = document.getElementById('waCloudWebhookPreview');
  if (webhookPrev) webhookPrev.textContent = window.location.origin + '/api/webhooks/whatsapp';

  const tokBadge = document.getElementById('waCloudTokBadge');
  if (tokBadge && cloud) {
    if (cloud.connection === 'connected' && cloud.accessTokenSet) {
      tokBadge.textContent = 'Connected ✓';
      tokBadge.className = 'pill ok';
    } else if (cloud.accessTokenSet) {
      tokBadge.textContent = 'Configured ✓';
      tokBadge.className = 'pill ok';
    } else {
      tokBadge.textContent = 'Not Set';
      tokBadge.className = 'pill';
    }
  }

  const cloudStatusBadge = document.getElementById('waCloudStatusBadge');
  if (cloudStatusBadge && cloud) {
    if (cloud.connection === 'connected') {
      cloudStatusBadge.textContent = primaryProvider === 'cloud_api' ? '✓ Connected (Primary)' : '✓ Connected';
      cloudStatusBadge.className = 'pill ok';
    } else if (cloud.lastError) {
      cloudStatusBadge.textContent = 'Error';
      cloudStatusBadge.className = 'pill danger';
    } else {
      cloudStatusBadge.textContent = 'Meta Official';
      cloudStatusBadge.className = 'pill ok';
    }
  }

  const phoneInp = document.getElementById('waCloudPhoneId');
  const wabaInp = document.getElementById('waCloudWabaId');
  if (phoneInp && !phoneInp.value && cloud?.phoneNumberId) phoneInp.value = cloud.phoneNumberId;
  if (wabaInp && !wabaInp.value && cloud?.wabaId) wabaInp.value = cloud.wabaId;

  const topWa = document.getElementById('topWaBadge');
  if (topWa) {
    if (primaryProvider === 'cloud_api' && cloud?.connection === 'connected') {
      topWa.textContent = `WA: Cloud API Connected ✓`;
      topWa.className = 'pill ok';
    } else {
      topWa.textContent = `WA: ${st.connection || 'disconnected'}`;
      topWa.className = 'pill ' + (st.connection === 'open' ? 'ok' : '');
    }
  }

  document.getElementById('waConnDetails').innerHTML = `
    <div class="item"><strong>Active Provider:</strong> <span class="pill ok">${esc(primaryProvider === 'cloud_api' ? 'Official Cloud API' : 'Baileys QR')}</span></div>
    <div class="item"><strong>Baileys Status:</strong> <span class="pill ${esc(st.connection)}">${esc(st.connection)}</span></div>
    <div class="item"><strong>Connected Number:</strong> ${esc((primaryProvider === 'cloud_api' && cloud?.phoneNumber) || st.phoneNumber || 'Not linked')}</div>
    <div class="item"><strong>Reconnect Attempts:</strong> ${st.reconnectAttempts || 0}</div>
    <div class="item"><strong>Last Error:</strong> ${esc((primaryProvider === 'cloud_api' && cloud?.lastError) || st.lastError || 'None')}</div>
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
        <input id="ordNote_${esc(o.id)}" value="${esc(o.staff_notes || '')}" placeholder="Internal staff note..." style="margin:0;padding:5px 8px;flex:1;min-width:120px" />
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
state.productsList = [];

function stockBadgeHtml(p) {
  const raw = p?.stock_qty;
  if (raw === null || raw === undefined || raw === '') {
    return '<span class="pill">Stock: Unlimited</span>';
  }
  const n = Number(raw);
  if (n <= 0) return '<span class="pill bad">Out of Stock (0)</span>';
  if (n <= 5) return `<span class="pill qr">Low Stock: ${n}</span>`;
  return `<span class="pill ok">In Stock: ${n}</span>`;
}

async function loadProductsAndExtractions() {
  const [pRes, eRes] = await Promise.all([api('/api/products'), api('/api/menu/pdf-extractions')]);
  state.productsList = pRes.products || [];
  document.getElementById('productsList').innerHTML = state.productsList.map(p => {
    const stockVal = p.stock_qty === null || p.stock_qty === undefined ? '' : String(p.stock_qty);
    const hasNumStock = stockVal !== '';
    const numStock = hasNumStock ? Number(stockVal) : null;
    return `
      <div class="item">
        <div class="item-head">
          <div>
            <strong>${esc(p.name)}</strong>
            ${p.price ? `<span class="pill">₹${esc(p.price)}</span>` : ''}
            ${p.category ? `<span class="pill blue">${esc(p.category)}</span>` : ''}
            ${p.veg_type && p.veg_type !== 'unknown' ? `<span class="pill ${p.veg_type === 'veg' ? 'ok' : 'bad'}">${esc(p.veg_type)}</span>` : ''}
            ${stockBadgeHtml(p)}
          </div>
          <div class="btn-row">
            <button type="button" class="small secondary" onclick="editProduct('${esc(p.id)}')">Edit</button>
            <button type="button" class="small danger" onclick="deleteProduct('${esc(p.id)}')">Delete</button>
          </div>
        </div>
        ${p.description ? `<div class="muted">${esc(p.description)}</div>` : ''}
        <div class="btn-row" style="margin-top:8px;align-items:center">
          <span class="muted" style="font-size:12px">Quick Stock:</span>
          ${hasNumStock ? `<button type="button" class="small secondary" onclick="updateProductStock('${esc(p.id)}', ${Math.max(0, numStock - 1)})">-1</button>` : ''}
          <input type="number" min="0" id="stk_${esc(p.id)}" value="${esc(stockVal)}" placeholder="Unlimited" style="width:96px;padding:5px 8px;margin:0" />
          <button type="button" class="small" onclick="saveQuickStock('${esc(p.id)}')">Save Stock</button>
          ${hasNumStock ? `<button type="button" class="small secondary" onclick="updateProductStock('${esc(p.id)}', ${numStock + 1})">+1</button>` : ''}
          ${hasNumStock ? `<button type="button" class="small secondary" onclick="updateProductStock('${esc(p.id)}', '')">Unlimited</button>` : ''}
        </div>
      </div>
    `;
  }).join('') || '<div class="empty-state">No menu items or products yet.</div>';

  const pendingExt = (eRes.extractions || []).find(x => x.status === 'pending_review');
  if (pendingExt) renderPdfReview(pendingExt);
}

async function updateProductStock(id, val) {
  const stockQty = val === '' || val === null || val === undefined ? '' : Number(val);
  await api('/api/products/' + encodeURIComponent(id) + '/stock', {
    method: 'PATCH',
    body: JSON.stringify({ stockQty })
  });
  toast(stockQty === '' ? 'Stock set to Unlimited' : `Stock updated to ${stockQty}`);
  await loadProductsAndExtractions();
}

async function saveQuickStock(id) {
  const el = document.getElementById('stk_' + id);
  if (!el) return;
  await updateProductStock(id, el.value.trim());
}

function editProduct(id) {
  const p = (state.productsList || []).find(x => x.id === id);
  if (!p) return;
  document.getElementById('prdId').value = p.id;
  document.getElementById('prdName').value = p.name || '';
  document.getElementById('prdCat').value = p.category || '';
  document.getElementById('prdPrice').value = p.price || '';
  document.getElementById('prdStock').value = p.stock_qty === null || p.stock_qty === undefined ? '' : String(p.stock_qty);
  document.getElementById('prdVeg').value = p.veg_type || 'unknown';
  document.getElementById('prdDesc').value = p.description || '';
  document.getElementById('prdAliases').value = Array.isArray(p.aliases) ? p.aliases.join(', ') : '';
  document.getElementById('prdOffer').value = p.special_offer || '';
  document.getElementById('prdAvail').checked = p.available !== false;
  document.getElementById('prdFormTitle').textContent = 'Update Menu Item';
  document.getElementById('prdCancelEditBtn')?.classList.remove('hidden');
  document.getElementById('prdName')?.focus();
}

function resetProductForm() {
  document.getElementById('prdId').value = '';
  document.getElementById('prdName').value = '';
  document.getElementById('prdCat').value = '';
  document.getElementById('prdPrice').value = '';
  document.getElementById('prdStock').value = '';
  document.getElementById('prdVeg').value = 'veg';
  document.getElementById('prdDesc').value = '';
  document.getElementById('prdAliases').value = '';
  document.getElementById('prdOffer').value = '';
  document.getElementById('prdAvail').checked = true;
  document.getElementById('prdFormTitle').textContent = 'Add / Update Menu Item';
  document.getElementById('prdCancelEditBtn')?.classList.add('hidden');
}

async function saveProduct() {
  const rawStock = document.getElementById('prdStock').value.trim();
  const id = document.getElementById('prdId').value.trim();
  await api('/api/products', {
    method: 'POST',
    body: JSON.stringify({
      ...(id ? { id } : {}),
      name: document.getElementById('prdName').value.trim(),
      category: document.getElementById('prdCat').value.trim() || 'General',
      price: document.getElementById('prdPrice').value.trim(),
      stockQty: rawStock === '' ? '' : Number(rawStock),
      vegType: document.getElementById('prdVeg').value,
      description: document.getElementById('prdDesc').value.trim(),
      aliases: document.getElementById('prdAliases').value.trim(),
      specialOffer: document.getElementById('prdOffer').value.trim(),
      available: document.getElementById('prdAvail').checked
    })
  });
  resetProductForm();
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
    <div class="item pdf-review-row">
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
  const canManage = ['business_admin', 'super_admin'].includes(state.user?.role);
  const addCard = document.getElementById('staffCreateCard');
  if (addCard) addCard.classList.toggle('hidden', !canManage);
  const r = await api('/api/staff');
  document.getElementById('staffList').innerHTML = (r.staff || []).map(u => `
    <div class="item">
      <div class="item-head">
        <div><strong>${esc(u.name)}</strong> <span class="pill">${esc(u.role_key)}</span> <span class="pill ${u.active ? 'active' : 'inactive'}">${u.active ? 'Active' : 'Disabled'}</span></div>
        ${canManage ? `
          <div class="btn-row">
            ${u.role_key !== 'super_admin' ? `<button class="small outline" onclick="openOwnerResetStaffPasswordModal('${esc(u.id)}','${esc(u.name)}','${esc(u.email)}')">Reset Password</button>` : ''}
            <button class="small ${u.active ? 'danger' : 'success'}" onclick="toggleStaffActive('${esc(u.id)}', ${!u.active})">${u.active ? 'Disable' : 'Enable'}</button>
          </div>
        ` : ''}
      </div>
      <div class="muted">${esc(u.email)}</div>
    </div>
  `).join('') || '<div class="empty-state">No staff accounts created yet.</div>';
}

function openOwnerResetStaffPasswordModal(userId, name, email) {
  const bd = document.getElementById('modalBackdrop');
  const card = document.getElementById('modalCard');
  card.className = 'modal-card';
  card.innerHTML = `
    <h2>Edit / Reset Team Password</h2>
    <p class="muted">User: <strong>${esc(name)}</strong> (${esc(email)}). Only Business Owner or Super Admin can edit passwords.</p>
    <label>New Password (min 8 chars)</label>
    <input id="mOwnerStaffNewPw" type="password" minlength="8" placeholder="Enter new password" />
    <label><input id="mOwnerStaffRevoke" type="checkbox" checked /> Revoke active sessions immediately</label>
    <div class="btn-row" style="justify-content:flex-end;margin-top:14px">
      <button class="secondary" onclick="closeModal()">Cancel</button>
      <button onclick="submitOwnerResetStaffPassword('${esc(userId)}')">Update Password</button>
    </div>
  `;
  bd.classList.remove('hidden');
}

async function submitOwnerResetStaffPassword(userId) {
  try {
    const newPassword = document.getElementById('mOwnerStaffNewPw').value;
    const revokeSessions = document.getElementById('mOwnerStaffRevoke').checked;
    await api(`/api/staff/${userId}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ newPassword, revokeSessions })
    });
    closeModal();
    toast('Team member password updated');
  } catch (err) { toast(err.message, true); }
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
      <div style="background:var(--bm-bg-elev);border-radius:999px;height:10px;overflow:hidden;margin-top:4px">
        <div style="width:${Math.round((v / maxSt) * 100)}%;height:100%;background:linear-gradient(90deg,var(--bm-primary),var(--bm-accent))"></div>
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

// === SETTINGS & BRAND CUSTOMIZATION ===
async function loadSettingsSection() {
  const isOwnerOrSa = ['business_admin', 'super_admin'].includes(state.user?.role);
  document.querySelectorAll('#sec-settings .biz-config-card').forEach(el => {
    el.classList.toggle('hidden', !isOwnerOrSa);
  });
  if (isOwnerOrSa) {
    const [sRes, iRes, tRes] = await Promise.all([api('/api/settings'), api('/api/integrations'), api('/api/themes')]);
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

    // Load Brand & Theme Form
    state.availableThemes = tRes.availableThemes || state.availableThemes;
    state.theme = tRes.theme || state.theme;
    populateThemeForm(state.theme);
  }
  await renderAccountSecurityBox('bizSecurityBox');
}

function populateThemeForm(resolved) {
  if (!resolved) return;
  const sel = document.getElementById('thmSelect');
  sel.innerHTML = (state.availableThemes || []).map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
  sel.value = resolved.themeId || 'business';
  document.getElementById('thmDisplayName').value = resolved.displayName || '';
  document.getElementById('thmLogoUrl').value = resolved.logoUrl || '';
  document.getElementById('thmMode').value = resolved.mode || 'light';

  const mode = resolveEffectiveColorMode(resolved.mode || 'light');
  const pal = (resolved.theme && resolved.theme[mode]) || {};
  const p = resolved.customColors?.primary || pal.primary || '#1d4ed8';
  const sec = resolved.customColors?.secondary || pal.secondary || '#334155';
  const acc = resolved.customColors?.accent || pal.accent || '#d97706';

  document.getElementById('thmPrimaryPicker').value = p;
  document.getElementById('thmPrimaryHex').value = p;
  document.getElementById('thmSecondaryPicker').value = sec;
  document.getElementById('thmSecondaryHex').value = sec;
  document.getElementById('thmAccentPicker').value = acc;
  document.getElementById('thmAccentHex').value = acc;
}

function syncColorText(which) {
  document.getElementById(`thm${which}Hex`).value = document.getElementById(`thm${which}Picker`).value;
}

function syncColorPicker(which) {
  const val = document.getElementById(`thm${which}Hex`).value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(val)) {
    document.getElementById(`thm${which}Picker`).value = val;
  }
}

function onThemeSelectChange() {
  const tid = document.getElementById('thmSelect').value;
  const themeObj = (state.availableThemes || []).find(t => t.id === tid);
  if (!themeObj) return;
  const mode = resolveEffectiveColorMode(document.getElementById('thmMode').value);
  const pal = themeObj[mode] || themeObj.light;
  document.getElementById('thmPrimaryPicker').value = pal.primary;
  document.getElementById('thmPrimaryHex').value = pal.primary;
  document.getElementById('thmSecondaryPicker').value = pal.secondary;
  document.getElementById('thmSecondaryHex').value = pal.secondary;
  document.getElementById('thmAccentPicker').value = pal.accent;
  document.getElementById('thmAccentHex').value = pal.accent;
  previewThemeLive();
}

function handleLogoFileUpload(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  if (file.size > 250 * 1024) {
    return toast('Logo image must be under 250KB', true);
  }
  const reader = new FileReader();
  reader.onload = () => {
    document.getElementById('thmLogoUrl').value = reader.result;
    previewThemeLive();
  };
  reader.readAsDataURL(file);
}

function collectThemeFormValues() {
  const tid = document.getElementById('thmSelect').value;
  const themeObj = (state.availableThemes || []).find(t => t.id === tid) || state.theme?.theme;
  return {
    themeId: tid,
    mode: document.getElementById('thmMode').value,
    displayName: document.getElementById('thmDisplayName').value.trim(),
    logoUrl: document.getElementById('thmLogoUrl').value.trim(),
    customColors: {
      primary: document.getElementById('thmPrimaryHex').value.trim(),
      secondary: document.getElementById('thmSecondaryHex').value.trim(),
      accent: document.getElementById('thmAccentHex').value.trim()
    },
    theme: themeObj
  };
}

function previewThemeLive() {
  const draft = collectThemeFormValues();
  applyThemeTokens(draft, draft.mode, false);
}

async function saveBusinessTheme() {
  try {
    const draft = collectThemeFormValues();
    for (const [k, v] of Object.entries(draft.customColors)) {
      if (v && !/^#[0-9a-fA-F]{6}$/.test(v)) {
        return toast(`Invalid hex color for ${k} (expected #RRGGBB)`, true);
      }
    }
    const res = await api('/api/settings/theme', {
      method: 'PUT',
      body: JSON.stringify({
        themeId: draft.themeId,
        mode: draft.mode,
        displayName: draft.displayName,
        logoUrl: draft.logoUrl,
        customColors: draft.customColors
      })
    });
    state.theme = res.theme;
    const bizId = state.business?.id || 'default';
    localStorage.setItem('bm_theme_mode_' + bizId, res.theme.mode);
    applyThemeTokens(state.theme, res.theme.mode, false);
    document.getElementById('activeBizName').textContent = res.theme.displayName;
    toast('Business brand & theme saved');
  } catch (err) { toast(err.message, true); }
}

async function resetBusinessTheme() {
  const res = await api('/api/settings/theme', {
    method: 'PUT',
    body: JSON.stringify({ resetToDefault: true })
  });
  state.theme = res.theme;
  const bizId = state.business?.id || 'default';
  localStorage.setItem('bm_theme_mode_' + bizId, res.theme.mode);
  populateThemeForm(state.theme);
  applyThemeTokens(state.theme, res.theme.mode, false);
  toast('Theme reset to industry default');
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

// Boot, modal backdrop/Escape dismiss, responsive resize drawer guard & System color scheme listener
document.getElementById('modalBackdrop')?.addEventListener('click', (e) => {
  if (e.target && e.target.id === 'modalBackdrop') closeModal();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const bd = document.getElementById('modalBackdrop');
    if (bd && !bd.classList.contains('hidden')) closeModal();
    toggleMobileSidebar(false);
  }
});
window.addEventListener('resize', () => {
  if (window.innerWidth > 820) toggleMobileSidebar(false);
});
if (window.matchMedia) {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (state.user) applyThemeTokens(state.theme, null, isPlatformSec(state.currentSection));
  });
}

(async () => {
  await initAuthProviders();
  const qs = new URLSearchParams(window.location.search);
  if (qs.get('auth_error')) {
    document.getElementById('authError').textContent = qs.get('auth_error');
    window.history.replaceState({}, '', '/');
  } else if (qs.get('google_signup') === '1') {
    try {
      const pend = await fetch('/api/auth/google/pending-signup').then(r => r.json());
      if (pend.ok && pend.signupTicket) {
        state.googleSignupTicket = pend.signupTicket;
        document.getElementById('gSignupEmail').textContent = pend.profile?.email || '';
        toggleAuthMode('google-signup');
      }
    } catch (_) {}
    window.history.replaceState({}, '', '/');
  } else if (qs.get('auth') === 'google_ok' || state.token || state.apiKey) {
    if (qs.get('auth') === 'google_ok') window.history.replaceState({}, '', '/');
    try { await bootAuthenticatedApp(); } catch (_) { logoutAuth(); }
  }
})();
