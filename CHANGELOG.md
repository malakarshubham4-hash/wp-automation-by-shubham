# Changelog

## [2.1.0] - 2026-12-05
### Fixed (Restaurant WhatsApp Order Flow & Validation)
- Added natural Hinglish default introduction and returning-customer greeting in `src/automation/engine.js`, never storing greetings as customer names or auto-starting orders on `"Hi"`/`"Hello"`.
- Added strict customer name validation (`validateCustomerName`) in `src/utils/text.js` rejecting greetings (`Hello`, `Hi`, `Namaste`), menu queries (`Menu batao`), order keywords, numbers-only, and special characters while supporting multi-word names.
- Fixed menu query handling (`isMenuQuery`) both before and mid-flow (`Menu batao`, `Menu dikhao`, `Kya available hai?`, `Price kya hai?`, `Food list bhejo`) so menu requests display configured items/prices without adding query text as an order item.
- Added `matchMenuProduct` supporting exact, partial, numeric menu index, unavailable-item rejection, and ambiguous-item clarification.
- Added strict quantity validation (`parseQuantityText`, rejecting `0`, negative numbers, invalid text, and values > 50) and multi-item cart totals calculation (`computeOrderTotals`).
- Added explicit `DELIVERY_OR_PICKUP` and `DELIVERY_ADDRESS` states (`parseDeliveryMode`, `validateDeliveryAddress`) so `"Self"`, `"Pickup"`, and `"Takeaway"` set `orderType: 'pickup'` without treating `"Self"` as a delivery address.
- Added strict Indian mobile number validation (`parseIndianMobile`) accepting 10-digit, `+91`, and `91` formats while rejecting 13-digit numbers, alphabetic strings, invalid prefixes, repeated digits, and WhatsApp `@lid` JIDs.
- Implemented idempotent pending order submission (`idempotency_key` unique index) and controlled order statuses (`pending`, `accepted`, `rejected`, `preparing`, `ready`, `out_for_delivery`, `completed`, `cancelled`) with staff assignment, internal notes, verified revenue analytics, and Hinglish staff approval/rejection notifications.
- Added `test/restaurant-suite.js` covering all 46 Part 23 test scenarios.

## [2.0.0] - 2026-12-05
- Upgraded codebase to BOT MAHARAJ multi-tenant SaaS with PostgreSQL (`pg` + `@electric-sql/pglite`), RBAC (`super_admin`, `business_admin`, `staff`, `viewer`), Dental Clinic 6-field + double-booking lock workflow, Restaurant PDF menu extraction & review staging, Shared Inbox human takeover/pause/resume, BOT MAHARAJ black & royal gold dashboard, and VPS deployment/backup scripts.
