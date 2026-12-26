/**
 * ReplySetu Locked Initial SaaS Pricing & Plan Entitlements (Version 1.2)
 * All money values are stored in integer PAISE (100 paise = ₹1 INR).
 * ALL plans allow BOTH Baileys and Official WhatsApp Cloud API connections.
 */
const DEFAULT_TRIAL_DAYS = 7;
const DEFAULT_GRACE_DAYS = 3;
const DEFAULT_TRIAL_CONVERSATION_LIMIT = 200; // configurable by Super Admin

const LOCKED_PLANS = [
  {
    id: 'starter',
    slug: 'starter',
    name: 'Starter',
    tagline: 'Essential WhatsApp automation for growing local businesses',
    monthly_price_paise: 49900,   // ₹499/month
    annual_price_paise: 499000,   // ₹4,990/year (2 months free optional)
    setup_fee_paise: 49900,       // ₹499 one-time setup
    currency: 'INR',
    is_custom: false,
    is_public: true,
    active: true,
    sort_order: 1,
    conversation_limit: 500,
    max_workflows: 3,
    max_staff_accounts: 1,
    max_whatsapp_connections: 1,
    max_locations: 1,
    allow_baileys: true,
    allow_cloud_api: true,
    features: {
      basic_auto_replies: true,
      welcome_messages: true,
      faq_automation: true,
      basic_lead_collection: true,
      basic_dashboard: true,
      basic_analytics: true,
      advanced_auto_replies: false,
      follow_up_automation: false,
      human_handover: true, // keep human inbox available when needed
      appointment_management: false,
      conversation_history: true,
      advanced_analytics: false,
      multiple_locations: false,
      advanced_reports: false,
      api_integrations: false,
      priority_support: false,
      custom_permissions: false,
      allow_baileys: true,
      allow_cloud_api: true
    }
  },
  {
    id: 'growth',
    slug: 'growth',
    name: 'Growth',
    tagline: 'Follow-ups, appointments, and advanced analytics for busy teams',
    monthly_price_paise: 99900,   // ₹999/month
    annual_price_paise: 999000,   // ₹9,990/year
    setup_fee_paise: 99900,       // ₹999 one-time setup
    currency: 'INR',
    is_custom: false,
    is_public: true,
    active: true,
    sort_order: 2,
    conversation_limit: 2000,
    max_workflows: 10,
    max_staff_accounts: 3,
    max_whatsapp_connections: 1,
    max_locations: 1,
    allow_baileys: true,
    allow_cloud_api: true,
    features: {
      basic_auto_replies: true,
      welcome_messages: true,
      faq_automation: true,
      basic_lead_collection: true,
      basic_dashboard: true,
      basic_analytics: true,
      advanced_auto_replies: true,
      follow_up_automation: true,
      human_handover: true,
      appointment_management: true,
      conversation_history: true,
      advanced_analytics: true,
      multiple_locations: false,
      advanced_reports: false,
      api_integrations: false,
      priority_support: false,
      custom_permissions: false,
      allow_baileys: true,
      allow_cloud_api: true
    }
  },
  {
    id: 'business',
    slug: 'business',
    name: 'Business',
    tagline: 'High-volume automation, multi-location, APIs, and priority support',
    monthly_price_paise: 199900,  // ₹1,999/month
    annual_price_paise: 1999000,  // ₹19,990/year
    setup_fee_paise: 299900,      // ₹2,999 one-time setup
    currency: 'INR',
    is_custom: false,
    is_public: true,
    active: true,
    sort_order: 3,
    conversation_limit: 5000,
    max_workflows: 30,
    max_staff_accounts: 10,
    max_whatsapp_connections: 1,
    max_locations: 5,
    allow_baileys: true,
    allow_cloud_api: true,
    features: {
      basic_auto_replies: true,
      welcome_messages: true,
      faq_automation: true,
      basic_lead_collection: true,
      basic_dashboard: true,
      basic_analytics: true,
      advanced_auto_replies: true,
      follow_up_automation: true,
      human_handover: true,
      appointment_management: true,
      conversation_history: true,
      advanced_analytics: true,
      multiple_locations: true,
      advanced_reports: true,
      api_integrations: true,
      priority_support: true,
      custom_permissions: false,
      allow_baileys: true,
      allow_cloud_api: true
    }
  },
  {
    id: 'enterprise',
    slug: 'enterprise',
    name: 'Enterprise',
    tagline: 'Custom limits, multi-business management, and dedicated infrastructure',
    monthly_price_paise: 0,
    annual_price_paise: 0,
    setup_fee_paise: 0,
    currency: 'INR',
    is_custom: true,
    is_public: true,
    active: true,
    sort_order: 4,
    conversation_limit: 100000,
    max_workflows: 500,
    max_staff_accounts: 100,
    max_whatsapp_connections: 10,
    max_locations: 50,
    allow_baileys: true,
    allow_cloud_api: true,
    features: {
      basic_auto_replies: true,
      welcome_messages: true,
      faq_automation: true,
      basic_lead_collection: true,
      basic_dashboard: true,
      basic_analytics: true,
      advanced_auto_replies: true,
      follow_up_automation: true,
      human_handover: true,
      appointment_management: true,
      conversation_history: true,
      advanced_analytics: true,
      multiple_locations: true,
      advanced_reports: true,
      api_integrations: true,
      priority_support: true,
      custom_permissions: true,
      allow_baileys: true,
      allow_cloud_api: true
    }
  }
];

function formatInrFromPaise(paise = 0) {
  const num = Number(paise || 0) / 100;
  return `₹${num.toLocaleString('en-IN', { maximumFractionDigits: num % 1 === 0 ? 0 : 2 })}`;
}

module.exports = {
  DEFAULT_TRIAL_DAYS,
  DEFAULT_GRACE_DAYS,
  DEFAULT_TRIAL_CONVERSATION_LIMIT,
  LOCKED_PLANS,
  formatInrFromPaise
};
