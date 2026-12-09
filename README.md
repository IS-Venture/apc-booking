# APC Studio Platform

Staff calendar, clients, Instagram + WhatsApp inbox with AI drafts, bridal inquiry and quotes, Stripe Mexico payments and online booking for APC Studio.

- **SETUP.md**: step-by-step setup, from local demo to production.
- **REPORT.md**: what is built, what works, what still needs you, and how to test each feature.
- **docs/spec.md**: the original feature spec.
- **CLAUDE.md**: conventions for working on the code.

Quick start (local demo, no external accounts needed):

```bash
pnpm install
cp .env.example .env.local   # then set AUTH_SECRET, CRON_SECRET and ALLOW_DEV_LOGIN=1
pnpm db:reset                 # local Postgres: schema + demo data with fake names
pnpm dev                      # http://localhost:3000/login
```
