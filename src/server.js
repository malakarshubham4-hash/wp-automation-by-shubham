require('dotenv').config();

const express = require('express');
const cors = require('cors');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const P = require('pino');
const QRCode = require('qrcode');
const {
  default: makeWASocket,
  DisconnectReason,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
} = require('@whiskeysockets/baileys');

const app = express();
const PORT = process.env.PORT || 3000;
const API_KEY = process.env.API_KEY || 'change-this-long-random-key';
const APP_NAME = process.env.APP_NAME || 'WP Automation by Ritik';
const BUSINESS_NAME = process.env.BUSINESS_NAME || 'Your Business';
const WELCOME_MESSAGE = process.env.WELCOME_MESSAGE || 'Hi! Thanks for messaging us. How can we help you today?';
const SHEET_TOKEN = process.env.SHEET_TOKEN || API_KEY;
const STAFF_API_KEY = process.env.STAFF_API_KEY || '';
const VIEWER_API_KEY = process.env.VIEWER_API_KEY || '';

const DATA_DIR = process.env.DATA_DIR || path.join(process.env.HOME || process.cwd(), '.wp-automation-by-ritik');
const AUTH_DIR = path.join(DATA_DIR, 'auth');
const DB_FILE = path.join(DATA_DIR, 'crm.json');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(AUTH_DIR, { recursive: true });


const BUSINESS_PRESETS = {
  restaurant: {
    name: 'Restaurant / Cafe',
    tags: ['reservation', 'delivery', 'menu', 'catering'],
    automations: [
      { id: 'restaurant_welcome', type: 'welcome', enabled: true, message: 'Welcome to {{business}}. We are happy to assist you. Please reply MENU for today\'s menu, BOOK for a table reservation, or DELIVERY for home delivery support.' },
      { id: 'restaurant_greeting', type: 'greeting', enabled: true, keywords: ['hi', 'hello', 'hey', 'hii', 'hlo', 'namaste'], message: 'Welcome to {{business}}! 🍽️ Reply MENU for menu, BOOK for table booking, or DELIVERY for home delivery.' },
      { id: 'restaurant_fallback', type: 'fallback', enabled: true, message: 'Thank you for contacting {{business}}. Please choose one of the listed options so we can assist you quickly. If needed, our reservations team will reply shortly.' },
      { id: 'restaurant_menu', type: 'keyword', enabled: true, keyword: 'menu', message: 'Here is our menu. Please share what you would like to order, or ask for today’s special.' },
      { id: 'restaurant_book', type: 'keyword', enabled: true, keyword: 'book', message: 'Sure! Please share date, time, number of guests, and your name for reservation.' },
      { id: 'restaurant_delivery', type: 'keyword', enabled: true, keyword: 'delivery', message: 'Please share your order, delivery address, and phone number. We will confirm shortly.' }
    ],
    templates: [
      { id: 'restaurant_booking_confirm', name: 'Booking Confirmation', text: 'Hi {{name}}, your table booking is confirmed. Thank you for choosing us!' },
      { id: 'restaurant_order_followup', name: 'Order Follow-up', text: 'Hi {{name}}, hope you enjoyed your order. Would you like to order again today?' }
    ]
  },
  doctor: {
    name: 'Doctor / Clinic',
    tags: ['appointment', 'patient', 'follow-up', 'report'],
    automations: [
      { id: 'doctor_welcome', type: 'welcome', enabled: true, message: 'Welcome to {{business}}. For faster assistance, please reply APPOINTMENT to request a consultation, TIMING for clinic hours, or REPORT for report support.' },
      { id: 'doctor_greeting', type: 'greeting', enabled: true, keywords: ['hi', 'hello', 'hey', 'hii', 'hlo', 'namaste'], message: 'Hello, welcome to {{business}}. Reply APPOINTMENT to book a visit, TIMING for clinic hours, or REPORT for report-related help.' },
      { id: 'doctor_fallback', type: 'fallback', enabled: true, message: 'Thank you for contacting {{business}}. Please choose one of the available options so we can route your request correctly. Our clinic team will reply shortly if needed.' },
      { id: 'doctor_appointment', type: 'keyword', enabled: true, keyword: 'appointment', message: 'Please share patient name, age, concern, preferred date/time, and contact number.' },
      { id: 'doctor_timing', type: 'keyword', enabled: true, keyword: 'timing', message: 'Clinic timings are 10 AM–7 PM. Please share your preferred slot.' },
      { id: 'doctor_emergency', type: 'keyword', enabled: true, keyword: 'emergency', message: 'If this is a medical emergency, please call emergency services immediately. For appointments, share your details here.' }
    ],
    templates: [
      { id: 'doctor_reminder', name: 'Appointment Reminder', text: 'Hi {{name}}, this is a reminder for your clinic appointment. Please arrive 10 minutes early.' },
      { id: 'doctor_followup', name: 'Patient Follow-up', text: 'Hi {{name}}, checking in after your visit. Please let us know if you need further help.' }
    ]
  },
  tutor: {
    name: 'Tutor / Coaching',
    tags: ['student', 'demo', 'fees', 'batch'],
    automations: [
      { id: 'tutor_welcome', type: 'welcome', enabled: true, message: 'Welcome to {{business}}. Please reply DEMO to schedule a trial class, FEES for fee details, or BATCH for available batch timings.' },
      { id: 'tutor_greeting', type: 'greeting', enabled: true, keywords: ['hi', 'hello', 'hey', 'hii', 'hlo', 'namaste'], message: 'Hi! Welcome to {{business}}. Reply DEMO for free demo class, FEES for pricing, or BATCH for available batches.' },
      { id: 'tutor_fallback', type: 'fallback', enabled: true, message: 'Thank you for contacting {{business}}. Please choose one of the available options for accurate guidance. Our academic coordinator will reply shortly if required.' },
      { id: 'tutor_demo', type: 'keyword', enabled: true, keyword: 'demo', message: 'Sure! Please share student name, class/grade, subject, and preferred demo time.' },
      { id: 'tutor_fees', type: 'keyword', enabled: true, keyword: 'fees', message: 'Please share class/subject so we can send the right fee details.' },
      { id: 'tutor_batch', type: 'keyword', enabled: true, keyword: 'batch', message: 'We have weekday and weekend batches. Please share preferred timing.' }
    ],
    templates: [
      { id: 'tutor_demo_reminder', name: 'Demo Reminder', text: 'Hi {{name}}, reminder for your demo class today. Please be available on time.' },
      { id: 'tutor_admission_followup', name: 'Admission Follow-up', text: 'Hi {{name}}, did you want to continue with admission after the demo class?' }
    ]
  },
  salon: {
    name: 'Salon / Spa',
    tags: ['booking', 'package', 'bridal', 'repeat'],
    automations: [
      { id: 'salon_welcome', type: 'welcome', enabled: true, message: 'Welcome to {{business}}. Please reply BOOK for an appointment, PRICE for service rates, or BRIDAL for bridal package details.' },
      { id: 'salon_greeting', type: 'greeting', enabled: true, keywords: ['hi', 'hello', 'hey', 'hii', 'hlo', 'namaste'], message: 'Welcome to {{business}} 💇 Reply BOOK for appointment, PRICE for services, or BRIDAL for bridal packages.' },
      { id: 'salon_fallback', type: 'fallback', enabled: true, message: 'Thank you for contacting {{business}}. Please select one of the listed options so we can assist you better. Our salon desk will reply shortly if needed.' },
      { id: 'salon_book', type: 'keyword', enabled: true, keyword: 'book', message: 'Please share service, preferred date/time, and your name. We will confirm your slot.' },
      { id: 'salon_price', type: 'keyword', enabled: true, keyword: 'price', message: 'Please tell us the service you want — haircut, facial, spa, bridal, etc. We will share pricing.' },
      { id: 'salon_bridal', type: 'keyword', enabled: true, keyword: 'bridal', message: 'Congratulations! Please share wedding date, location, and services needed for bridal package details.' }
    ],
    templates: [
      { id: 'salon_appointment_reminder', name: 'Appointment Reminder', text: 'Hi {{name}}, reminder for your salon appointment today.' },
      { id: 'salon_revisit', name: 'Revisit Offer', text: 'Hi {{name}}, we have a special offer for your next visit. Would you like to book?' }
    ]
  },
  realestate: {
    name: 'Real Estate / Property',
    tags: ['buyer', 'seller', 'rent', 'site-visit'],
    automations: [
      { id: 'realestate_welcome', type: 'welcome', enabled: true, message: 'Welcome to {{business}}. Please reply BUY, RENT, SELL, or VISIT so our property advisor can assist you with the right options.' },
      { id: 'realestate_greeting', type: 'greeting', enabled: true, keywords: ['hi', 'hello', 'hey', 'hii', 'hlo', 'namaste'], message: 'Welcome to {{business}}. Reply BUY, RENT, SELL, or VISIT and our property advisor will help you.' },
      { id: 'realestate_fallback', type: 'fallback', enabled: true, message: 'Thank you for contacting {{business}}. Please choose one of the listed options so we can guide you correctly. Our property advisor will reply shortly if required.' },
      { id: 'realestate_buy', type: 'keyword', enabled: true, keyword: 'buy', message: 'Please share budget, preferred location, property type, and timeline.' },
      { id: 'realestate_rent', type: 'keyword', enabled: true, keyword: 'rent', message: 'Please share location, budget, family/bachelor preference, and move-in date.' },
      { id: 'realestate_visit', type: 'keyword', enabled: true, keyword: 'visit', message: 'Please share your preferred date/time for site visit and property/location interest.' }
    ],
    templates: [
      { id: 'realestate_site_visit', name: 'Site Visit Reminder', text: 'Hi {{name}}, reminder for your property site visit. Our advisor will contact you shortly.' },
      { id: 'realestate_new_property', name: 'New Property Alert', text: 'Hi {{name}}, we found a property matching your requirement. Would you like details?' }
    ]
  },
  ecommerce: {
    name: 'E-commerce / Online Store',
    tags: ['order', 'support', 'cod', 'repeat'],
    automations: [
      { id: 'ecommerce_welcome', type: 'welcome', enabled: true, message: 'Welcome to {{business}}. Please reply CATALOG to browse products, ORDER for order-related help, or SUPPORT for assistance.' },
      { id: 'ecommerce_greeting', type: 'greeting', enabled: true, keywords: ['hi', 'hello', 'hey', 'hii', 'hlo', 'namaste'], message: 'Welcome to {{business}} 🛒 Reply CATALOG for products, ORDER for order help, or SUPPORT for assistance.' },
      { id: 'ecommerce_fallback', type: 'fallback', enabled: true, message: 'Thank you for contacting {{business}}. Please choose one of the available options so we can resolve your request quickly. Our support team will reply shortly if needed.' },
      { id: 'ecommerce_catalog', type: 'keyword', enabled: true, keyword: 'catalog', message: 'Please tell us what product category you are looking for and we will share options.' },
      { id: 'ecommerce_order', type: 'keyword', enabled: true, keyword: 'order', message: 'Please share your order ID or product name. We will help you shortly.' },
      { id: 'ecommerce_support', type: 'keyword', enabled: true, keyword: 'support', message: 'Please describe your issue with order ID/photo if available. Our team will reply soon.' }
    ],
    templates: [
      { id: 'ecommerce_order_confirm', name: 'Order Confirmation', text: 'Hi {{name}}, your order is confirmed. We will update you with shipping details soon.' },
      { id: 'ecommerce_repeat_offer', name: 'Repeat Offer', text: 'Hi {{name}}, we have a special offer for returning customers today.' }
    ]
  },
  freelancer: {
    name: 'Freelancer / Service Provider',
    tags: ['lead', 'proposal', 'client', 'follow-up'],
    automations: [
      { id: 'freelancer_welcome', type: 'welcome', enabled: true, message: 'Thank you for contacting {{business}}. Please reply SERVICE for service details, PRICE for pricing, or CALL to schedule a discussion.' },
      { id: 'freelancer_greeting', type: 'greeting', enabled: true, keywords: ['hi', 'hello', 'hey', 'hii', 'hlo', 'namaste'], message: 'Hi! Thanks for contacting {{business}}. Reply SERVICE for services, PRICE for pricing, or CALL to schedule a discussion.' },
      { id: 'freelancer_fallback', type: 'fallback', enabled: true, message: 'Thank you for your message. Please choose one of the listed options so we can assist you efficiently. We will reply shortly if further discussion is needed.' },
      { id: 'freelancer_service', type: 'keyword', enabled: true, keyword: 'service', message: 'Please share what service you need, your goal, budget, and deadline.' },
      { id: 'freelancer_price', type: 'keyword', enabled: true, keyword: 'price', message: 'Pricing depends on scope. Please share requirements and we will send an estimate.' },
      { id: 'freelancer_call', type: 'keyword', enabled: true, keyword: 'call', message: 'Sure, please share your preferred time for a quick call.' }
    ],
    templates: [
      { id: 'freelancer_proposal_followup', name: 'Proposal Follow-up', text: 'Hi {{name}}, following up on the proposal. Would you like to proceed?' },
      { id: 'freelancer_project_update', name: 'Project Update', text: 'Hi {{name}}, quick update on your project: ' }
    ]
  }
};


