# SIRI ENTERPRISES – Ortho Tools Billing & Inventory Management System

Production full-stack GST Billing, Inventory, Purchases, Customer & Payment Management Web Application built exclusively for **SIRI ENTERPRISES** (*House of Ortho Tools*), Vijayawada, Andhra Pradesh.

## Architecture

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons, Recharts
- **Backend:** Node.js, Express, TypeScript, Zod validation, Helmet, Cookie-based JWT Sessions
- **Database:** Neon Serverless PostgreSQL + Drizzle ORM (`drizzle-kit` SQL migrations, full ACID transactions)
- **Deployment:** Vercel (Static SPA from `dist/` + Serverless Express API at `api/index.ts`)
- **Access Control:** Strict **Single Owner** authentication (no staff registration or multi-role bloat)

## Quick Start (Local Development)

1. Copy `.env.example` to `.env` and set your Neon `DATABASE_URL` and `JWT_SECRET`:
   ```bash
   cp .env.example .env
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Run PostgreSQL migrations against your Neon database:
   ```bash
   npm run db:migrate
   ```
4. Seed default SIRI ENTERPRISES company profile and ortho product categories:
   ```bash
   npm run db:seed
   ```
5. Start development servers (API on `:4000`, Vite frontend on `:5173`):
   ```bash
   npm run dev
   ```
6. Open `http://localhost:5173` — if you did not set `OWNER_INITIAL_PASSWORD` before seeding, the app automatically guides you through the one-time **Owner Account Setup** screen (`/setup`), which permanently locks afterward.

## Security Notes

- Never commit `.env` or expose `DATABASE_URL` / `JWT_SECRET` in source code.
- Passwords are hashed using `bcryptjs` (12 salt rounds).
- Sessions are stored in `HttpOnly`, `SameSite=Lax`, `Secure` (production) signed JWT cookies.
- Changing or resetting the Owner password automatically invalidates older session tokens.
- Password reset tokens are stored only as SHA-256 hashes with a 30-minute single-use TTL.
