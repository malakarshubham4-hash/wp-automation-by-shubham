const ALL_MODULES = [
  { key: 'whatsapp_automation', name: 'WhatsApp Automation', description: 'Rule-based WhatsApp bot flows, greetings & auto-replies' },
  { key: 'crm', name: 'CRM & Pipeline', description: 'Contacts, lead statuses, tags, and pipeline board' },
  { key: 'inbox', name: 'Shared WhatsApp Inbox', description: 'Live customer threads, manual replies, human takeover & notes' },
  { key: 'leads', name: 'Leads & Follow-ups', description: 'Lead tracking, follow-up reminders, and tasks' },
  { key: 'faq', name: 'FAQ Knowledge Base', description: 'Multi-language rule-based FAQ auto-responses' },
  { key: 'rate_lists', name: 'Rate Lists', description: 'Service & pricing directory for customers' },
  { key: 'products', name: 'Products / Menu', description: 'Product catalog or restaurant menu with PDF import' },
  { key: 'appointments', name: 'Dental / Clinic Appointments', description: 'Appointment booking, slot locks, calendar & reminders' },
  { key: 'bookings', name: 'Table & Service Bookings', description: 'Table reservations, salon/demo/visit bookings' },
  { key: 'orders', name: 'Restaurant & Store Orders', description: 'WhatsApp food/product order capture & staff approval' },
  { key: 'campaigns', name: 'Campaigns & Broadcasts', description: 'Rate-limited segmented WhatsApp campaigns' },
  { key: 'templates', name: 'Message Templates', description: 'Reusable templated messages with variables' },
  { key: 'automations', name: 'Automation Rules', description: 'Keyword, welcome, greeting & fallback rules' },
  { key: 'analytics', name: 'Analytics & Reports', description: 'Message, booking, order and conversion metrics' },
  { key: 'staff', name: 'Staff Management', description: 'Business staff, viewer accounts & assignments' },
  { key: 'ai_escalation', name: 'Optional AI Escalation', description: 'Optional AI fallback for genuinely complex unmatched queries' }
];

const DEFAULT_MODULES_BY_TYPE = {
  doctor: ['whatsapp_automation', 'crm', 'inbox', 'leads', 'faq', 'rate_lists', 'appointments', 'templates', 'automations', 'analytics', 'staff'],
  dental_clinic: ['whatsapp_automation', 'crm', 'inbox', 'leads', 'faq', 'rate_lists', 'appointments', 'templates', 'automations', 'analytics', 'staff'],
  medical_clinic: ['whatsapp_automation', 'crm', 'inbox', 'leads', 'faq', 'rate_lists', 'appointments', 'templates', 'automations', 'analytics', 'staff'],
  restaurant: ['whatsapp_automation', 'crm', 'inbox', 'leads', 'faq', 'rate_lists', 'products', 'bookings', 'orders', 'campaigns', 'templates', 'automations', 'analytics', 'staff'],
  salon: ['whatsapp_automation', 'crm', 'inbox', 'leads', 'faq', 'rate_lists', 'bookings', 'appointments', 'campaigns', 'templates', 'automations', 'analytics', 'staff'],
  tutor: ['whatsapp_automation', 'crm', 'inbox', 'leads', 'faq', 'rate_lists', 'bookings', 'campaigns', 'templates', 'automations', 'analytics', 'staff'],
  coaching: ['whatsapp_automation', 'crm', 'inbox', 'leads', 'faq', 'rate_lists', 'bookings', 'campaigns', 'templates', 'automations', 'analytics', 'staff'],
  realestate: ['whatsapp_automation', 'crm', 'inbox', 'leads', 'faq', 'rate_lists', 'bookings', 'campaigns', 'templates', 'automations', 'analytics', 'staff'],
  ecommerce: ['whatsapp_automation', 'crm', 'inbox', 'leads', 'faq', 'rate_lists', 'products', 'orders', 'campaigns', 'templates', 'automations', 'analytics', 'staff'],
  freelancer: ['whatsapp_automation', 'crm', 'inbox', 'leads', 'faq', 'rate_lists', 'products', 'bookings', 'appointments', 'orders', 'campaigns', 'templates', 'automations', 'analytics', 'staff'],
  other: ['whatsapp_automation', 'crm', 'inbox', 'leads', 'faq', 'rate_lists', 'products', 'bookings', 'appointments', 'orders', 'campaigns', 'templates', 'automations', 'analytics', 'staff']
};

