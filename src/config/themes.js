const THEMES = {
  restaurant: {
    id: 'restaurant',
    name: 'Restaurant & Hospitality',
    description: 'Warm cream, terracotta, and espresso brown designed for food & dining.',
    category: 'restaurant',
    iconType: 'utensils',
    fontFamily: "'Plus Jakarta Sans', 'Inter', system-ui, sans-serif",
    light: {
      primary: '#c8522b',
      secondary: '#4a2518',
      accent: '#d97706',
      bg: '#fbf6ef',
      bgElev: '#f4eadc',
      surface: '#ffffff',
      surfaceHover: '#fcf7f0',
      text: '#2c1810',
      textMuted: '#6f5243',
      border: '#e6d8c5',
      borderAccent: 'rgba(200, 82, 43, 0.35)',
      success: '#15803d',
      warning: '#d97706',
      danger: '#dc2626',
      sidebarBg: '#2e1911',
      sidebarText: '#fdf4ea',
      sidebarMuted: '#cbb4a4',
      sidebarActiveBg: 'rgba(224, 138, 30, 0.22)',
      sidebarActiveText: '#ffcf86',
      headerBg: 'rgba(255, 255, 255, 0.92)',
      btnText: '#ffffff'
    },
    dark: {
      primary: '#e2683f',
      secondary: '#f0a43a',
      accent: '#f59e0b',
      bg: '#130b08',
      bgElev: '#1b100c',
      surface: '#211410',
      surfaceHover: '#2b1b15',
      text: '#f9efe6',
      textMuted: '#b79e90',
      border: '#3a241b',
      borderAccent: 'rgba(226, 104, 63, 0.42)',
      success: '#22c55e',
      warning: '#f59e0b',
      danger: '#ef4444',
      sidebarBg: '#0f0806',
      sidebarText: '#f9efe6',
      sidebarMuted: '#a68b7c',
      sidebarActiveBg: 'rgba(226, 104, 63, 0.22)',
      sidebarActiveText: '#ffb38e',
      headerBg: 'rgba(21, 12, 9, 0.9)',
      btnText: '#ffffff'
    }
  },
  healthcare: {
    id: 'healthcare',
    name: 'Healthcare & Dental Clinic',
    description: 'Clean white, medical blue, and calming teal built for patient trust.',
    category: 'doctor',
    iconType: 'medical',
    fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
    light: {
      primary: '#0284c7',
      secondary: '#0d9488',
      accent: '#0ea5e9',
      bg: '#f2f7fb',
      bgElev: '#e7f1f8',
      surface: '#ffffff',
      surfaceHover: '#f8fbfe',
      text: '#0f172a',
      textMuted: '#475569',
      border: '#d6e4f0',
      borderAccent: 'rgba(2, 132, 199, 0.35)',
      success: '#0d9488',
      warning: '#d97706',
      danger: '#dc2626',
      sidebarBg: '#0c354d',
      sidebarText: '#f0f9ff',
      sidebarMuted: '#9ec5db',
      sidebarActiveBg: 'rgba(56, 189, 248, 0.22)',
      sidebarActiveText: '#7dd3fc',
      headerBg: 'rgba(255, 255, 255, 0.94)',
      btnText: '#ffffff'
    },
    dark: {
      primary: '#38bdf8',
      secondary: '#2dd4bf',
      accent: '#0ea5e9',
      bg: '#07131c',
      bgElev: '#0b1b28',
      surface: '#102434',
      surfaceHover: '#162f42',
      text: '#eef7fc',
      textMuted: '#90b2c8',
      border: '#1d394e',
      borderAccent: 'rgba(56, 189, 248, 0.4)',
      success: '#2dd4bf',
      warning: '#fbbf24',
      danger: '#f87171',
      sidebarBg: '#060f17',
      sidebarText: '#eef7fc',
      sidebarMuted: '#7fa1b8',
      sidebarActiveBg: 'rgba(56, 189, 248, 0.18)',
      sidebarActiveText: '#7dd3fc',
      headerBg: 'rgba(10, 23, 34, 0.92)',
      btnText: '#07131c'
    }
  },
  beauty: {
    id: 'beauty',
    name: 'Salon & Beauty Studio',
    description: 'Blush pink, champagne gold, and soft warm neutrals.',
    category: 'salon',
    iconType: 'sparkles',
    fontFamily: "'DM Sans', 'Inter', system-ui, sans-serif",
    light: {
      primary: '#be4b78',
      secondary: '#b88e44',
      accent: '#d4a359',
      bg: '#fdf7f8',
      bgElev: '#f7ebee',
      surface: '#ffffff',
      surfaceHover: '#fef9fa',
      text: '#2b1922',
      textMuted: '#755866',
      border: '#ecd9df',
      borderAccent: 'rgba(190, 75, 120, 0.35)',
      success: '#15803d',
      warning: '#b88e44',
      danger: '#dc2626',
      sidebarBg: '#361b28',
      sidebarText: '#fdf4f7',
      sidebarMuted: '#cfaeb9',
      sidebarActiveBg: 'rgba(212, 163, 89, 0.22)',
      sidebarActiveText: '#f5d493',
      headerBg: 'rgba(255, 255, 255, 0.94)',
      btnText: '#ffffff'
    },
    dark: {
      primary: '#e5749e',
      secondary: '#e0be7a',
      accent: '#f0c674',
      bg: '#140c11',
      bgElev: '#1c1118',
      surface: '#23161f',
      surfaceHover: '#2e1d29',
      text: '#fbf2f6',
      textMuted: '#bc9dab',
      border: '#3b2433',
      borderAccent: 'rgba(229, 116, 158, 0.4)',
      success: '#22c55e',
      warning: '#e0be7a',
      danger: '#f87171',
      sidebarBg: '#10090e',
      sidebarText: '#fbf2f6',
      sidebarMuted: '#ab8c9b',
      sidebarActiveBg: 'rgba(229, 116, 158, 0.2)',
      sidebarActiveText: '#f9a8c9',
      headerBg: 'rgba(20, 12, 17, 0.92)',
      btnText: '#140c11'
    }
  },
  property: {
    id: 'property',
    name: 'Real Estate & Property',
    description: 'Executive navy blue, crisp white, and architectural gold.',
    category: 'realestate',
    iconType: 'building',
    fontFamily: "'Inter', system-ui, sans-serif",
    light: {
      primary: '#1e3a8a',
      secondary: '#b8892a',
      accent: '#d4a13e',
      bg: '#f4f6fa',
      bgElev: '#e9edf5',
      surface: '#ffffff',
      surfaceHover: '#f9fafd',
      text: '#0f172a',
      textMuted: '#475569',
      border: '#d8dfec',
      borderAccent: 'rgba(30, 58, 138, 0.35)',
      success: '#15803d',
      warning: '#b8892a',
      danger: '#dc2626',
      sidebarBg: '#0f1e47',
      sidebarText: '#f8fafc',
      sidebarMuted: '#9db1d9',
      sidebarActiveBg: 'rgba(212, 161, 62, 0.24)',
      sidebarActiveText: '#f5d47a',
      headerBg: 'rgba(255, 255, 255, 0.94)',
      btnText: '#ffffff'
    },
    dark: {
      primary: '#60a5fa',
      secondary: '#e3b94b',
      accent: '#f5cb5c',
      bg: '#080e1f',
      bgElev: '#0d152d',
      surface: '#121d3b',
      surfaceHover: '#19274d',
      text: '#f3f6fc',
      textMuted: '#99aacb',
      border: '#24355e',
      borderAccent: 'rgba(227, 185, 75, 0.42)',
      success: '#22c55e',
      warning: '#e3b94b',
      danger: '#f87171',
      sidebarBg: '#060b18',
      sidebarText: '#f3f6fc',
      sidebarMuted: '#889bbf',
      sidebarActiveBg: 'rgba(227, 185, 75, 0.2)',
      sidebarActiveText: '#f5cb5c',
      headerBg: 'rgba(10, 16, 36, 0.92)',
      btnText: '#080e1f'
    }
  },
  education: {
    id: 'education',
    name: 'Education & Coaching',
    description: 'Academic indigo, cobalt blue, and clean bright surfaces.',
    category: 'tutor',
    iconType: 'academic',
    fontFamily: "'Inter', system-ui, sans-serif",
    light: {
      primary: '#4f46e5',
      secondary: '#2563eb',
      accent: '#7c3aed',
      bg: '#f5f6fe',
      bgElev: '#ebedfc',
      surface: '#ffffff',
      surfaceHover: '#fafaff',
      text: '#111827',
      textMuted: '#4b5563',
      border: '#dce0f5',
      borderAccent: 'rgba(79, 70, 229, 0.35)',
      success: '#16a34a',
      warning: '#d97706',
      danger: '#dc2626',
      sidebarBg: '#1e1b4b',
      sidebarText: '#eef2ff',
      sidebarMuted: '#a5b4fc',
      sidebarActiveBg: 'rgba(99, 102, 241, 0.3)',
      sidebarActiveText: '#c7d2fe',
      headerBg: 'rgba(255, 255, 255, 0.94)',
      btnText: '#ffffff'
    },
    dark: {
      primary: '#818cf8',
      secondary: '#60a5fa',
      accent: '#a78bfa',
      bg: '#0b0d1f',
      bgElev: '#10132d',
      surface: '#15193a',
      surfaceHover: '#1d234d',
      text: '#eef0ff',
      textMuted: '#9da5d1',
      border: '#282e61',
      borderAccent: 'rgba(129, 140, 248, 0.42)',
      success: '#22c55e',
      warning: '#fbbf24',
      danger: '#f87171',
      sidebarBg: '#080a18',
      sidebarText: '#eef0ff',
      sidebarMuted: '#8d96c7',
      sidebarActiveBg: 'rgba(129, 140, 248, 0.22)',
      sidebarActiveText: '#c7d2fe',
      headerBg: 'rgba(13, 16, 38, 0.92)',
      btnText: '#0b0d1f'
    }
  },
  commerce: {
    id: 'commerce',
    name: 'E-Commerce & Retail',
    description: 'Emerald green, crisp white, and clean product commerce surfaces.',
    category: 'ecommerce',
    iconType: 'bag',
    fontFamily: "'Inter', system-ui, sans-serif",
    light: {
      primary: '#059669',
      secondary: '#065f46',
      accent: '#10b981',
      bg: '#f3f8f5',
      bgElev: '#e7f2ec',
      surface: '#ffffff',
      surfaceHover: '#f7fcfa',
      text: '#0f172a',
      textMuted: '#475569',
      border: '#d3e5db',
      borderAccent: 'rgba(5, 150, 105, 0.35)',
      success: '#059669',
      warning: '#d97706',
      danger: '#dc2626',
      sidebarBg: '#063326',
      sidebarText: '#ecfdf5',
      sidebarMuted: '#8ec7b3',
      sidebarActiveBg: 'rgba(16, 185, 129, 0.24)',
      sidebarActiveText: '#6ee7b7',
      headerBg: 'rgba(255, 255, 255, 0.94)',
      btnText: '#ffffff'
    },
    dark: {
      primary: '#34d399',
      secondary: '#10b981',
      accent: '#6ee7b7',
      bg: '#071410',
      bgElev: '#0b1e18',
      surface: '#102720',
      surfaceHover: '#16332a',
      text: '#ecfdf5',
      textMuted: '#8fbba9',
      border: '#1d4035',
      borderAccent: 'rgba(52, 211, 153, 0.4)',
      success: '#34d399',
      warning: '#fbbf24',
      danger: '#f87171',
      sidebarBg: '#050f0c',
      sidebarText: '#ecfdf5',
      sidebarMuted: '#7da897',
      sidebarActiveBg: 'rgba(52, 211, 153, 0.2)',
      sidebarActiveText: '#6ee7b7',
      headerBg: 'rgba(9, 25, 20, 0.92)',
      btnText: '#071410'
    }
  },
  business: {
    id: 'business',
    name: 'Professional Business',
    description: 'Clean executive slate blue and crisp contrast for service businesses.',
    category: 'freelancer',
    iconType: 'briefcase',
    fontFamily: "'Inter', system-ui, sans-serif",
    light: {
      primary: '#1d4ed8',
      secondary: '#334155',
      accent: '#d97706',
      bg: '#f5f7fa',
      bgElev: '#eaeef4',
      surface: '#ffffff',
      surfaceHover: '#f9fafc',
      text: '#0f172a',
      textMuted: '#475569',
      border: '#dbe1ea',
      borderAccent: 'rgba(29, 78, 216, 0.35)',
      success: '#16a34a',
      warning: '#d97706',
      danger: '#dc2626',
      sidebarBg: '#111827',
      sidebarText: '#f8fafc',
      sidebarMuted: '#9ca3af',
      sidebarActiveBg: 'rgba(59, 130, 246, 0.25)',
      sidebarActiveText: '#93c5fd',
      headerBg: 'rgba(255, 255, 255, 0.94)',
      btnText: '#ffffff'
    },
    dark: {
      primary: '#60a5fa',
      secondary: '#94a3b8',
      accent: '#f59e0b',
      bg: '#0b0e14',
      bgElev: '#111620',
      surface: '#161c28',
      surfaceHover: '#1e2636',
      text: '#f1f5f9',
      textMuted: '#94a3b8',
      border: '#252e3f',
      borderAccent: 'rgba(96, 165, 250, 0.4)',
      success: '#22c55e',
      warning: '#f59e0b',
      danger: '#f87171',
      sidebarBg: '#080b10',
      sidebarText: '#f1f5f9',
      sidebarMuted: '#7f8da3',
      sidebarActiveBg: 'rgba(96, 165, 250, 0.2)',
      sidebarActiveText: '#93c5fd',
      headerBg: 'rgba(13, 17, 25, 0.92)',
      btnText: '#0b0e14'
    }
  },
  platform: {
    id: 'platform',
    name: 'ReplySetu Platform Dark',
    description: 'Clean obsidian, ocean-blue, and WhatsApp-green identity for ReplySetu administration.',
    category: 'platform',
    iconType: 'crown',
    fontFamily: "'Inter', system-ui, sans-serif",
    light: {
      primary: '#0284c7',
      secondary: '#0f172a',
      accent: '#16a34a',
      bg: '#f4f8fc',
      bgElev: '#e8f1fa',
      surface: '#ffffff',
      surfaceHover: '#f8fbff',
      text: '#0f172a',
      textMuted: '#475569',
      border: '#d6e3f0',
      borderAccent: 'rgba(2, 132, 199, 0.35)',
      success: '#16a34a',
      warning: '#d97706',
      danger: '#dc2626',
      sidebarBg: '#0b1322',
      sidebarText: '#f1f5f9',
      sidebarMuted: '#94a3b8',
      sidebarActiveBg: 'rgba(14, 165, 233, 0.24)',
      sidebarActiveText: '#38bdf8',
      headerBg: 'rgba(255, 255, 255, 0.94)',
      btnText: '#ffffff'
    },
    dark: {
      primary: '#38bdf8',
      secondary: '#0ea5e9',
      accent: '#22c55e',
      bg: '#060911',
      bgElev: '#0b111d',
      surface: '#101827',
      surfaceHover: '#162033',
      text: '#f1f5f9',
      textMuted: '#94a3b8',
      border: '#1e293b',
      borderAccent: 'rgba(56, 189, 248, 0.35)',
      success: '#22c55e',
      warning: '#f59e0b',
      danger: '#ef4444',
      sidebarBg: '#080d17',
      sidebarText: '#f1f5f9',
      sidebarMuted: '#94a3b8',
      sidebarActiveBg: 'rgba(56, 189, 248, 0.2)',
      sidebarActiveText: '#38bdf8',
      headerBg: 'rgba(8, 13, 23, 0.9)',
      btnText: '#06111d'
    }
  }
};