const CONVERSATION_FLOWS = {
  hotel_booking: {
    name: 'Hotel / Table Booking',
    intents: ['book hotel', 'hotel booking', 'room booking', 'book room', 'book table', 'table booking', 'reservation'],
    tag: 'booking',
    status: 'qualified',
    steps: [
      { key: 'name', question: 'Sure, I can help with booking. May I know your name?' },
      { key: 'date', question: 'What date do you want to book for?' },
      { key: 'time', question: 'What time should we reserve?' },
      { key: 'people', question: 'For how many people/guests?' },
      { key: 'phone', question: 'Please share your contact number for confirmation.' }
    ],
    complete: 'Thank you {{name}}! Your booking request for {{people}} guest(s) on {{date}} at {{time}} is saved. Our team will confirm shortly.'
  },
  clinic_appointment: {
    name: 'Clinic Appointment',
    intents: ['appointment', 'doctor appointment', 'book doctor', 'clinic appointment', 'consultation'],
    tag: 'appointment',
    status: 'qualified',
    steps: [
      { key: 'name', question: 'Sure, please share patient name.' },
      { key: 'age', question: 'Patient age?' },
      { key: 'concern', question: 'Please briefly describe the health concern.' },
      { key: 'date', question: 'Preferred appointment date?' },
      { key: 'time', question: 'Preferred time?' }
    ],
    complete: 'Thanks {{name}}. Your appointment request for {{date}} at {{time}} is saved. Clinic team will confirm shortly.'
  },
  tutor_demo: {
    name: 'Tutor Demo Class',
    intents: ['demo class', 'free demo', 'book demo', 'trial class', 'demo'],
    tag: 'demo',
    status: 'qualified',
    steps: [
      { key: 'name', question: 'Sure! Student name?' },
      { key: 'class', question: 'Class/grade?' },
      { key: 'subject', question: 'Subject needed?' },
      { key: 'time', question: 'Preferred demo time?' }
    ],
    complete: 'Great {{name}}! Demo request for {{subject}} is saved. We will confirm the slot shortly.'
  },
  property_visit: {
    name: 'Property Site Visit',
    intents: ['site visit', 'property visit', 'visit property', 'buy property', 'rent property'],
    tag: 'site-visit',
    status: 'qualified',
    steps: [
      { key: 'name', question: 'Sure, please share your name.' },
      { key: 'location', question: 'Preferred location?' },
      { key: 'budget', question: 'Budget range?' },
      { key: 'date', question: 'Preferred site visit date?' },
      { key: 'phone', question: 'Contact number for advisor callback?' }
    ],
    complete: 'Thanks {{name}}. Your property requirement for {{location}} with budget {{budget}} is saved. Advisor will contact you.'
  },
  product_order: {
    name: 'Product Order / Support',
    intents: ['order', 'buy product', 'purchase', 'support', 'catalog'],
    tag: 'order',
    status: 'qualified',
    steps: [
      { key: 'name', question: 'Sure, your name please?' },
      { key: 'product', question: 'Which product/service are you interested in?' },
      { key: 'quantity', question: 'Quantity required?' },
      { key: 'address', question: 'Delivery address or city?' },
      { key: 'phone', question: 'Contact number for confirmation?' }
    ],
    complete: 'Thanks {{name}}. Your order enquiry for {{quantity}} x {{product}} is saved. Team will confirm shortly.'
  }
};

function mainMenuText() {
  const db = readDb();
  const businessType = db.settings?.businessType || 'freelancer';

  if (businessType === 'doctor') {
    return [
      'Please choose an option:',
      '• APPOINTMENT',
      '• TIMING',
      '• REPORT',
      '',
      'Tap or type any one keyword above.'
    ].join('\n');
  }

  if (businessType === 'restaurant') {
    return [
      'Please choose an option:',
      '• MENU',
      '• BOOK',
      '• DELIVERY',
      '',
      'Tap or type any one keyword above.'
    ].join('\n');
  }
  if (businessType === 'tutor') {
    return ['Please choose an option:','• DEMO','• FEES','• BATCH','','Tap or type any one keyword above.'].join('\n');
  }
  if (businessType === 'salon') {
    return ['Please choose an option:','• BOOK','• PRICE','• BRIDAL','','Tap or type any one keyword above.'].join('\n');
  }
  if (businessType === 'realestate') {
    return ['Please choose an option:','• BUY','• RENT','• SELL','• VISIT','','Tap or type any one keyword above.'].join('\n');
  }
  if (businessType === 'ecommerce') {
    return ['Please choose an option:','• CATALOG','• ORDER','• SUPPORT','','Tap or type any one keyword above.'].join('\n');
  }

  return [
    'Please choose an option:',
    '• BOOK',
    '• APPOINTMENT',
    '• DEMO',
    '• PROPERTY',
    '• SUPPORT',
    '',
    'Tap or type any one keyword above.'
  ].join('\n');
}
function mapNumericChoice(text='') {
  const t = normalizeText(text);
  if (t === '1' || t === 'book' || t === 'booking') return 'hotel_booking';
  if (t === '2' || t === 'appointment' || t === 'doctor') return 'clinic_appointment';
  if (t === '3' || t === 'demo' || t === 'demo class') return 'tutor_demo';
  if (t === '4' || t === 'property' || t === 'site visit') return 'property_visit';
  if (t === '5' || t === 'support' || t === 'order') return 'product_order';
  return null;
}

function isExplicitFlowSwitch(text='') {
  const t = normalizeText(text);
  if (!t) return false;
  if (['restart','start over','reset','change','change option','switch','menu','main menu','cancel','stop'].includes(t)) return true;
  return /^switch\s+to\s+/.test(t) || /^change\s+to\s+/.test(t);
}

function detectFlow(text) {
  const lower = normalizeText(text);
  const db = readDb();
  const businessType = db.settings?.businessType || 'freelancer';
  const allowedByType = {
    doctor: ['clinic_appointment'],
    restaurant: ['hotel_booking', 'product_order'],
    tutor: ['tutor_demo'],
    realestate: ['property_visit'],
    ecommerce: ['product_order'],
    salon: ['clinic_appointment'],
    freelancer: ['hotel_booking', 'clinic_appointment', 'tutor_demo', 'property_visit', 'product_order']
  };
  const allowed = new Set(allowedByType[businessType] || allowedByType.freelancer);

  const choice = mapNumericChoice(lower);
  if (choice && allowed.has(choice)) return choice;
  const direct = Object.entries(CONVERSATION_FLOWS).find(([id, flow]) => allowed.has(id) && flow.intents.some(i => lower.includes(normalizeText(i))))?.[0];
  if (direct) return direct;
  if ((lower.includes('book') || lower.includes('booking') || lower.includes('reserve')) && (lower.includes('hotel') || lower.includes('room') || lower.includes('table') || lower.includes('restaurant')) && allowed.has('hotel_booking')) return 'hotel_booking';
  if ((lower.includes('appointment') || lower.includes('doctor') || lower.includes('clinic')) && allowed.has('clinic_appointment')) return 'clinic_appointment';
  if ((lower.includes('demo') || lower.includes('class') || lower.includes('tuition') || lower.includes('course')) && allowed.has('tutor_demo')) return 'tutor_demo';
  if ((lower.includes('property') || lower.includes('flat') || lower.includes('site visit') || lower.includes('rent') || lower.includes('buy')) && allowed.has('property_visit')) return 'property_visit';
  if ((lower.includes('order') || lower.includes('catalog') || lower.includes('product') || lower.includes('support')) && allowed.has('product_order')) return 'product_order';
  return null;
}
function fillTemplate(text, data = {}) {
  return String(text || '').replace(/{{\s*(\w+)\s*}}/g, (_, k) => data[k] || '');
}



function clinicTodayISO(timeZone = 'Asia/Kolkata') {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());

  const get = type => parts.find(p => p.type === type)?.value;

  return `${get('year')}-${get('month')}-${get('day')}`;
}

function makeDateISO(year, month, day) {
  const dt = new Date(Date.UTC(year, month - 1, day));

  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) return null;

  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseDateText(input = '') {
  const t = String(input)
    .trim()
    .toLowerCase()
    .replace(/[,]/g, ' ')
    .replace(/\s+/g, ' ');

  const today = clinicTodayISO();
  const [yearNow, monthNow, dayNow] = today.split('-').map(Number);

  const monthNames = {
    jan: 1, january: 1,
    feb: 2, february: 2,
    mar: 3, march: 3,
    apr: 4, april: 4,
    may: 5,
    jun: 6, june: 6,
    jul: 7, july: 7,
    aug: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10,
    nov: 11, november: 11,
    dec: 12, december: 12
  };

  let candidate = null;

  // Tomorrow / Kal
 if (['parso', 'purso', 'porshu', 'parshu', 'day after tomorrow'].includes(t)) {
  const dt = new Date(Date.UTC(yearNow, monthNow - 1, dayNow + 2));
  candidate = dt.toISOString().slice(0, 10);
} else if (['kal', 'kl', 'kalke', 'tomorrow'].includes(t)) {
    const dt = new Date(Date.UTC(yearNow, monthNow - 1, dayNow + 1));
    candidate = dt.toISOString().slice(0, 10);
  }

  // Today / Aaj
  else if (['aaj', 'today'].includes(t)) {
    candidate = today;
  }

  // Next Monday / Agle Monday
  else {
    const weekdayMatch = t.match(
      
/^(?:(?:agle|aagle|agla|agli|next|this|coming|is|on|mujhe|mujhko|i want)\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:\s+(?:ko|on|chahiye|please|par|appointment))*[?.!]*$/

    );

    if (weekdayMatch) {
      const weekdays = {
        sunday: 0, monday: 1, tuesday: 2,
        wednesday: 3, thursday: 4,
        friday: 5, saturday: 6
      };

      const dt = new Date(Date.UTC(yearNow, monthNow - 1, dayNow));
      let offset = (weekdays[weekdayMatch[1]] - dt.getUTCDay() + 7) % 7;

      if (offset === 0) offset = 7;

      dt.setUTCDate(dt.getUTCDate() + offset);
      candidate = dt.toISOString().slice(0, 10);
    }
  }

  // 5 tarik / 5 tarikh: current month
  if (!candidate) {
    const m = t.match(/^(\d{1,2})\s*(?:tarik|tarikh)$/);

    if (m) {
      candidate = makeDateISO(yearNow, monthNow, Number(m[1]));
    }
  }

  // 5 November / 5 Nov
  if (!candidate) {
    const months = Object.keys(monthNames)
      .sort((a, b) => b.length - a.length)
      .join('|');

    const m = t.match(
      new RegExp(`^(\\d{1,2})\\s+(${months})(?:\\s+(\\d{4}))?$`)
    );

    if (m) {
      const year = m[3] ? Number(m[3]) : yearNow;
      candidate = makeDateISO(year, monthNames[m[2]], Number(m[1]));
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY
  if (!candidate) {
    const dmy = t.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);

    if (dmy) {
      candidate = makeDateISO(
        Number(dmy[3]),
        Number(dmy[2]),
        Number(dmy[1])
      );
    }
  }

  // YYYY-MM-DD
  if (!candidate) {
    const ymd = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);

    if (ymd) {
      candidate = makeDateISO(
        Number(ymd[1]),
        Number(ymd[2]),
        Number(ymd[3])
      );
    }
  }

  // Reject invalid or past dates
  if (!candidate || candidate < today) {
    return null;
  }

  return candidate;
}

