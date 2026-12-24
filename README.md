# SIRI ENTERPRISES – Ortho Tools Billing & Inventory Management System

Production full-stack **Online + Offline Dual-Mode** GST Billing, Inventory, Purchases, Customer & Payment Management System built exclusively for **SIRI ENTERPRISES** (*House of Ortho Tools*), Vijayawada, Andhra Pradesh.

- **Owner Handover Guide (Daily Operations):** [docs/OWNER_DAILY_GUIDE.md](./docs/OWNER_DAILY_GUIDE.md)
- **Offline GST Numbering & CA Compliance Reference:** [docs/OFFLINE_GST_COMPLIANCE.md](./docs/OFFLINE_GST_COMPLIANCE.md)
- **Live Cloud Web App:** https://siri-enterprises-billing.vercel.app

## Architecture

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons, Recharts
- **Backend:** Node.js, Express, TypeScript, Zod validation, Helmet, CSRF Origin Guard, Rate Limiting, HTTP-only Cookie JWT Sessions
- **Online Database:** Neon Serverless PostgreSQL + Drizzle ORM (`drizzle-kit` SQL migrations, full ACID transactions)
- **Offline Local Database:** SQLite (`better-sqlite3`, WAL + `FULL` synchronous durability, FTS5 full-text search across 9,556+ ortho SKUs, SHA-256 verified hot backups, bidirectional FIFO sync & conflict resolution)
- **Cloud Deployment:** Vercel (Static SPA from `dist/` + Serverless Express API at `api/index.ts`; never loads local SQLite)
- **Windows Desktop Runtime:** `server/desktop.ts` + one-click launchers in `desktop/` (single-instance lockfile, offline static SPA serving, graceful WAL-flush shutdown, Desktop shortcuts, safe updater)
- **Access Control:** Strict **Single Owner** authentication (no staff registration or multi-role bloat)

## Quick Start (Windows Business Desktop)

1. Double-click **`SIRI ENTERPRISES Billing`** on your Desktop (or run `desktop\Start SIRI ENTERPRISES.bat`).
2. Check server, sync, and backup status anytime with **`SIRI Billing Status`**.
3. Shut down cleanly before powering off your laptop with **`Stop SIRI Billing`**.

## Local Development

1. Copy `.env.example` to `.env` and set your Neon `DATABASE_URL` and a strong `JWT_SECRET` (≥ 32 characters).
2. Install dependencies: `npm install`
3. Run PostgreSQL migrations & seed (first time only): `npm run db:migrate && npm run db:seed`
4. Start development servers (API on `:4005`, Vite frontend on `:5175`): `npm run dev`
5. Build production bundle (required for offline desktop): `npm run build`

## Verification Suites

- `npm run test:all` — Online Auth, CSV, GST, Cart & Live Neon E2E
- `npm run test:offline-phase2` / `test:offline-phase3` / `test:offline-phase4` — SQLite durability, offline billing, sync, conflicts & backups
- `npm run test:workflow-phase5` — Full 11-checkpoint Online + Offline business workflow reconciliation
- `npm run test:editability` — Complete 18-module Online + Offline editability & sync verification
- `npm run test:security-phase6` — Security headers, CSRF, path confinement, rate limiting, SQLi/XSS & restore audit
- `npm run test:desktop-phase7` — Windows desktop runtime, single-instance lock, SPA offline serving & shortcuts

## Security Notes

- Never commit `.env`, `data/`, `*.db`, or expose `DATABASE_URL` / `JWT_SECRET` in source code.
- Passwords are hashed using `bcryptjs` (12 salt rounds) with constant-time failure handling.
- Sessions use `HttpOnly`, `SameSite=Lax`, `Secure` (HTTPS production) signed JWT cookies with automatic revocation on password change.
- Mutating API endpoints enforce Origin/Referer CSRF validation and `Cache-Control: no-store`.