const BUSINESS_PRESETS = {
  restaurant: {
    name: 'Restaurant / Cafe',
    tags: ['reservation', 'delivery', 'menu', 'order', 'catering'],
    slots: {
      weekday: ['12:00 PM', '1:00 PM', '2:00 PM', '7:00 PM', '8:00 PM', '9:00 PM'],
      weekend: ['12:00 PM', '1:00 PM', '2:00 PM', '7:00 PM', '8:00 PM', '9:00 PM', '10:00 PM']
    },
    automations: [
      { id: 'restaurant_welcome', type: 'welcome', enabled: true, message: 'Welcome to {{business}}. Please reply MENU for today\'s menu, ORDER to place a food order, or BOOK for a table reservation.' },
      { id: 'restaurant_greeting', type: 'greeting', enabled: true, keywords: ['hi', 'hello', 'hey', 'hii', 'hlo', 'namaste'], message: 'Welcome to {{business}}! Reply MENU for menu, ORDER to place an order, or BOOK for table reservation.' },
      { id: 'restaurant_fallback', type: 'fallback', enabled: true, message: 'Thank you for contacting {{business}}. Please reply MENU, ORDER, or BOOK so we can assist you quickly. Our staff can also reply shortly.' },
      { id: 'restaurant_menu', type: 'keyword', enabled: true, keyword: 'menu', message: 'Here is our menu. Reply ORDER to start an order.' },
      { id: 'restaurant_book', type: 'keyword', enabled: true, keyword: 'book', message: 'Sure! Let us reserve a table for you. Reply BOOK to begin.' },
      { id: 'restaurant_delivery', type: 'keyword', enabled: true, keyword: 'delivery', message: 'Please reply ORDER to select items and share your delivery details.' }
    ],
    templates: [
      { id: 'restaurant_booking_confirm', name: 'Table Booking Confirmed', text: 'Hi {{name}}, your table booking at {{business}} is confirmed. We look forward to hosting you!' },
      { id: 'restaurant_order_followup', name: 'Order Follow-up', text: 'Hi {{name}}, hope you enjoyed your meal from {{business}}. Would you like to order again today?' }
    ],
    faqs: [
      { question: 'What are your restaurant timings?', answer: 'We are open daily from 11:30 AM to 11:00 PM.', category: 'timings', language: 'english' },
      { question: 'Do you offer home delivery?', answer: 'Yes! Reply ORDER to place a delivery order. Our team will confirm delivery availability and charges.', category: 'delivery', language: 'english' }
    ]
  },
  doctor: {
    name: 'Dental / Medical Clinic',
    tags: ['appointment', 'patient', 'follow-up', 'dental', 'report'],
    slots: {
      weekday: ['10:00 AM', '11:00 AM', '12:00 PM', '2:00 PM', '4:00 PM', '6:00 PM'],
      weekend: ['10:00 AM', '11:00 AM', '12:00 PM', '2:00 PM']
    },
    automations: [
      { id: 'doctor_welcome', type: 'welcome', enabled: true, message: 'Welcome to {{business}}. Please reply APPOINTMENT to request a dental/clinic visit, TIMING for clinic hours, or ADDRESS for clinic location.' },
      { id: 'doctor_greeting', type: 'greeting', enabled: true, keywords: ['hi', 'hello', 'hey', 'hii', 'hlo', 'namaste'], message: 'Hello, welcome to {{business}}. Reply APPOINTMENT to request a consultation, TIMING for clinic hours, or FEES for consultation charges.' },
      { id: 'doctor_fallback', type: 'fallback', enabled: true, message: 'Thank you for contacting {{business}}. Please reply APPOINTMENT, TIMING, FEES, or ADDRESS so we can assist you. Our clinic staff can also help shortly.' },
      { id: 'doctor_timing', type: 'keyword', enabled: true, keyword: 'timing', message: 'Clinic timings are Monday-Friday 10:00 AM - 7:00 PM, Saturday-Sunday 10:00 AM - 3:00 PM. Reply APPOINTMENT to request a slot.' },
      { id: 'doctor_emergency', type: 'keyword', enabled: true, keyword: 'emergency', message: 'If you have severe bleeding, facial swelling, trauma, chest pain, or breathing trouble, please visit the nearest emergency hospital immediately. Our clinic staff has been alerted.' }
    ],
    templates: [
      { id: 'doctor_reminder', name: 'Appointment Reminder', text: 'Hi {{name}}, reminder for your appointment at {{business}}. Please arrive 10 minutes early.' },
      { id: 'doctor_followup', name: 'Patient Follow-up', text: 'Hi {{name}}, checking in after your visit to {{business}}. Please reply if you need assistance.' }
    ],
    faqs: [
      { question: 'What are the clinic timings?', answer: 'Clinic hours are Mon-Fri 10:00 AM to 7:00 PM and Sat-Sun 10:00 AM to 3:00 PM.', category: 'timings', language: 'english' },
      { question: 'Clinic ka timing kya hai?', answer: 'Clinic Mon-Fri subah 10 AM se shaam 7 PM tak aur Sat-Sun subah 10 AM se dopahar 3 PM tak khula rehta hai.', category: 'timings', language: 'hinglish' },
      { question: 'Clinic koto shomoy khola thake?', answer: 'Clinic Shom-Shukro shokal 10ta theke sondhe 7ta ebong Shoni-Robi shokal 10ta theke dupur 3te porjonto khola thake.', category: 'timings', language: 'benglish' }
    ]
  },
  tutor: {
    name: 'Coaching / Tutor Centre',
    tags: ['student', 'demo', 'fees', 'batch'],
    slots: {
      weekday: ['4:00 PM', '5:00 PM', '6:00 PM', '7:00 PM', '8:00 PM'],
      weekend: ['10:00 AM', '11:00 AM', '12:00 PM', '5:00 PM', '6:00 PM']
    },
    automations: [
      { id: 'tutor_welcome', type: 'welcome', enabled: true, message: 'Welcome to {{business}}. Please reply DEMO to request a trial class, FEES for fee details, or BATCH for batch timings.' },
      { id: 'tutor_greeting', type: 'greeting', enabled: true, keywords: ['hi', 'hello', 'hey', 'hii', 'hlo', 'namaste'], message: 'Hi! Welcome to {{business}}. Reply DEMO for a trial class, FEES for fee structure, or BATCH for available batches.' },
      { id: 'tutor_fallback', type: 'fallback', enabled: true, message: 'Thank you for contacting {{business}}. Reply DEMO, FEES, or BATCH for quick guidance. Our academic coordinator will reply shortly.' },
      { id: 'tutor_fees', type: 'keyword', enabled: true, keyword: 'fees', message: 'Please check our rate list or share your class/subject so we can send exact fee details.' },
      { id: 'tutor_batch', type: 'keyword', enabled: true, keyword: 'batch', message: 'We have weekday evening and weekend morning batches. Reply DEMO to schedule a trial.' }
    ],
    templates: [
      { id: 'tutor_demo_reminder', name: 'Demo Reminder', text: 'Hi {{name}}, reminder for your demo class with {{business}}.' },
      { id: 'tutor_admission_followup', name: 'Admission Follow-up', text: 'Hi {{name}}, following up on admission after your trial class at {{business}}.' }
    ],
    faqs: [
      { question: 'Do you offer a free demo class?', answer: 'Yes! Reply DEMO to book a trial session. Our coordinator will confirm your slot.', category: 'demo', language: 'english' }
    ]
  },
  salon: {
    name: 'Salon / Spa',
    tags: ['booking', 'package', 'bridal', 'repeat'],
    slots: {
      weekday: ['10:00 AM', '11:30 AM', '1:00 PM', '3:00 PM', '5:00 PM', '7:00 PM'],
      weekend: ['10:00 AM', '12:00 PM', '2:00 PM', '4:00 PM', '6:00 PM']
    },
    automations: [
      { id: 'salon_welcome', type: 'welcome', enabled: true, message: 'Welcome to {{business}}. Please reply BOOK for an appointment, PRICE for service rates, or BRIDAL for bridal packages.' },
      { id: 'salon_greeting', type: 'greeting', enabled: true, keywords: ['hi', 'hello', 'hey', 'hii', 'hlo', 'namaste'], message: 'Welcome to {{business}}! Reply BOOK for appointment, PRICE for service rates, or BRIDAL for bridal packages.' },
      { id: 'salon_fallback', type: 'fallback', enabled: true, message: 'Thank you for contacting {{business}}. Reply BOOK, PRICE, or BRIDAL. Our salon desk will reply shortly if needed.' },
      { id: 'salon_price', type: 'keyword', enabled: true, keyword: 'price', message: 'Tell us the service you want (haircut, facial, spa, bridal) or check our rate list.' },
      { id: 'salon_bridal', type: 'keyword', enabled: true, keyword: 'bridal', message: 'Congratulations! Please share your wedding date and location for bridal package options.' }
    ],
    templates: [
      { id: 'salon_appointment_reminder', name: 'Appointment Reminder', text: 'Hi {{name}}, reminder for your salon appointment at {{business}}.' },
      { id: 'salon_revisit', name: 'Revisit Offer', text: 'Hi {{name}}, we have a special offer for your next visit to {{business}}.' }
    ],
    faqs: []
  },
  realestate: {
    name: 'Real Estate / Property',
    tags: ['buyer', 'seller', 'rent', 'site-visit'],
    slots: {
      weekday: ['10:00 AM', '12:00 PM', '2:00 PM', '4:00 PM', '6:00 PM'],
      weekend: ['10:00 AM', '12:00 PM', '2:00 PM', '4:00 PM', '6:00 PM']
    },
    automations: [
      { id: 'realestate_welcome', type: 'welcome', enabled: true, message: 'Welcome to {{business}}. Reply BUY, RENT, SELL, or VISIT to schedule a property site visit.' },
      { id: 'realestate_greeting', type: 'greeting', enabled: true, keywords: ['hi', 'hello', 'hey', 'hii', 'hlo', 'namaste'], message: 'Welcome to {{business}}. Reply BUY, RENT, SELL, or VISIT and our property advisor will assist you.' },
      { id: 'realestate_fallback', type: 'fallback', enabled: true, message: 'Thank you for contacting {{business}}. Reply VISIT to schedule a site visit, or BUY/RENT with your requirements.' },
      { id: 'realestate_buy', type: 'keyword', enabled: true, keyword: 'buy', message: 'Please share your budget, preferred location, and property type.' },
      { id: 'realestate_rent', type: 'keyword', enabled: true, keyword: 'rent', message: 'Please share location, budget, and preferred move-in date.' }
    ],
    templates: [
      { id: 'realestate_site_visit', name: 'Site Visit Reminder', text: 'Hi {{name}}, reminder for your property site visit with {{business}}.' },
      { id: 'realestate_new_property', name: 'New Property Alert', text: 'Hi {{name}}, we found a property matching your requirement at {{business}}.' }
    ],
    faqs: []
  },
  ecommerce: {
    name: 'E-commerce / Online Store',
    tags: ['order', 'support', 'cod', 'repeat'],
    slots: {
      weekday: ['10:00 AM', '12:00 PM', '2:00 PM', '4:00 PM', '6:00 PM'],
      weekend: ['11:00 AM', '2:00 PM', '5:00 PM']
    },
    automations: [
      { id: 'ecommerce_welcome', type: 'welcome', enabled: true, message: 'Welcome to {{business}}. Reply CATALOG to view products, ORDER to place an order, or SUPPORT for help.' },
      { id: 'ecommerce_greeting', type: 'greeting', enabled: true, keywords: ['hi', 'hello', 'hey', 'hii', 'hlo', 'namaste'], message: 'Welcome to {{business}}! Reply CATALOG for products, ORDER to place an order, or SUPPORT for assistance.' },
      { id: 'ecommerce_fallback', type: 'fallback', enabled: true, message: 'Thank you for contacting {{business}}. Reply CATALOG, ORDER, or SUPPORT so we can help you quickly.' },
      { id: 'ecommerce_catalog', type: 'keyword', enabled: true, keyword: 'catalog', message: 'Please reply CATALOG or share the product category you need.' },
      { id: 'ecommerce_support', type: 'keyword', enabled: true, keyword: 'support', message: 'Please describe your issue along with your order ID. Our support staff will assist shortly.' }
    ],
    templates: [
      { id: 'ecommerce_order_confirm', name: 'Order Confirmed', text: 'Hi {{name}}, your order with {{business}} is confirmed. We will share tracking details soon.' },
      { id: 'ecommerce_repeat_offer', name: 'Repeat Offer', text: 'Hi {{name}}, special returning-customer offer from {{business}} today!' }
    ],
    faqs: []
  },
  freelancer: {
    name: 'Service Business / Universal',
    tags: ['lead', 'proposal', 'client', 'follow-up'],
    slots: {
      weekday: ['10:00 AM', '11:00 AM', '12:00 PM', '2:00 PM', '4:00 PM', '6:00 PM'],
      weekend: ['11:00 AM', '1:00 PM', '3:00 PM', '5:00 PM']
    },
    automations: [
      { id: 'freelancer_welcome', type: 'welcome', enabled: true, message: 'Thank you for contacting {{business}}. Reply BOOK, APPOINTMENT, DEMO, ORDER, or PRICE to get started.' },
      { id: 'freelancer_greeting', type: 'greeting', enabled: true, keywords: ['hi', 'hello', 'hey', 'hii', 'hlo', 'namaste'], message: 'Hi! Thanks for contacting {{business}}. Reply SERVICE for details, PRICE for rates, or APPOINTMENT to schedule a call.' },
      { id: 'freelancer_fallback', type: 'fallback', enabled: true, message: 'Thank you for your message. Reply BOOK, APPOINTMENT, DEMO, ORDER, or SUPPORT. A staff member can also assist you shortly.' },
      { id: 'freelancer_service', type: 'keyword', enabled: true, keyword: 'service', message: 'Please share what service you need, your goal, and timeline.' },
      { id: 'freelancer_price', type: 'keyword', enabled: true, keyword: 'price', message: 'Please check our rate list or share your requirements for a detailed estimate.' }
    ],
    templates: [
      { id: 'freelancer_proposal_followup', name: 'Proposal Follow-up', text: 'Hi {{name}}, following up on the proposal from {{business}}.' },
      { id: 'freelancer_project_update', name: 'Project Update', text: 'Hi {{name}}, quick update on your project with {{business}}:' }
    ],
    faqs: []
  }
};