function parsePhoneText(input='') {
  const digits = String(input).replace(/\D/g,'');
  if (digits.length < 8 || digits.length > 15) return null;
  return digits;
}

function parseTimeText(input = '') {
  const t = String(input || '').trim().toLowerCase();
  if (!t) return null;

  const hasMorning = /\b(subah|subha|subhah|savera|savere|sawere|morning)\b/.test(t);
  const hasAfternoon = /\b(dopahar|dupehar|dupar|afternoon|noon)\b/.test(t);
  const hasEvening = /\b(shaam|sham|saam|evening)\b/.test(t);
  const hasNight = /\b(raat|rat|night)\b/.test(t);

  const periodCount = [hasMorning, hasAfternoon, hasEvening, hasNight]
    .filter(Boolean).length;

  if (periodCount > 1) return null;
function parseAppointmentDateTime(input = '') {
  const raw = String(input || '').trim().toLowerCase();

  if (!raw) {
    return {
      date: null,
      time: null,
      hasClock: false,
      ambiguousTime: false,
      period: null
    };
  }

  const dateWords =
    /\b(?:day after tomorrow|tomorrow|today|aaj|kalke|kal|kl|parso|purso|porshu|parshu|monday|tuesday|wednesday|thursday|friday|saturday|sunday|next|agle|aagle|agla|agli|this|coming)\b/g;

  const monthWords =
    'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';

  const timeText = raw
    .replace(/\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/g, ' ')
    .replace(/\b\d{4}-\d{1,2}-\d{1,2}\b/g, ' ')
    .replace(new RegExp(`\\b\\d{1,2}\\s+(?:${monthWords})(?:\\s+\\d{4})?\\b`, 'g'), ' ')
    .replace(dateWords, ' ')
    .replace(/\bko\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const morning = /\b(subah|subha|subhah|savera|savere|sawere|morning)\b/.test(raw);
  const afternoon = /\b(dopahar|dupehar|dupar|afternoon|noon)\b/.test(raw);
  const evening = /\b(shaam|sham|saam|evening|raat|rat|night)\b/.test(raw);

  const period = morning ? 'morning'
    : afternoon ? 'afternoon'
    : evening ? 'evening'
    : null;

  const hasClock =
    /\b\d{1,2}(?::\d{2})?\s*(?:am|pm|baje|bajey|baj|bajta|bajti|o'clock)\b/.test(timeText) ||
    /\b(?:at|subah|subha|morning|shaam|sham|evening|dopahar|afternoon|raat|night)\s+\d{1,2}(?::\d{2})?\b/.test(timeText) ||
    /\b\d{1,2}:\d{2}\b/.test(timeText);

  const time = hasClock ? parseTimeText(timeText) : null;

  let dateText = raw
    .replace(/\b(?:subah|subha|subhah|savera|savere|sawere|morning|dopahar|dupehar|dupar|afternoon|noon|shaam|sham|saam|evening|raat|rat|night)\s+(?:at\s+)?\d{1,2}(?::\d{2})?\b/g, ' ')
    .replace(/\bat\s+\d{1,2}(?::\d{2})?\b/g, ' ')
    .replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm|baje|bajey|baj|bajta|bajti|o'clock)\b/g, ' ')
    .replace(/\b(subah|subha|subhah|savera|savere|sawere|morning|dopahar|dupehar|dupar|afternoon|noon|shaam|sham|saam|evening|raat|rat|night)\b/g, ' ')
    .replace(/\b(at|ko|chahiye|please|mujhe|mujhko|appointment)\b/g, ' ')
    .replace(/[,.!?]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    date: parseDateText(dateText),
    time,
    hasClock,
    ambiguousTime: hasClock && !time,
    period
  };
}
  const m = t.match(/\b(\d{1,2})(?:(?::|\.)(\d{1,2}))?\s*(am|pm)?\b/);

  if (!m) return null;

  let hour = Number(m[1]);
  const minute = m[2] === undefined ? 0 : Number(m[2]);
  const ap = m[3];

  if (minute > 59) return null;

  if (ap) {
    if (hour < 1 || hour > 12) return null;

    if (ap === 'pm' && hour !== 12) hour += 12;
    if (ap === 'am' && hour === 12) hour = 0;

  } else if (hasMorning) {
    if (hour === 12) hour = 0;
    else if (hour > 11) return null;

  } else if (hasAfternoon || hasEvening || hasNight) {
    if (hour >= 1 && hour <= 11) hour += 12;
    if (hasNight && hour === 12) hour = 0;

  } else {
    if (hour > 23) return null;

    const hasBaje = /\b(baje|bajey|baj|bajta|bajti|o'clock)\b/.test(t);
    const hasSeparator = /\d{1,2}[:.]\d{2}/.test(t);

    // "5 baje" is ambiguous without AM/PM.
    if (hasBaje && hour >= 1 && hour <= 12) return null;

    if (!hasSeparator && hour >= 1 && hour <= 12) return null;
  }

  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function normalizeSlot(slot='') {
  const p = parseTimeText(slot);
  return p || String(slot).trim().toLowerCase();
}
function slotDisplayList(slots=[]) { return slots.join(', '); }

function todaySlots(settings) {
  const tz = settings?.timezone || 'Asia/Kolkata';
  const now = new Date();
  const wd = now.toLocaleDateString('en-US', { weekday: 'short', timeZone: tz });
  const isWeekend = wd === 'Sat' || wd === 'Sun';
  const weekend = Array.isArray(settings?.availableSlotsWeekend) ? settings.availableSlotsWeekend : [];
  const weekday = Array.isArray(settings?.availableSlotsWeekday) ? settings.availableSlotsWeekday : [];
  const fallback = Array.isArray(settings?.availableSlots) ? settings.availableSlots : [];
  const hardDefault = ['10:00 AM','11:00 AM','12:00 PM','2:00 PM','4:00 PM','6:00 PM'];
  if (isWeekend && weekend.length) return weekend;
  if (!isWeekend && weekday.length) return weekday;
  if (fallback.length) return fallback;
  return hardDefault;
}


const inboundChatQueues = new Map();

function queueChatMessage(jid, task) {
  const previous = inboundChatQueues.get(jid) || Promise.resolve();

  const current = previous
    .catch(() => {})
    .then(task);

  inboundChatQueues.set(jid, current);

  current.finally(() => {
    if (inboundChatQueues.get(jid) === current) {
      inboundChatQueues.delete(jid);
    }
  }).catch(() => {});

  return current;
}

async function handleConversationFlow(jid, text) {
  const db = readDb();
  const active = db.conversations[jid];

  // Allow location questions during an active booking without losing progress
  if (active) {
    const activeLocationKeywords = [
      'location', 'google maps', 'google map', 'maps link', 'map link',
      'address', 'directions', 'where are you', 'where is your',
      'how to reach', 'share your location',
      'kahan', 'kaha', 'kidhar', 'clinic kahan hai',
      'address bhejo', 'location bhejo', 'map bhejo',
      'rasta batao', 'kaise pahunchna hai',
      'kothay', 'apnader clinic kothay', 'thikana',
      'location pathan', 'map pathan', 'kibhabe jabo'
    ];

    const activeLocationText = normalizeText(text);

    const isLocationQuestion = activeLocationKeywords.some(keyword =>
      activeLocationText.includes(normalizeText(keyword))
    );

    if (isLocationQuestion) {
      const activeContact = db.contacts?.[jid] || {};
      const activeLanguage = activeContact.preferredLanguage || 'english';

      const address = String(db.settings?.businessAddress || '').trim();
      const mapsLink = String(db.settings?.googleMapsLink || '').trim();
      const businessName = String(db.settings?.businessName || 'our business').trim();

      let locationReply;

      if (!address && !mapsLink) {
        locationReply = activeLanguage === 'benglish'
          ? 'Dukkho, amader business-er thikana ekhono set kora hoyni.'
          : activeLanguage === 'hinglish'
            ? 'Sorry, business ka address abhi set nahi hai.'
            : 'Sorry, the business location is not configured yet.';
      } else {
        const locationParts = [];

        if (address) {
          const label = activeLanguage === 'benglish'
            ? `${businessName}-er thikana:`
            : activeLanguage === 'hinglish'
              ? `${businessName} ka address:`
              : `${businessName} address:`;

          locationParts.push(`${label} ${address}`);
        }

        if (mapsLink) {
          locationParts.push(`Google Maps: ${mapsLink}`);
        }

        locationReply = locationParts.join('\n');
      }

      await sendText(jid, applyBotIntro(locationReply, activeContact));

      // Do not delete or reset the active booking conversation.
      return true;
    }
  }

  const switchFlow = detectFlow(text);
  if (active && switchFlow && switchFlow !== active.flowId) {
    const explicitSwitch = isExplicitFlowSwitch(text) || !!mapNumericChoice(text);
    if (!explicitSwitch) {
      const flow = CONVERSATION_FLOWS[active.flowId];
      const step = flow?.steps?.[active.stepIndex];
      if (step) {
        await sendText(jid, `Please continue this booking first. ${step.question}\nIf you want to change service, reply: MENU`);
        return true;
      }
    }
    db.conversations[jid] = { flowId: switchFlow, stepIndex: 0, answers: {}, startedAt: now() };
    writeDb(db);
    await sendText(jid, applyBotIntro(CONVERSATION_FLOWS[switchFlow].steps[0].question));
    return true;
  }
  if (active && CONVERSATION_FLOWS[active.flowId]) {
    const t = normalizeText(text);
    if (['menu','main menu','cancel','stop','start over','restart','reset'].includes(t)) {
      delete db.conversations[jid];
      writeDb(db);
      await sendText(jid, applyBotIntro(mainMenuText(), {}, true));
      return true;
    }
    const flow = CONVERSATION_FLOWS[active.flowId];
    const step = flow.steps[active.stepIndex];
    const db2 = readDb();
    if (step.key === 'time' && db2.settings?.slotsEnabled) {
      const slots = todaySlots(db2.settings || {});
      const t = normalizeText(text);
      let matched = null;
      if (/^\d+$/.test(t)) {
        const idx = Math.max(1, parseInt(t,10)) - 1;
        if (idx >= 0 && idx < slots.length) matched = slots[idx];
      }
      if (!matched) {
        const userNorm = normalizeSlot(text);
        matched = slots.find(s => normalizeSlot(s) === userNorm) || null;
      }
      if (!matched) {
        const numbered = slots.map((s,i)=>`${i+1}) ${s}`).join(', ');
        await sendText(jid, `Please choose an available time slot from these options: ${numbered}`);
        return true;
      }
      active.answers[step.key] = matched;
    
} else if (step.key === 'date') {
  const lang = db.contacts?.[jid]?.preferredLanguage || 'english';
  const answer = normalizeText(text);

  const yesWords = [
    'yes', 'y', 'haan', 'han', 'ha', 'ji',
    'sahi', 'correct', 'theek', 'thik', 'theek hai',
    'thik hai', 'ekdom'
  ];

  const noWords = [
    'no', 'n', 'nahi', 'nahin', 'na',
    'wrong', 'galat', 'bhul', 'vul'
  ];

  const pendingDate = active.answers.pendingDate;

  if (pendingDate) {
    if (yesWords.includes(answer)) {
      active.answers.date = pendingDate;
      delete active.answers.pendingDate;
    } else if (noWords.includes(answer)) {
      delete active.answers.pendingDate;
      db.conversations[jid] = active;
      writeDb(db);

      const retry = {
        hinglish: 'Theek hai. Aap kis date par appointment chahte hain?',
        benglish: 'Thik ache. Apni kon date-e appointment chan?',
        english: 'Okay. Which date would you prefer?'
      };

      await sendText(jid, retry[lang] || retry.english);
      return true;
    } else {
      const retryYesNo = {
        hinglish: 'Kripya YES ya NO mein jawab dein.',
        benglish: 'Doya kore YES ba NO bolun.',
        english: 'Please reply YES or NO.'
      };

      await sendText(jid, retryYesNo[lang] || retryYesNo.english);
      return true;
    }
  } else {
const appointmentInput = parseAppointmentDateTime(text);
const d = appointmentInput.date;

if (appointmentInput.hasClock && appointmentInput.time) {
  active.answers.pendingRequestedTime = appointmentInput.time;
  delete active.answers.pendingTimeAmbiguous;
} else if (appointmentInput.ambiguousTime) {
  active.answers.pendingTimeAmbiguous = true;
  active.answers.pendingRequestedTime = null;
} else {
  delete active.answers.pendingRequestedTime;
  delete active.answers.pendingTimeAmbiguous;
}

if (appointmentInput.period) {
  active.answers.pendingRequestedPeriod = appointmentInput.period;
} else {
  delete active.answers.pendingRequestedPeriod;
}
    if (!d) {
      const invalidDate = {
        hinglish: 'Kripya valid date batayein, jaise Saturday, Kal ya 15/11/2026.',
        benglish: 'Doya kore valid date bolun, jemon Saturday, Kal ba 15/11/2026.',
        english: 'Please enter a valid date, such as Saturday, Tomorrow or 15/11/2026.'
      };

      await sendText(jid, invalidDate[lang] || invalidDate.english);
      return true;
    }

    active.answers.pendingDate = d;
    db.conversations[jid] = active;
    writeDb(db);

    const dateLabel = new Intl.DateTimeFormat('en-IN', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'Asia/Kolkata'
    }).format(new Date(`${d}T12:00:00+05:30`));

    const confirmation = {
      hinglish: `Aapki appointment ${dateLabel} ke liye hai. Kya ye date sahi hai? YES ya NO reply karein.`,
      benglish: `Apnar appointment ${dateLabel}-er jonno. Date-ti ki thik? YES ba NO bolun.`,
      english: `Your appointment date is ${dateLabel}. Is this correct? Please reply YES or NO.`
    };

    await sendText(jid, confirmation[lang] || confirmation.english);
    return true;
  }
} else if (step.key === 'phone') {
      const ph = parsePhoneText(text);
      if (!ph) {
        await sendText(jid, 'Please enter a valid phone number with country code, e.g. 919876543210.');
        return true;
      }
      active.answers[step.key] = ph;
    
} else if (step.key === 'name' && active.flowId === 'clinic_appointment') {
  const lang = db.contacts[jid]?.preferredLanguage || 'english';
  const answer = normalizeText(text);

  const pendingName = active.answers.pendingName;

  if (pendingName) {
    const yesWords = [
      'yes', 'y', 'yeah', 'yep', 'haan', 'ha', 'han',
      'ji', 'sahi', 'correct', 'right', 'theek', 'thik',
      'theek hai', 'thik hai', 'hya', 'hy', 'ekdom'
    ];

    const noWords = [
      'no', 'n', 'nope', 'nahi', 'nahin', 'na',
      'galat', 'wrong', 'bhul', 'vul', 'not correct'
    ];

    if (yesWords.includes(answer)) {
      active.answers.name = pendingName;
      delete active.answers.pendingName;
    } else if (noWords.includes(answer)) {
      delete active.answers.pendingName;
      db.conversations[jid] = active;
      writeDb(db);

      const retry = {
        hinglish: 'Kripya patient ka naam dobara batayein.',
        benglish: 'Doya kore patient-er naam abar bolun.',
        english: 'Please enter the patient name again.'
      };

      await sendText(jid, retry[lang] || retry.english);
      return true;
    } else {
      const confirmAgain = {
        hinglish: 'Kripya YES ya NO mein jawab dein.',
        benglish: 'Doya kore YES ba NO bolun.',
        english: 'Please reply YES or NO.'
      };

      await sendText(jid, confirmAgain[lang] || confirmAgain.english);
      return true;
    }
  } else {
    
let candidate = String(text || '').trim().replace(/\s+/g, ' ');

candidate = candidate
  .replace(/^(?:my\s+name\s+is|myself\s+is|myself|i\s+am|i'm)\s+/i, '')
  .replace(/^(?:mera\s+naam|mera\s+nam|mera\s+name|amar\s+naam|amar\s+nam|amar\s+name|ami)\s+/i, '')
  .replace(/\s+(?:hai|hain|hoon|hu|is|ache|achi|achhi|bolchi)$/i, '')
  .replace(/[.,!?]+$/g, '')
  .trim();

    const cleanName = normalizeText(candidate);

    const blockedWords = [
      'yes', 'no', 'haan', 'ha', 'ji', 'ok', 'okay'
    ];

    const letters = candidate.match(/[A-Za-z]/g) || [];
    const validName =
      /^[A-Za-z][A-Za-z .'-]{1,59}$/.test(candidate) &&
      letters.length >= 2 &&
      !blockedWords.includes(cleanName);

    if (!validName) {
      const invalid = {
        hinglish: 'Kripya sahi naam likhein. Sirf letters use karein.',
        benglish: 'Doya kore shothik naam likhun. Shudhu letters use korun.',
        english: 'Please enter a valid name using letters only.'
      };

      await sendText(jid, invalid[lang] || invalid.english);
      return true;
    }

    active.answers.pendingName = candidate;
    db.conversations[jid] = active;
    writeDb(db);

    const confirmation = {
      hinglish: `Kya aapka naam ${candidate} hai? YES ya NO reply karein.`,
      benglish: `Apnar naam ${candidate}? YES ba NO reply korun.`,
      english: `Is your name ${candidate}? Please reply YES or NO.`
    };

    await sendText(jid, confirmation[lang] || confirmation.english);
    return true;
  }
} else if (step.key === 'concern' && active.flowId === 'clinic_appointment') {
  const concernText = String(text || '').trim();
  const normalizedConcern = normalizeText(concernText);
  const compactConcern = normalizedConcern.replace(/[^a-z0-9]/g, '');

  const vagueAnswers = [
    'ok', 'okay', 'nothing', 'none', 'no problem',
    'yes', 'no', '123', '1234', '12345'
  ];

  const obviousNoise = /^(asdf|asdfgh|asdasd|qwer|qwerty|zxcv|zxcvbn|hjkl|abc|abcd|test|testing)$/i.test(compactConcern);

  const invalidConcern =
    !/[a-z]/i.test(concernText) ||
    !/[aeiou]/i.test(concernText) ||
    compactConcern.length < 3 ||
    obviousNoise ||
    vagueAnswers.includes(normalizedConcern);

  if (invalidConcern) {
    const lang = db.contacts?.[jid]?.preferredLanguage || 'english';

    const messages = {
      hinglish: 'Kripya apni health problem batayein, jaise daant mein dard, sujan ya bleeding.',
      benglish: 'Doya kore apnar health problem-ta bolun, jemon daant-e betha, phola ba rokto pora.',
      english: 'Please describe your health concern, such as tooth pain, swelling or bleeding.'
    };

    await sendText(jid, messages[lang] || messages.english);
    return true;
  }

  active.answers[step.key] = concernText;

} else {


      const val = text.trim();
      if (val.length < 2) {
        await sendText(jid, `Please enter a valid ${step.key}.`);
        return true;
      }
      active.answers[step.key] = val;
    }
    active.stepIndex += 1;
    if (active.stepIndex < flow.steps.length) {
      db.conversations[jid] = active; writeDb(db);
      const nextStep = flow.steps[active.stepIndex];
      let q = renderTemplate(nextStep.question, active.answers);
      if (nextStep.key === 'time' && db2.settings?.slotsEnabled) {
        const slots = todaySlots(db2.settings || {});
        q += '\nAvailable slots: ' + slots.map((x,i)=>`${i+1}) ${x}`).join(', ');
        q += '\nReply with slot number or exact time.';
      }
      await sendText(jid, q);
      return true;
    }
    delete db.conversations[jid];
    const booking = {
      id: id('booking'),
      flowId: active.flowId,
      type: flow.name,
      jid,
      phone: cleanPhone(jid),
      name: active.answers.name || '',
      date: active.answers.date || '',
      time: active.answers.time || '',
      status: 'new',
      details: active.answers,
      createdAt: now()
    };
    db.bookings = [booking, ...(db.bookings || [])].slice(0, 500);
    writeDb(db);
    const tags = Array.from(new Set([...(db.contacts[jid]?.tags || []), flow.tag]));
    upsertContact(jid, { ...active.answers, tags, status: flow.status, notes: `${flow.name}: ${JSON.stringify(active.answers)}`, lastFlow: active.flowId, lastBookingId: booking.id });
   
const completionText = fillTemplate(flow.complete, active.answers);
const completionLanguage = db.contacts[jid]?.preferredLanguage || 'english';

const businessAddressForReply = String(db.settings?.businessAddress || '').trim();
const mapsLinkForReply = String(db.settings?.googleMapsLink || '').trim();

const addressLabel = completionLanguage === 'benglish'
  ? 'Business-er thikana:'
  : 'Business Address:';

const locationRows = [];

if (businessAddressForReply) {
  locationRows.push(`${addressLabel} ${businessAddressForReply}`);
}

if (mapsLinkForReply) {
  locationRows.push(`Google Maps: ${mapsLinkForReply}`);
}

const finalCompletionText = locationRows.length
  ? `${completionText}\n\n${locationRows.join('\n')}`
  : completionText;

await sendText(
  jid,
  applyBotIntro(finalCompletionText, db.contacts[jid] || active.answers)
);

    return true;
  }
  const flowId = detectFlow(text);
  if (flowId) {
    const flow = CONVERSATION_FLOWS[flowId];
    db.conversations[jid] = { flowId, stepIndex: 0, answers: {}, startedAt: now() };
    writeDb(db);
    await sendText(jid, applyBotIntro(flow.steps[0].question, {}, true));
    return true;
  }
  return false;
}

const defaultDb = () => ({
  contacts: {},
  messages: [],
  followUps: [],
  templates: [
    { id: 'welcome', name: 'Welcome', text: 'Hi {{name}}, thanks for contacting us. How can we help you today?' },
    { id: 'followup', name: 'Follow-up', text: 'Hi {{name}}, just following up on your enquiry. Are you available for a quick chat?' },
    { id: 'offer', name: 'Offer', text: 'Hi {{name}}, we have a special offer today. Reply YES to know more.' }
  ],
  campaigns: [],
  tasks: [],
  products: [],
  conversations: {},
  bookings: [],
  integrations: { googleSheetsWebhook: '', zapierWebhook: '', makeWebhook: '' },
  automations: [
    { id: 'welcome', type: 'welcome', enabled: true, message: WELCOME_MESSAGE },
    { id: 'greeting', type: 'greeting', enabled: true, keywords: ['hi', 'hello', 'hey', 'hii', 'hlo', 'namaste'], message: WELCOME_MESSAGE },
    { id: 'fallback', type: 'fallback', enabled: true, message: 'Thanks for your message. Please choose one option: BOOK, APPOINTMENT, DEMO, ORDER, or SUPPORT. A human agent can also assist you.' },
    { id: 'pricing', type: 'keyword', enabled: true, keyword: 'price', message: 'Please share your requirement and our team will send pricing shortly.' },
    { id: 'demo', type: 'keyword', enabled: true, keyword: 'demo', message: 'Sure — please share your preferred time for a demo.' }
  ],
  settings: { appName: APP_NAME, businessName: BUSINESS_NAME, botName: 'Assistant Bot', botIntroEnabled: true, introText: '', tone: 'professional', slotsEnabled: true, timezone: 'Asia/Kolkata', availableSlotsWeekday: ['10:00 AM','11:00 AM','12:00 PM','2:00 PM','4:00 PM','6:00 PM'], availableSlotsWeekend: ['11:00 AM','1:00 PM','3:00 PM','5:00 PM'], availableSlots: ['10:00 AM','11:00 AM','12:00 PM','2:00 PM','4:00 PM','6:00 PM'] }
});

function readDb() {
  try { return { ...defaultDb(), ...JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) }; }
  catch (_) { const db = defaultDb(); writeDb(db); return db; }
}
function writeDb(db) { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); }
function now() { return new Date().toISOString(); }
function normalizeJid(input) {
  const raw = String(input || '').trim();
  if (raw.includes('@')) return raw;
  const digits = raw.replace(/\D/g, '');
  if (!digits) throw new Error('Valid WhatsApp number is required');
  return `${digits}@s.whatsapp.net`;
}
function cleanPhone(jid) { return String(jid || '').replace('@s.whatsapp.net', '').replace('@g.us', ''); }
function extractText(message = {}) {
  const m = message.message || {};
  const content = m.ephemeralMessage?.message || m.viewOnceMessage?.message || m.viewOnceMessageV2?.message || m;
  return (
    content.conversation ||
    content.extendedTextMessage?.text ||
    content.imageMessage?.caption ||
    content.videoMessage?.caption ||
    content.buttonsResponseMessage?.selectedDisplayText ||
    content.buttonsResponseMessage?.selectedButtonId ||
    content.listResponseMessage?.title ||
    content.listResponseMessage?.singleSelectReply?.selectedRowId ||
    content.templateButtonReplyMessage?.selectedDisplayText ||
    content.templateButtonReplyMessage?.selectedId ||
    ''
  ).trim();
}

function shouldIgnoreJid(jid = '') {
  const normalizedJid = String(jid || '').toLowerCase();

  return (
    normalizedJid === 'status@broadcast' ||
    normalizedJid.endsWith('@g.us') ||
    normalizedJid.endsWith('@newsletter') ||
    normalizedJid.endsWith('@broadcast')
  );
}
function normalizeText(text = '') {
  return String(text).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}
function detectReplyLanguage(input = '') {
  const text = String(input).toLowerCase();
  const words = text.match(/[a-z]+/g) || [];

  const markers = {
    benglish: [
      'ami', 'amar', 'amake', 'apni', 'apnar',
      'tomar', 'tomake', 'kemon', 'bhalo', 'valo',
      'korte', 'korbo', 'korben', 'korun',
      'lagbe', 'hobe', 'ache', 'achhe',
      'ajke', 'kalke', 'kothay', 'koto',
      'chai', 'dhonnobad', 'bolun', 'janan',
      'parbo', 'ekhane', 'okhane'
    ],
    hinglish: [
      'mujhe', 'mera', 'meri', 'mere',
      'aap', 'aapko', 'apka', 'tum', 'tumhara',
      'hai', 'hain', 'kya', 'kaise', 'kab',
      'kahan', 'chahiye', 'karna', 'karo',
      'batao', 'bataiye', 'kal', 'aaj', 'abhi',
      'nahi', 'nahin', 'haan', 'theek',
      'kitna', 'kitne', 'kyun', 'kyu',
      'kripya', 'dard', 'daant', 'samay'
    ],
    english: [
      'please', 'could', 'would', 'should',
      'want', 'need', 'looking', 'available',
      'tomorrow', 'today', 'thanks', 'thank',
      'where', 'when', 'what', 'how',
      'your', 'you', 'my', 'we', 'can',
      'help', 'morning', 'evening'
    ]
  };

  const scores = {};

  for (const language of Object.keys(markers)) {
    scores[language] = words.filter(word =>
      markers[language].includes(word)
    ).length;
  }

  const highest = Math.max(...Object.values(scores));

  if (highest === 0) return null;

  const ranked = Object.entries(scores)
    .sort((a, b) => b[1] - a[1]);

  if (ranked[0][1] < 1) return null;

  // When scores are tied, retain the current language.
  if (ranked[0][1] === ranked[1][1]) return null;

  return ranked[0][0];
}

function isGreeting(text = '') {
  const clean = normalizeText(text);
  return ['hi','hello','hey','hii','hlo','namaste','good morning','good evening','good afternoon'].some(k => clean === k || clean.startsWith(k + ' '));
}

function csvEscape(value) { return '"' + String(value ?? '').replace(/"/g, '""') + '"'; }
async function postWebhook(url, payload) {
  if (!url) return;
  try {
    await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  } catch (e) { lastError = e.message; }
}
function resolveRoleFromToken(supplied = '') {
  if (!supplied) return null;
  if (supplied === API_KEY) return 'admin';
  if (STAFF_API_KEY && supplied === STAFF_API_KEY) return 'staff';
  if (VIEWER_API_KEY && supplied === VIEWER_API_KEY) return 'viewer';
  return null;
}
function roleRank(role = 'viewer') {
  if (role === 'admin') return 3;
  if (role === 'staff') return 2;
  return 1;
}
function requireAuth(req, res, next) {
  const supplied = req.headers['x-api-key'] || String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const role = resolveRoleFromToken(supplied);
  if (role) { req.userRole = role; return next(); }
  return res.status(401).json({ ok: false, error: 'Unauthorized' });
}
function requireRole(minRole = 'viewer') {
  return (req, res, next) => {
    const role = req.userRole || 'viewer';
    if (roleRank(role) >= roleRank(minRole)) return next();
    return res.status(403).json({ ok: false, error: `Forbidden: ${minRole} role required` });
  };
}
function requireSheetToken(req, res, next) {
  const supplied = req.query.token || req.headers['x-sheet-token'];
  if (supplied === SHEET_TOKEN || supplied === API_KEY) return next();
  return res.status(401).send('Unauthorized');
}
function upsertContact(jid, patch = {}) {
  const db = readDb();
  const existing = db.contacts[jid] || { jid, phone: cleanPhone(jid), status: 'new', tags: [], notes: '', value: '', source: 'whatsapp', nextFollowUpAt: '', createdAt: now() };
  db.contacts[jid] = { ...existing, ...patch, jid, phone: cleanPhone(jid), updatedAt: now() };
  writeDb(db);
  postWebhook(db.integrations?.googleSheetsWebhook || db.integrations?.zapierWebhook || db.integrations?.makeWebhook, { event: 'contact.updated', contact: db.contacts[jid] });
  return db.contacts[jid];
}
function addMessage(message) {
  const db = readDb();
  const saved = { ...message, timestamp: message.timestamp || now() };
  db.messages.unshift(saved);
  db.messages = db.messages.slice(0, 1000);
  writeDb(db);
  postWebhook(db.integrations?.googleSheetsWebhook || db.integrations?.zapierWebhook || db.integrations?.makeWebhook, { event: 'message.created', message: saved });
}

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
function id(prefix='id') { return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2,8)}`; }
function renderTemplate(text, contact = {}) {
  const db = readDb();
  const business = db.settings?.businessName || BUSINESS_NAME;
  const botName = db.settings?.botName || 'Assistant Bot';
  return String(text || '').replace(/{{\s*(\w+)\s*}}/g, (_, key) => key === 'business' ? business : (key === 'botName' ? botName : (contact[key] || contact.phone || '')));
}

function applyBotIntro(message, contact = {}, forceIntro = false) {
  const db = readDb();
  const enabled = db.settings?.botIntroEnabled !== false;
  const botName = db.settings?.botName || 'Assistant Bot';
  const base = professionalizeMessage(renderTemplate(message, contact), db.settings?.businessType || 'freelancer');
  if (!enabled) return base;
  const last = contact?.lastAutoReplyAt ? new Date(contact.lastAutoReplyAt).getTime() : 0;
  const shouldIntro = !last || (Date.now() - last > 12 * 60 * 60 * 1000);
  if (!forceIntro && !shouldIntro) return base;
  const tone = db.settings?.tone || 'professional';
  const custom = String(db.settings?.introText || '').trim();
  if (custom) return `${renderTemplate(custom, contact)} ${base}`.trim();
  const businessName = db.settings?.businessName || BUSINESS_NAME;
  const brand = botName || businessName;
  if (tone === 'formal') return `Hello${contact?.name ? ' ' + contact.name : ''}. Welcome to ${brand}. ${base}`;
  if (tone === 'friendly') return `Hi${contact?.name ? ' ' + contact.name : ''}! Welcome to ${brand}. ${base}`;
  return `Hi${contact?.name ? ' ' + contact.name : ''}, welcome to ${brand}. ${base}`;
}

function professionalizeMessage(message = '', businessType = 'freelancer') {
  const text = String(message || '').trim();
  if (!text) return text;

  const normalizers = {
    doctor: t => t.replace(/team will confirm shortly\.?/gi, 'our clinic team will confirm your appointment shortly.'),
    restaurant: t => t.replace(/team will confirm shortly\.?/gi, 'our reservations team will confirm shortly.'),
    tutor: t => t.replace(/team will confirm shortly\.?/gi, 'our academic coordinator will confirm shortly.'),
    salon: t => t.replace(/team will confirm shortly\.?/gi, 'our salon desk will confirm shortly.'),
    realestate: t => t.replace(/team will confirm shortly\.?/gi, 'our property advisor will confirm shortly.'),
    ecommerce: t => t.replace(/team will confirm shortly\.?/gi, 'our support team will confirm shortly.'),
    freelancer: t => t.replace(/team will confirm shortly\.?/gi, 'I will confirm the next steps shortly.')
  };

  let out = (normalizers[businessType] || (x => x))(text);
  out = out.replace(/\s{2,}/g, ' ').trim();
  if (!/[.!?]$/.test(out)) out += '.';
  return out;
}

function analytics(db) {
  const contacts = Object.values(db.contacts);
  const byStatus = contacts.reduce((a,c)=>{a[c.status||'new']=(a[c.status||'new']||0)+1;return a;},{});
  const byTag = contacts.flatMap(c=>c.tags||[]).reduce((a,t)=>{a[t]=(a[t]||0)+1;return a;},{});
  const today = new Date().toISOString().slice(0,10);
  return {
    contacts: contacts.length,
    messages: db.messages.length,
    inbound: db.messages.filter(m=>!m.fromMe).length,
    outbound: db.messages.filter(m=>m.fromMe).length,
    dueFollowUps: contacts.filter(c=>c.nextFollowUpAt && String(c.nextFollowUpAt).slice(0,10) <= today).length,
    campaigns: db.campaigns.length,
    bookings: (db.bookings || []).length,
    byStatus,
    byTag
  };
}

let sock = null;
let connection = 'starting';
let qrRaw = null;
let qrDataUrl = null;
let lastError = null;
let qrUpdatedAt = null;
let startedAt = now();
let reconnectTimer = null;

async function clearAuthState() {
  try {
    await fsp.rm(AUTH_DIR, { recursive: true, force: true });
    await fsp.mkdir(AUTH_DIR, { recursive: true });
  } catch (e) { lastError = 'clearAuthState: ' + e.message; }
}

async function forceReconnectFresh() {
  try {
    if (sock) {
      try { await sock.ws?.close?.(); } catch (_) {}
      try { await sock.end?.(new Error('force reconnect')); } catch (_) {}
    }
  } catch (_) {}
  qrRaw = null;
  qrDataUrl = null;
  connection = 'starting';
  await startWhatsApp();
}

async function forceNewQrSession() {
  try {
    if (sock) {
      try { await sock.logout(); } catch (_) {}
      try { await sock.ws?.close?.(); } catch (_) {}
      try { await sock.end?.(new Error('new qr requested')); } catch (_) {}
    }
  } catch (_) {}
  await clearAuthState();
  qrRaw = null;
  qrDataUrl = null;
  connection = 'starting';
  await startWhatsApp();
}


const processedMessageIds = new Set();
const lastReplyByJid = new Map();
const lastOutboundByJid = new Map();
function shouldSkipDuplicateMessage(msgId) {
  if (!msgId) return false;
  if (processedMessageIds.has(msgId)) return true;
  processedMessageIds.add(msgId);
  if (processedMessageIds.size > 5000) {
    const arr = Array.from(processedMessageIds).slice(-2500);
    processedMessageIds.clear();
    arr.forEach(x => processedMessageIds.add(x));
  }
  return false;
}
function canReplyNow(jid, message, minGapMs = 250) {
  const nowMs = Date.now();
  const lastTime = lastReplyByJid.get(jid) || 0;
  const lastMsg = lastOutboundByJid.get(jid) || '';
  if (nowMs - lastTime < minGapMs && String(lastMsg) === String(message)) return false;
  lastReplyByJid.set(jid, nowMs);
  lastOutboundByJid.set(jid, String(message));
  return true;
}



function localizeClinicReply(message, language = 'english') {
  if (language === 'english') return message;

  const dictionary = {
    hinglish: [
      ['Please choose an option:', 'Kripya ek option chunein:'],
      ['Tap or type any one keyword above.', 'Upar diya gaya koi bhi keyword type karein.'],
      ['Sure, please share patient name.', 'Ji, patient ka naam batayein.'],
      ['Patient age?', 'Patient ki age batayein.'],
      ['Please briefly describe the health concern.', 'Kripya apni health problem thodi batayein.'],
      ['Preferred appointment date?', 'Aap kis date par appointment chahte hain?'],
      ['Preferred time?', 'Aapko kaunsa time theek rahega?'],
      ['Please share patient name, age, concern, preferred date/time, and contact number.', 'Kripya patient ka naam, age, problem, preferred date/time aur contact number batayein.'],
      ['Please enter a valid date in DD/MM/YYYY format, e.g. 25/05/2026.', 'Kripya date DD/MM/YYYY format mein bhejein, jaise 25/05/2026.'],
      ['Clinic timings are 10 AM–7 PM. Please share your preferred slot.', 'Clinic ka timing 10 AM se 7 PM hai. Apna preferred time batayein.'],
      ['Please enter a valid phone number with country code, e.g. 919876543210.', 'Kripya country code ke saath valid phone number bhejein.'],
      ['our clinic team will confirm your appointment shortly.', 'hamari clinic team jald appointment confirm karegi.']
    ],
    benglish: [
      ['Please choose an option:', 'Doya kore ekta option beche nin:'],
      ['Tap or type any one keyword above.', 'Uporer jekono ekta keyword type korun.'],
      ['Sure, please share patient name.', 'Ji, patient-er naam bolun.'],
      ['Patient age?', 'Patient-er boyosh koto?'],
      ['Please briefly describe the health concern.', 'Doya kore health problem-ta ektu bolun.'],
      ['Preferred appointment date?', 'Apni kon date-e appointment chan?'],
      ['Preferred time?', 'Apnar kon shomoy subidha hobe?'],
      ['Please share patient name, age, concern, preferred date/time, and contact number.', 'Patient-er naam, boyosh, problem, pochonder date/time ebong contact number din.'],
      ['Please enter a valid date in DD/MM/YYYY format, e.g. 25/05/2026.', 'Doya kore DD/MM/YYYY format-e date din, jemon 25/05/2026.'],
      ['Clinic timings are 10 AM–7 PM. Please share your preferred slot.', 'Clinic-er shomoy shokal 10ta theke sondhe 7ta. Apnar pochonder shomoy bolun.'],
      
      ['Available slots:', 'Available slot-gulo:'],
      ['Reply with slot number or exact time.', 'Slot number ba exact time diye reply korun.'],
      ['Please choose an available time slot from these options:', 'Doya kore ei available slot-gulor moddhe ekta beche nin:'],
      ['Please enter a valid phone number with country code, e.g. 919876543210.', 'Doya kore country code-shoho valid phone number din.'],
      ['our clinic team will confirm your appointment shortly.', 'amader clinic team taratari appointment confirm korbe.']
    ]
  };

  let output = String(message || '');

  // Dynamic Benglish appointment confirmation
  if (language === 'benglish') {
    const bookingMatch = output.match(
      /Thanks\s+(.+?)\.\s+Your appointment request for\s+(.+?)\s+at\s+(.+?)\s+is saved\./i
    );

    if (bookingMatch) {
      const [, patientName, appointmentDate, appointmentTime] = bookingMatch;

      return `Dhonnobad ${patientName}. Apnar appointment request ${appointmentDate} tarikh-e ${appointmentTime} shomoy save hoyeche. Amader clinic team shighroi appointment confirm korbe.`;
    }
  }

  for (const [english, translated] of (dictionary[language] || [])) {
    output = output.replaceAll(english, translated);
  }

  return output;
}

async function sendText(to, message) {
  if (!sock || connection !== 'open') throw new Error('WhatsApp is not connected. Scan QR first.');
  const target = normalizeJid(to);const db = readDb();
const contact = db.contacts[target] || {};

const outgoingMessage = db.settings?.businessType === 'doctor'
  ? localizeClinicReply(message, contact.preferredLanguage || 'english')
  : message;
 if (!canReplyNow(target, outgoingMessage)) return { to: target, id: 'throttled' };
  const result = await sock.sendMessage(target, { text: outgoingMessage });
 upsertContact(target, { lastMessage: outgoingMessage, lastDirection: 'outbound' });
 addMessage({ id: result?.key?.id, jid: target, phone: cleanPhone(target), fromMe: true, text: outgoingMessage, type: 'text' });
}

function formatRestaurantMenu(products = []) {
  if (!products.length) return '';
  const lines = products.map((p, i) => `${i + 1}. ${p.name}${p.price ? ` - ₹${p.price}` : ''}${p.category ? ` (${p.category})` : ''}`);
  return ['Today\'s Menu:', ...lines, '', 'Reply with item name + quantity to place order.'].join('\n');
}

async function runAutomations(jid, text, previousContact = null) {
  const db = readDb();
  const contact = previousContact || db.contacts[jid] || {};
  const lower = text.toLowerCase();

  // Business location questions
  
const locationKeywords = [
  // English
  'location', 'google maps', 'google map', 'maps link', 'map link',
  'directions', 'address', 'where are you', 'where are you located',
  'where is your clinic', 'where is the clinic',
  'how can i reach you', 'how do i reach you',
  'how to reach', 'share your location', 'send your location',
  'share your address', 'send me the address',
  'nearest landmark', 'landmark', 'map please',
  
  // Hinglish
  'kahan', 'kaha', 'kidhar', 'clinic kahan hai',
  'clinic kaha hai', 'clinic kidhar hai',
  'aapka address', 'aapka location',
  'address batao', 'address bhejo',
  'location bhejo', 'location share karo',
  'map bhejo', 'map link bhejo',
  'rasta batao', 'kaise pahuchu', 'kaise pahunchna hai',
  'wahan kaise jana hai', 'nearest landmark kya hai',
  
  // Benglish
  'kothay', 'apnader clinic kothay',
  'apnader location kothay', 'apnader address ki',
  'clinic er thikana', 'clinic-er thikana',
  'thikana kothay', 'thikana pathan',
  'location pathan', 'map pathan',
  'map link din', 'kibhabe jabo',
  'rasta bolben', 'kachhe kon landmark ache'
];


  const normalizedLocationQuery = normalizeText(text);

  const asksBusinessLocation = locationKeywords.some(keyword =>
    normalizedLocationQuery.includes(normalizeText(keyword))
  );

  if (asksBusinessLocation) {
    const address = String(db.settings?.businessAddress || '').trim();
    const mapsLink = String(db.settings?.googleMapsLink || '').trim();
    const businessName = String(db.settings?.businessName || 'our business').trim();
    const language = contact.preferredLanguage || 'english';

    let locationMessage;

    if (!address && !mapsLink) {
      locationMessage = language === 'benglish'
        ? 'Dukkho, amader business-er thikana ekhono set kora hoyni.'
        : language === 'hinglish'
          ? 'Sorry, business ka address abhi set nahi hai.'
          : 'Sorry, the business address has not been set yet.';
    } else {
      const locationLines = [];

      if (address) {
        if (language === 'benglish') {
          locationLines.push(`${businessName}-er thikana: ${address}`);
        } else if (language === 'hinglish') {
          locationLines.push(`${businessName} ka address: ${address}`);
        } else {
          locationLines.push(`${businessName} address: ${address}`);
        }
      }

      if (mapsLink) {
        locationLines.push(`Google Maps: ${mapsLink}`);
      }

      locationMessage = locationLines.join('\n');
    }

    await sendText(jid, applyBotIntro(locationMessage, contact));
    upsertContact(jid, { lastAutoReplyAt: now() });
    return;
  }

  if (db.settings?.businessType === 'restaurant') {
    const products = (db.products || []).filter(p => p.available !== false);
    const clean = normalizeText(text);
    const matchedProduct = products.find(p => normalizeText(p.name) === clean);
    if (matchedProduct) {
      await sendText(jid, applyBotIntro(`Great choice. How many \"${matchedProduct.name}\" would you like to order?`, contact));
      upsertContact(jid, { lastAutoReplyAt: now() });
      return;
    }
  }

  let fallback = null;
  for (const rule of db.automations.filter(r => r.enabled)) {
    if (rule.type === 'fallback') { fallback = rule; continue; }
    if (rule.type === 'welcome' && !contact.welcomedAt) {
      await sendText(jid, applyBotIntro(rule.message + '\n\n' + mainMenuText(), contact));
      upsertContact(jid, { welcomedAt: now(), menuShownAt: now(), lastAutoReplyAt: now() });
      return;
    }
    if (rule.type === 'greeting') {
      const keys = rule.keywords || ['hi', 'hello', 'hey'];
      const clean = normalizeText(text);
      if (isGreeting(text) || keys.some(k => clean === normalizeText(k) || clean.startsWith(normalizeText(k) + ' '))) {
        await sendText(jid, applyBotIntro(rule.message, contact));
        upsertContact(jid, { lastAutoReplyAt: now() });
        return;
      }
    }
    if (rule.type === 'keyword' && rule.keyword) {
      const kw = normalizeText(String(rule.keyword));
      const clean = normalizeText(text);
      const kwRegex = new RegExp(`(^|\\s)${kw.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}(\\s|$)`);
      if (clean === kw || kwRegex.test(clean)) {
        let outbound = rule.message;
        if (db.settings?.businessType === 'restaurant' && kw === 'menu') {
          const menuText = formatRestaurantMenu(db.products || []);
          if (menuText) outbound = menuText;
        }
        await sendText(jid, applyBotIntro(outbound, contact));
        upsertContact(jid, { lastAutoReplyAt: now() });
        return;
      }
    }
  }
  if (fallback) {
    const recentlyMenu = contact?.menuShownAt && (Date.now() - new Date(contact.menuShownAt).getTime() < 5*60*1000);
    if (!recentlyMenu) {
      const fallbackText = [fallback.message || 'Thanks for your message.', '', mainMenuText()].join('\n');
      await sendText(jid, applyBotIntro(fallbackText, contact));
      upsertContact(jid, { lastAutoReplyAt: now(), menuShownAt: now() });
    }
  }
}

async function startWhatsApp() {
  clearTimeout(reconnectTimer);
  connection = 'starting';
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();

  sock = makeWASocket({
    version,
    auth: state,
    printQRInTerminal: false,
    browser: [APP_NAME, 'Chrome', '1.0.0'],
    logger: P({ level: process.env.LOG_LEVEL || 'silent' })
  });

  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', async ({ connection: state, lastDisconnect, qr }) => {
    if (qr) {
      qrRaw = qr;
      qrDataUrl = await QRCode.toDataURL(qr, { width: 460, margin: 2, errorCorrectionLevel: 'M' });
      qrUpdatedAt = now();
      connection = 'qr';
    }
    if (state) connection = state;
    if (state === 'open') { qrRaw = null; qrDataUrl = null; lastError = null; }
    if (state === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      lastError = lastDisconnect?.error?.message || String(lastDisconnect?.error || 'Disconnected');
      if (code !== DisconnectReason.loggedOut) reconnectTimer = setTimeout(() => startWhatsApp().catch(console.error), 5000);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages }) => {
    for (const m of messages || []) {
      const remoteJid = m.key?.remoteJid;
      const text = extractText(m);
      if (!remoteJid || shouldIgnoreJid(remoteJid) || !text) continue;
      const fromMe = !!m.key?.fromMe;
      if (shouldSkipDuplicateMessage(m.key?.id)) continue;
      const existingContact = readDb().contacts[remoteJid] || {};

const detectedLanguage = fromMe ? null : detectReplyLanguage(text);
const preferredLanguage =
  detectedLanguage || existingContact.preferredLanguage || 'english';

upsertContact(remoteJid, {
  lastMessage: text,
  lastDirection: fromMe ? 'outbound' : 'inbound',
  lastInboundAt: fromMe ? existingContact.lastInboundAt : now(),
  preferredLanguage
});
      const savedMsg = { id: m.key?.id, jid: remoteJid, phone: cleanPhone(remoteJid), fromMe, text, type: 'text' };
      addMessage(savedMsg);
      if (!fromMe) {
        const normalized = normalizeText(text);
        const hasActiveConversation = !!readDb().conversations?.[remoteJid];
        const allowedShort = hasActiveConversation || isGreeting(normalized) || ['book','appointment','demo','property','support','order'].includes(normalized);
        if (normalized.length < 2 && !allowedShort) continue;
        
queueChatMessage(remoteJid, async () => {
  const handled = await handleConversationFlow(remoteJid, text);

  if (!handled) {
    await runAutomations(remoteJid, text, existingContact);
  }
}).catch(err => {
  lastError = err.stack || err.message;
  console.error('[AUTO_REPLY_ERROR]', err);
});
       }
    }
  });
}

