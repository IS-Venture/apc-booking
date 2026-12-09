# APC Studio Platform

Booking, bridal quoting, payments and messaging for APC Studio (Ana Paula Celis), a makeup studio in Guadalajara, Mexico. Full spec: docs/spec.md. Setup: SETUP.md. What is built and what is not: REPORT.md. Read the relevant section before changing a module.

@AGENTS.md

## Stack
Next.js 16 App Router + TypeScript, Tailwind, Postgres (Supabase in production) with RLS, Drizzle ORM (queries) + hand-written SQL migrations, Stripe Mexico, Zernio API v2, Claude API, Resend, Vercel (+ Cron). Tests: Vitest (unit + integration against Postgres), Playwright (e2e).

## Commands
- pnpm dev / pnpm build / pnpm lint / pnpm typecheck
- pnpm test (unit) / pnpm test:integration (needs Postgres, uses the `apc_test` database and resets it) / pnpm e2e (needs `pnpm dev` with ALLOW_DEV_LOGIN=1 and no Stripe key)
- pnpm db:migrate / pnpm db:seed / pnpm db:reset (local only)

## Rules
- Times: store timestamptz in UTC, display in America/Mexico_City (lib/time.ts). Never use the server's local time.
- Money: integer cents + currency code. Never floats. Exception: `services.deposit_value` for fixed deposits is whole pesos (documented in the migration).
- UI text in Spanish (es-MX) via messages/es.json and lib/i18n.ts; code, comments and commit messages in English.
- Pricing (lib/pricing) and availability (lib/availability) are pure functions. Write or update tests before changing them.
- Pricing, travel, deposit and policy rules live in the database (Ajustes), never hard-coded.
- Schema changes: a new numbered file in db/migrations with RLS policies for each role, and the matching change in db/schema.ts.
- Staff queries run through `asStaff(staffId, fn)` so RLS applies; the service connection `db` is only for public pages, webhooks and cron.
- Webhooks (Stripe, Zernio) verify signatures and are idempotent (webhook_events claim inside the same transaction).
- Never send a message to a client automatically unless the spec says so; AI output is a draft.
- Never log or commit secrets or client personal data; use seed data in development.
- Public pages use random tokens, never sequential ids.
- Prefer server components and server actions; keep client components small. Public forms use `submitKeepingValues` so a validation error keeps what the client typed.

## Domain words
novia = bride, social = guest makeup, cotización = quote, anticipo = deposit, saldo = balance, apartado = hold.