const CONVERSATION_FLOWS = {
  clinic_appointment: {
    name: 'Dental / Clinic Appointment',
    intents: ['appointment', 'doctor appointment', 'book doctor', 'clinic appointment', 'consultation', 'dental', 'dentist', 'daant', 'tooth'],
    tag: 'appointment',
    status: 'qualified',
    steps: [
      { key: 'name', question: 'Please share the patient full name.' },
      { key: 'phone', question: 'Please share the WhatsApp or mobile number (with country code, e.g. 919876543210).' },
      { key: 'concern', question: 'Please describe your dental problem or required service (e.g. tooth pain, cleaning, checkup).' },
      { key: 'date', question: 'What is your preferred appointment date? (e.g. Tomorrow, Saturday, or 25/12/2026)' },
      { key: 'time', question: 'What is your preferred appointment time?' },
      { key: 'patientType', question: 'Are you a New patient or an Existing patient?' }
    ]
  },
  hotel_booking: {
    name: 'Table / Service Reservation',
    intents: ['book hotel', 'hotel booking', 'room booking', 'book room', 'book table', 'table booking', 'reservation', 'reserve table', 'book'],
    tag: 'booking',
    status: 'qualified',
    steps: [
      { key: 'name', question: 'Sure, I can help with a reservation. May I know your full name?' },
      { key: 'date', question: 'What date would you like to book for?' },
      { key: 'time', question: 'What time should we request?' },
      { key: 'people', question: 'For how many guests/people?' },
      { key: 'phone', question: 'Please share your contact number for staff confirmation.' }
    ]
  },
  product_order: {
    name: 'Restaurant / Product Order',
    intents: ['order', 'buy product', 'purchase', 'delivery', 'food order'],
    tag: 'order',
    status: 'qualified',
    steps: [
      { key: 'name', question: 'Sure! May I know your full name for the order?' },
      { key: 'items', question: 'What item(s) would you like to order? (Reply MENU to see items)' },
      { key: 'quantity', question: 'How many quantities/portions would you like?' },
      { key: 'address', question: 'Please share your delivery address or write PICKUP for self-pickup.' },
      { key: 'phone', question: 'Please share your contact number for order confirmation.' }
    ]
  },
  tutor_demo: {
    name: 'Demo / Trial Class',
    intents: ['demo class', 'free demo', 'book demo', 'trial class', 'demo'],
    tag: 'demo',
    status: 'qualified',
    steps: [
      { key: 'name', question: 'Sure! What is the student full name?' },
      { key: 'class', question: 'Which class/grade or level?' },
      { key: 'subject', question: 'Which subject or course is needed?' },
      { key: 'date', question: 'Preferred date for the demo?' },
      { key: 'time', question: 'Preferred demo time?' },
      { key: 'phone', question: 'Contact number for confirmation?' }
    ]
  },
  property_visit: {
    name: 'Property Site Visit',
    intents: ['site visit', 'property visit', 'visit property', 'buy property', 'rent property', 'visit'],
    tag: 'site-visit',
    status: 'qualified',
    steps: [
      { key: 'name', question: 'Sure, please share your full name.' },
      { key: 'location', question: 'Preferred property location?' },
      { key: 'budget', question: 'Budget range?' },
      { key: 'date', question: 'Preferred site visit date?' },
      { key: 'time', question: 'Preferred time?' },
      { key: 'phone', question: 'Contact number for advisor callback?' }
    ]
  }
};