app.use(cors());
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('/health', (req, res) => res.json({ ok: true, app: APP_NAME, connection, dataDir: DATA_DIR, startedAt, timestamp: now() }));
app.get('/api/status', requireAuth, (req, res) => { const db = readDb(); res.json({ ok: true, connection, qrAvailable: !!qrDataUrl, qrUpdatedAt, lastError, startedAt, automations: db.automations?.length || 0, activeConversations: Object.keys(db.conversations || {}).length, hasSocket: !!sock }); });
app.get('/qr.png', (req, res) => {
  if (!qrDataUrl) return res.status(404).json({ ok: false, error: 'QR not available', connection });
  const img = Buffer.from(qrDataUrl.replace(/^data:image\/png;base64,/, ''), 'base64');
  res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': img.length });
  res.end(img);
});



app.get('/sheets/contacts.csv', requireSheetToken, (req, res) => {
  const rows = Object.values(readDb().contacts);
  const headers = ['phone','name','status','tags','source','value','nextFollowUpAt','notes','lastMessage','updatedAt'];
  const csv = [headers.join(','), ...rows.map(c => headers.map(h => csvEscape(Array.isArray(c[h]) ? c[h].join('|') : c[h])).join(','))].join('\n');
  res.setHeader('content-type', 'text/csv; charset=utf-8');
  res.send(csv);
});
app.get('/sheets/messages.csv', requireSheetToken, (req, res) => {
  const rows = readDb().messages;
  const headers = ['timestamp','phone','fromMe','text','type','id'];
  const csv = [headers.join(','), ...rows.map(m => headers.map(h => csvEscape(m[h])).join(','))].join('\n');
  res.setHeader('content-type', 'text/csv; charset=utf-8');
  res.send(csv);
});