const CATEGORY_THEME_MAP = {
  restaurant: 'restaurant',
  doctor: 'healthcare',
  clinic: 'healthcare',
  dental: 'healthcare',
  dental_clinic: 'healthcare',
  medical_clinic: 'healthcare',
  salon: 'beauty',
  realestate: 'property',
  tutor: 'education',
  coaching: 'education',
  ecommerce: 'commerce',
  freelancer: 'business',
  other: 'business'
};

function isValidHexColor(val) {
  return typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val.trim());
}

function isValidLogoUrl(val) {
  if (!val) return true;
  const s = String(val).trim();
  if (s.length > 500000) return false;
  if (/^\/assets\/[a-zA-Z0-9._-]+$/i.test(s)) return true;
  if (/^https?:\/\/[^\s"'<>]+$/i.test(s)) return true;
  if (/^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/i.test(s)) return true;
  return false;
}

function getPlatformThemeSettings(platformConfig = {}) {
  const enabledThemes = platformConfig.enabledThemes || Object.keys(THEMES).reduce((acc, k) => {
    acc[k] = true;
    return acc;
  }, {});
  const defaultThemeByCategory = {
    ...CATEGORY_THEME_MAP,
    ...(platformConfig.defaultThemeByCategory || {})
  };
  return {
    enabledThemes,
    defaultThemeByCategory,
    defaultMode: ['light', 'dark', 'system'].includes(platformConfig.defaultThemeMode)
      ? platformConfig.defaultThemeMode
      : 'light'
  };
}

function defaultThemeIdForCategory(businessType = 'freelancer', platformConfig = {}) {
  const { enabledThemes, defaultThemeByCategory } = getPlatformThemeSettings(platformConfig);
  const mapped = defaultThemeByCategory[businessType] || CATEGORY_THEME_MAP[businessType] || 'business';
  if (THEMES[mapped] && enabledThemes[mapped] !== false) return mapped;
  return 'business';
}

function resolveBusinessTheme(business = null, platformConfig = {}) {
  if (!business) {
    return {
      themeId: 'platform',
      mode: 'dark',
      displayName: 'ReplySetu',
      logoUrl: '',
      customColors: {},
      theme: THEMES.platform
    };
  }

  const { enabledThemes, defaultMode } = getPlatformThemeSettings(platformConfig);
  const savedTheme = business.settings?.theme || {};
  const fallbackId = defaultThemeIdForCategory(business.business_type || business.settings?.businessType, platformConfig);
  const requestedId = savedTheme.themeId && THEMES[savedTheme.themeId] && enabledThemes[savedTheme.themeId] !== false
    ? savedTheme.themeId
    : fallbackId;

  const mode = ['light', 'dark', 'system'].includes(savedTheme.mode) ? savedTheme.mode : defaultMode;
  const customColors = {};
  if (isValidHexColor(savedTheme.customColors?.primary)) customColors.primary = savedTheme.customColors.primary.trim();
  if (isValidHexColor(savedTheme.customColors?.secondary)) customColors.secondary = savedTheme.customColors.secondary.trim();
  if (isValidHexColor(savedTheme.customColors?.accent)) customColors.accent = savedTheme.customColors.accent.trim();

  return {
    themeId: requestedId,
    mode,
    displayName: savedTheme.displayName || business.settings?.businessName || business.name || 'Workspace',
    logoUrl: savedTheme.logoUrl && isValidLogoUrl(savedTheme.logoUrl) ? savedTheme.logoUrl : '',
    customColors,
    theme: THEMES[requestedId]
  };
}

module.exports = {
  THEMES,
  CATEGORY_THEME_MAP,
  isValidHexColor,
  isValidLogoUrl,
  getPlatformThemeSettings,
  defaultThemeIdForCategory,
  resolveBusinessTheme
};
