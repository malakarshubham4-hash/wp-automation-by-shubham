# ReplySetu — Universal WhatsApp Automation SaaS

> **Aapka Business, Ab Smart!**

ReplySetu is a production-ready, multi-tenant WhatsApp Automation & CRM SaaS built on **Node.js, Express, Baileys, and PostgreSQL** (with zero n8n dependency and optional AI escalation).

## Core Architecture

- **Backend**: Native Node.js + Express (`src/server.js`)
- **WhatsApp Engine**: Multi-tenant `@whiskeysockets/baileys` (`src/whatsapp/manager.js`) with isolated per-business session directories, single-socket lock, exponential backoff reconnection, group/status/newsletter/broadcast filtering, and durable per-customer ordered queues (`src/whatsapp/queue.js`).
- **Database**: PostgreSQL (`pg` Pool via `DATABASE_URL`), with embedded PostgreSQL (`@electric-sql/pglite`) fallback for zero-config local dev & automated tests.
- **Human-First Automation**: Rule-based FAQs, Rate Lists, Keyword rules, Business Presets, and step-by-step confirmation flows run first (`src/automation/engine.js`). Optional AI escalation is disabled by default and only used when explicitly enabled for unmatched complex queries.
- **Business Modules**:
  - **Dental / Clinic Module** (`src/automation/dental.js`): Multi-language (English, Hinglish, Hindi, Benglish), 6-field patient intake, summary + customer confirmation, `pending`-only saving, transactional double-booking lock, staff-only confirmation, and medical emergency escalation.
  - **Restaurant Module** (`src/automation/restaurant.js`): Menu categories, Veg/Non-Veg labels, PDF menu upload (`src/utils/pdf-menu.js`) with extraction & owner approval staging, food orders, and table reservations.
  - **Universal Modules**: Shared Inbox (human takeover, bot pause/resume, internal staff notes), Contacts/CRM, Pipeline, Campaigns, Templates, Rate Lists, FAQs, Analytics, Audit Logs, and Super Admin Console.

## Quick Start (Local)

```bash
npm install
cp .env.example .env
npm start
```

Open `http://localhost:3000`.
- Default Super Admin: `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` from `.env` (defaults: `superadmin@replysetu.local` / `Maharaj@Admin2026!`)
- Default Business Admin: `admin@replysetu.local` / `Maharaj@123` (override with `DEFAULT_ADMIN_PASSWORD` and change immediately in production).

## Migrating Legacy `crm.json` to PostgreSQL

```bash
npm run migrate:json -- /path/to/crm.json
```

The migration script preserves the original JSON file intact.

## Running Automated Tests

```bash
npm run check
```

This runs syntax checks (`src/server.js`, `public/app.js`), structural smoke tests, API backward-compatibility smoke tests, and the full integration test suite (`test/run-all-tests.js`).

## Linux VPS Deployment

1. Provision PostgreSQL database and set `DATABASE_URL`, `JWT_SECRET`, `SHEET_TOKEN`, `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD` in `.env`.
2. Start the process with PM2 (`ecosystem.config.js` / `ops/ecosystem.config.js`) or systemd (`ops/replysetu.service` / `deploy/replysetu.service`). Use a single Node.js instance (`instances: 1`) so Baileys WebSocket sessions remain owned cleanly.
3. Configure Nginx reverse proxy using `ops/nginx.conf` (or `deploy/nginx-replysetu.conf`) and enable SSL via Certbot.
4. Or deploy using the included `Dockerfile` (mount `/var/lib/replysetu` as persistent storage and set `.env` variables).
5. Schedule daily PostgreSQL + Baileys auth session backups using `ops/backup.sh` and verify restoration with `ops/restore.sh`.