app.get('/sheets/bookings.csv', requireSheetToken, (req, res) => {
  const rows = readDb().bookings || [];
  const headers = ['createdAt','type','status','phone','name','date','time','details'];
  const csv = [headers.join(','), ...rows.map(b => headers.map(h => csvEscape(h === 'details' ? JSON.stringify(b.details || {}) : b[h])).join(','))].join('\n');
  res.setHeader('content-type', 'text/csv; charset=utf-8');
  res.send(csv);
});

app.get('/api/sheets-links', requireAuth, (req, res) => {
  const base = `${req.protocol}://${req.get('host')}`;
  res.json({
    ok: true,
    contactsCsv: `${base}/sheets/contacts.csv?token=${encodeURIComponent(SHEET_TOKEN)}`,
    messagesCsv: `${base}/sheets/messages.csv?token=${encodeURIComponent(SHEET_TOKEN)}`,
    bookingsCsv: `${base}/sheets/bookings.csv?token=${encodeURIComponent(SHEET_TOKEN)}`,
    contactsFormula: `=IMPORTDATA("${base}/sheets/contacts.csv?token=${SHEET_TOKEN}")`,
    messagesFormula: `=IMPORTDATA("${base}/sheets/messages.csv?token=${SHEET_TOKEN}")`,
    bookingsFormula: `=IMPORTDATA("${base}/sheets/bookings.csv?token=${SHEET_TOKEN}")`
  });
});