BUSINESS_PRESETS.dental_clinic = BUSINESS_PRESETS.doctor;
BUSINESS_PRESETS.medical_clinic = BUSINESS_PRESETS.doctor;
BUSINESS_PRESETS.coaching = BUSINESS_PRESETS.tutor;
BUSINESS_PRESETS.other = BUSINESS_PRESETS.freelancer;

const DEFAULT_BUSINESS_CATEGORIES = [
  { key: 'doctor', label: 'Dental Clinic', preset: 'doctor' },
  { key: 'medical_clinic', label: 'Medical Clinic', preset: 'doctor' },
  { key: 'restaurant', label: 'Restaurant / Cafe', preset: 'restaurant' },
  { key: 'salon', label: 'Salon / Spa', preset: 'salon' },
  { key: 'realestate', label: 'Real Estate', preset: 'realestate' },
  { key: 'tutor', label: 'Coaching / Education', preset: 'tutor' },
  { key: 'ecommerce', label: 'E-commerce Store', preset: 'ecommerce' },
  { key: 'freelancer', label: 'Other Services', preset: 'freelancer' }
];

module.exports = {
  ALL_MODULES,
  DEFAULT_MODULES_BY_TYPE,
  DEFAULT_BUSINESS_CATEGORIES,
  BUSINESS_PRESETS,
  CONVERSATION_FLOWS
};