app.get('/api/messages', requireAuth, (req, res) => res.json({ ok: true, messages: readDb().messages }));
app.get('/api/contacts', requireAuth, (req, res) => {
  const db = readDb();
  let contacts = Object.values(db.contacts);
  if (req.query.status) contacts = contacts.filter(c => c.status === req.query.status);
  if (req.query.tag) contacts = contacts.filter(c => (c.tags || []).includes(req.query.tag));
  if (req.query.q) { const q = String(req.query.q).toLowerCase(); contacts = contacts.filter(c => JSON.stringify(c).toLowerCase().includes(q)); }
  res.json({ ok: true, contacts });
});
app.get('/api/contacts.csv', requireAuth, (req, res) => {
  const rows = Object.values(readDb().contacts);
  const headers = ['phone','name','status','tags','source','value','nextFollowUpAt','notes','lastMessage','updatedAt'];
  const csv = [headers.join(','), ...rows.map(c => headers.map(h => csvEscape(Array.isArray(c[h]) ? c[h].join('|') : c[h])).join(','))].join('\n');
  res.setHeader('content-type', 'text/csv');
  res.setHeader('content-disposition', 'attachment; filename=contacts.csv');
  res.send(csv);
});
app.post('/api/contacts', requireAuth, requireRole('staff'), (req, res) => {
  try {
    const id = normalizeJid(req.body.jid || req.body.phone || req.body.to);
    const contact = upsertContact(id, req.body);
    res.json({ ok: true, contact });
  } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
});
app.delete('/api/contacts/:jid', requireAuth, requireRole('staff'), (req, res) => {
  const db = readDb();
  delete db.contacts[normalizeJid(req.params.jid)];
  writeDb(db);
  res.json({ ok: true });
});
app.get('/api/followups', requireAuth, (req, res) => {
  const db = readDb();
  const contacts = Object.values(db.contacts).filter(c => c.nextFollowUpAt).sort((a,b) => String(a.nextFollowUpAt).localeCompare(String(b.nextFollowUpAt)));
  res.json({ ok: true, followUps: contacts });
});
app.post('/api/followups', requireAuth, requireRole('staff'), (req, res) => {
  try {
    const id = normalizeJid(req.body.jid || req.body.phone || req.body.to);
    const contact = upsertContact(id, { nextFollowUpAt: req.body.nextFollowUpAt || req.body.date, followUpNote: req.body.note || req.body.followUpNote || '' });
    res.json({ ok: true, contact });
  } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
});


app.post('/api/quick-setup', requireAuth, requireRole('admin'), (req, res) => {
  const db = readDb();
  const businessType = req.body.businessType || 'freelancer';
  const preset = BUSINESS_PRESETS[businessType] || BUSINESS_PRESETS.freelancer;
  db.settings = {
    ...(db.settings || {}),
    botName: req.body.botName || db.settings?.botName || 'Assistant Bot',
    businessName: req.body.businessName || db.settings?.businessName || BUSINESS_NAME,
    businessAddress: String(req.body.businessAddress || db.settings?.businessAddress || '').trim(),
googleMapsLink: String(req.body.googleMapsLink || db.settings?.googleMapsLink || '').trim(),
    introText: req.body.introText || 'Hi, welcome to {{botName}}.',
    botIntroEnabled: true,
    tone: 'professional'
  };
  db.automations = [...preset.automations];
  db.templates = [...preset.templates];
  db.settings.businessType = businessType;
  db.settings.businessTypeName = preset.name;
  writeDb(db);
  res.json({ ok: true, message: 'Quick setup applied', settings: db.settings, preset: preset.name });
});

app.get('/api/settings', requireAuth, (req, res) => res.json({ ok: true, settings: readDb().settings || {} }));
app.put('/api/settings', requireAuth, requireRole('admin'), (req, res) => {
  const db = readDb();
  db.settings = { ...(db.settings || {}), ...req.body, updatedAt: now() };
  writeDb(db);
  res.json({ ok: true, settings: db.settings });
});

app.get('/api/integrations', requireAuth, (req, res) => res.json({ ok: true, integrations: readDb().integrations }));
app.put('/api/integrations', requireAuth, requireRole('admin'), (req, res) => {
  const db = readDb();
  db.integrations = { ...db.integrations, ...req.body };
  writeDb(db);
  res.json({ ok: true, integrations: db.integrations });
});
app.get('/api/automations', requireAuth, (req, res) => res.json({ ok: true, automations: readDb().automations }));
app.put('/api/automations', requireAuth, requireRole('admin'), (req, res) => {
  const db = readDb();
  db.automations = Array.isArray(req.body.automations) ? req.body.automations : db.automations;
  writeDb(db);
  res.json({ ok: true, automations: db.automations });
});


app.get('/api/bookings', requireAuth, (req, res) => {
  let bookings = readDb().bookings || [];
  if (req.query.status) bookings = bookings.filter(b => b.status === req.query.status);
  if (req.query.type) bookings = bookings.filter(b => String(b.type).toLowerCase().includes(String(req.query.type).toLowerCase()));
  res.json({ ok: true, bookings });
});
app.put('/api/bookings/:id', requireAuth, requireRole('staff'), async (req, res) => {
  const db = readDb();
  let updatedBooking = null;
  db.bookings = (db.bookings || []).map(b => {
    if (b.id === req.params.id) {
      updatedBooking = { ...b, ...req.body, updatedAt: now() };
      return updatedBooking;
    }
    return b;
  });
  writeDb(db);

  try {
    if (updatedBooking?.jid && req.body?.status === 'confirmed') {
      
const confirmedBusinessType = db.settings?.businessType || 'freelancer';
const confirmedLanguage = db.contacts?.[updatedBooking.jid]?.preferredLanguage || 'english';
const confirmedPatientName = updatedBooking.name || '';
const confirmedBookingType = updatedBooking.type || 'booking';
const confirmedDate = updatedBooking.date || '';
const confirmedTime = updatedBooking.time || '';

let confirmedText;

const confirmedWhen = [confirmedDate, confirmedTime].filter(Boolean).join(' at ');

if (confirmedLanguage === 'hinglish') {
  confirmedText = `Dhanyavaad ${confirmedPatientName}! Aapki ${confirmedBookingType} ${confirmedWhen ? confirmedWhen + ' ke liye ' : ''}confirm ho gayi hai.`;
} else if (confirmedLanguage === 'benglish') {
  confirmedText = `Dhonnobad ${confirmedPatientName}! Apnar ${confirmedBookingType} ${confirmedWhen ? confirmedWhen + ' shomoy ' : ''}confirm hoyeche.`;
} else {
  confirmedText = `Thank you ${confirmedPatientName}. Your ${confirmedBookingType} is confirmed${confirmedWhen ? ' for ' + confirmedWhen : ''}.`;
}

const confirmedAddress = String(db.settings?.businessAddress || '').trim();
const confirmedMapsLink = String(db.settings?.googleMapsLink || '').trim();

const confirmedAddressLabel = confirmedLanguage === 'benglish'
  ? 'Business-er thikana:'
  : confirmedLanguage === 'hinglish'
    ? 'Business Address:'
    : 'Business Address:';

const confirmedLocationLines = [];

if (confirmedAddress) {
  confirmedLocationLines.push(`${confirmedAddressLabel} ${confirmedAddress}`);
}

if (confirmedMapsLink) {
  confirmedLocationLines.push(`Google Maps: ${confirmedMapsLink}`);
}

const confirmedMessage = [
  confirmedText,
  ...confirmedLocationLines,
  'We look forward to serving you.'
].join('\n\n');

await sendText(updatedBooking.jid, confirmedMessage);

    }
    if (updatedBooking?.jid && req.body?.status === 'cancelled') {
      const businessType = db.settings?.businessType || 'freelancer';
      const rebookKeyword = businessType === 'doctor' ? 'APPOINTMENT' : (businessType === 'restaurant' ? 'BOOK' : 'BOOK/APPOINTMENT');

      const language = db.contacts?.[updatedBooking.jid]?.preferredLanguage || 'english';
      const patientName = updatedBooking.name || '';
      let cancellationMessage;

      if (businessType === 'doctor' && language === 'hinglish') {
        cancellationMessage = `Hi ${patientName}, aapki clinic appointment cancel ho gayi hai. Naya slot choose karne ke liye APPOINTMENT reply karein.`;
      } else if (businessType === 'doctor' && language === 'benglish') {
        cancellationMessage = `Hi ${patientName}, apnar clinic appointment cancel kora hoyeche. Notun slot pete APPOINTMENT reply korun.`;
      } else {
        cancellationMessage = `Hi ${patientName}, your ${updatedBooking.type || 'request'} has been cancelled. If you want, reply ${rebookKeyword} to choose a new slot.`;
      }
await sendText(updatedBooking.jid, cancellationMessage);
    }
  } catch (e) {
    lastError = e.message;
  }

  res.json({ ok: true, booking: updatedBooking, bookings: db.bookings });
});
app.get('/api/bookings.csv', requireAuth, (req, res) => {
  const rows = readDb().bookings || [];
  const headers = ['createdAt','type','status','phone','name','date','time','details'];
  const csv = [headers.join(','), ...rows.map(b => headers.map(h => csvEscape(h === 'details' ? JSON.stringify(b.details || {}) : b[h])).join(','))].join('\n');
  res.setHeader('content-type', 'text/csv');
  res.setHeader('content-disposition', 'attachment; filename=bookings.csv');
  res.send(csv);
});
app.get('/api/analytics', requireAuth, (req, res) => {
  const db = readDb();
  res.json({ ok: true, analytics: analytics(db) });
});


app.get('/api/options', requireAuth, (req, res) => {
  const db = readDb();
  res.json({
    ok: true,
    menu: ['BOOK','APPOINTMENT','DEMO','PROPERTY','SUPPORT'],
    timezone: db.settings?.timezone || 'Asia/Kolkata',
    slots: todaySlots(db.settings || {})
  });
});

app.get('/api/flows', requireAuth, (req, res) => res.json({ ok: true, flows: Object.entries(CONVERSATION_FLOWS).map(([id, f]) => ({ id, name: f.name, intents: f.intents, steps: f.steps })) }));
app.get('/api/presets', requireAuth, (req, res) => res.json({ ok: true, presets: Object.entries(BUSINESS_PRESETS).map(([id, p]) => ({ id, name: p.name, tags: p.tags })) }));
app.post('/api/presets/apply', requireAuth, requireRole('admin'), (req, res) => {
  const presetId = req.body.preset || req.body.id;
  const preset = BUSINESS_PRESETS[presetId];
  if (!preset) return res.status(404).json({ ok: false, error: 'Preset not found' });
  const db = readDb();
  const keepExisting = req.body.keepExisting !== false;
  db.automations = keepExisting ? [...preset.automations, ...db.automations.filter(a => !preset.automations.some(p => p.id === a.id))] : preset.automations;
  db.templates = keepExisting ? [...preset.templates, ...db.templates.filter(t => !preset.templates.some(p => p.id === t.id))] : preset.templates;
  db.settings = { ...db.settings, businessType: presetId, businessTypeName: preset.name };
  writeDb(db);
  res.json({ ok: true, preset: { id: presetId, name: preset.name }, automations: db.automations, templates: db.templates });
});
app.get('/api/templates', requireAuth, (req, res) => res.json({ ok: true, templates: readDb().templates }));
app.post('/api/templates', requireAuth, requireRole('admin'), (req, res) => {
  const db = readDb();
  const template = { id: req.body.id || id('tpl'), name: req.body.name || 'Untitled', text: req.body.text || '' };
  db.templates = [template, ...db.templates.filter(t => t.id !== template.id)];
  writeDb(db);
  res.json({ ok: true, template });
});

app.put('/api/templates/:id', requireAuth, requireRole('admin'), (req, res) => {
  const db = readDb();
  db.templates = db.templates.map(t => t.id === req.params.id ? { ...t, name: req.body.name || t.name, text: req.body.text || t.text, updatedAt: now() } : t);
  writeDb(db);
  res.json({ ok: true, templates: db.templates });
});

app.delete('/api/templates/:id', requireAuth, requireRole('admin'), (req, res) => {
  const db = readDb();
  db.templates = db.templates.filter(t => t.id !== req.params.id);
  writeDb(db);
  res.json({ ok: true });
});
app.get('/api/products', requireAuth, (req, res) => res.json({ ok: true, products: readDb().products || [] }));
app.post('/api/products', requireAuth, requireRole('admin'), (req, res) => {
  const db = readDb();
  const product = {
    id: req.body.id || id('prd'),
    name: String(req.body.name || '').trim(),
    price: String(req.body.price || '').trim(),
    category: String(req.body.category || '').trim(),
    available: req.body.available !== false,
    updatedAt: now(),
    createdAt: req.body.id ? undefined : now()
  };
  if (!product.name) return res.status(400).json({ ok: false, error: 'Product name is required' });
  db.products = [product, ...(db.products || []).filter(p => p.id !== product.id)].slice(0, 500);
  writeDb(db);
  res.json({ ok: true, product, products: db.products });
});
app.delete('/api/products/:id', requireAuth, requireRole('admin'), (req, res) => {
  const db = readDb();
  db.products = (db.products || []).filter(p => p.id !== req.params.id);
  writeDb(db);
  res.json({ ok: true, products: db.products });
});

app.get('/api/tasks', requireAuth, (req, res) => res.json({ ok: true, tasks: readDb().tasks }));
app.post('/api/tasks', requireAuth, requireRole('staff'), (req, res) => {
  const db = readDb();
  const task = { id: req.body.id || id('task'), title: req.body.title || 'Follow up', phone: req.body.phone || '', dueAt: req.body.dueAt || req.body.date || '', done: !!req.body.done, createdAt: now() };
  db.tasks = [task, ...db.tasks.filter(t => t.id !== task.id)];
  writeDb(db);
  res.json({ ok: true, task });
});
app.put('/api/tasks/:id', requireAuth, requireRole('staff'), (req, res) => {
  const db = readDb();
  db.tasks = db.tasks.map(t => t.id === req.params.id ? { ...t, ...req.body, updatedAt: now() } : t);
  writeDb(db);
  res.json({ ok: true, tasks: db.tasks });
});
app.get('/api/campaigns', requireAuth, (req, res) => res.json({ ok: true, campaigns: readDb().campaigns }));
app.post('/api/campaigns', requireAuth, requireRole('staff'), async (req, res) => {
  const db = readDb();
  const contacts = Object.values(db.contacts);
  let recipients = Array.isArray(req.body.recipients) ? req.body.recipients : [];
  if (!recipients.length && req.body.tag) recipients = contacts.filter(c => (c.tags || []).includes(req.body.tag)).map(c => c.jid);
  if (!recipients.length && req.body.status) recipients = contacts.filter(c => c.status === req.body.status).map(c => c.jid);
  const template = db.templates.find(t => t.id === req.body.templateId);
  const rawMessage = req.body.message || template?.text || '';
  const delayMs = Math.max(Number(req.body.delayMs || 3000), 1500);
  const campaign = { id: id('camp'), name: req.body.name || 'Campaign', createdAt: now(), recipients: recipients.length, sent: 0, failed: 0, results: [] };
  db.campaigns.unshift(campaign); writeDb(db);
  for (const to of recipients) {
    try {
      const target = normalizeJid(to); const contact = readDb().contacts[target] || { phone: cleanPhone(target) };
      const result = await sendText(target, renderTemplate(rawMessage, contact));
      campaign.sent++; campaign.results.push({ to: target, ok: true, id: result.id });
    } catch (e) { campaign.failed++; campaign.results.push({ to, ok: false, error: e.message }); }
    const latest = readDb(); latest.campaigns = latest.campaigns.map(c => c.id === campaign.id ? campaign : c); writeDb(latest);
    await sleep(delayMs);
  }
  res.json({ ok: true, campaign });
});
app.post('/api/send', requireAuth, requireRole('staff'), async (req, res) => {
  try { res.json({ ok: true, result: await sendText(req.body.to || req.body.phone || req.body.jid, req.body.message || req.body.text) }); }
  catch (e) { res.status(409).json({ ok: false, error: e.message, connection }); }
});
app.post('/api/broadcast', requireAuth, requireRole('staff'), async (req, res) => {
  const recipients = Array.isArray(req.body.recipients) ? req.body.recipients : [];
  const message = String(req.body.message || '').trim();
  const delayMs = Math.max(Number(req.body.delayMs || 2500), 1500);
  if (!recipients.length || !message) return res.status(400).json({ ok: false, error: 'recipients[] and message are required' });
  const results = [];
  for (const to of recipients) {
    try { results.push({ to, ok: true, result: await sendText(to, message) }); }
    catch (e) { results.push({ to, ok: false, error: e.message }); }
    await sleep(delayMs);
  }
  res.json({ ok: true, results });
});
app.post('/api/reconnect', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    const mode = String(req.body?.mode || 'fresh').toLowerCase();
    if (mode === 'new-qr' || mode === 'fresh' || mode === 'force') await forceNewQrSession();
    else await forceReconnectFresh();
    res.json({ ok: true, mode, connection, qrAvailable: !!qrDataUrl });
  } catch (e) {
    lastError = e.message;
    res.status(500).json({ ok: false, error: e.message });
  }
});
app.post('/api/logout', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    if (sock) {
      try { await sock.logout(); } catch (_) {}
      try { await sock.ws?.close?.(); } catch (_) {}
      try { await sock.end?.(new Error('logout')); } catch (_) {}
    }
    await clearAuthState();
    qrRaw = null;
    qrDataUrl = null;
    connection = 'CLOSED';
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.listen(PORT, () => console.log(`${APP_NAME} running on port ${PORT}`));
if (process.env.SKIP_WA_START === '1') {
  connection = 'disabled-for-test';
  console.log('WhatsApp startup skipped for tests');
} else {
  startWhatsApp().catch(err => { lastError = err.message; console.error(err); });
}
