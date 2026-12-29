# Setup guide

This takes you from "code on my computer" to "the studio uses it". Do the steps in order; each one says how to check that it worked.

Every outside service is optional at first. Without its key the app runs in a safe **mock mode**: emails are only logged, payments show "Simular" buttons, chats are stored but not sent, and AI drafts come from built-in rules. You can set up production first and add services one at a time.

| Step | What | Time | Needed for |
| --- | --- | --- | --- |
| 1 | Try it locally with demo data | 15 min | seeing everything before you pay for anything |
| 2 | Supabase (database + file storage) | 20 min | production |
| 3 | Vercel (hosting + scheduled jobs) | 20 min | production |
| 4 | First login and Ajustes (your real data) | 1–3 h | production |
| 5 | Resend (email) | 20 min + DNS wait | login links, confirmations, quotes |
| 6 | Stripe Mexico (payments) | 30 min + Stripe review | deposits and balances |
| 7 | Zernio (Instagram + WhatsApp) | 30 min | inbox |
| 8 | Claude API (AI drafts) | 10 min | better drafts and triage |
| 9 | Go-live checklist | 30 min | |

---

## 1. Try it locally (demo data, no accounts)

You need Node.js 20+, pnpm (`npm i -g pnpm`) and Postgres 16. The easiest Postgres is Docker:

```bash
docker run -d --name apc-pg -e POSTGRES_USER=apc -e POSTGRES_PASSWORD=apc -e POSTGRES_DB=apc_dev -p 5432:5432 postgres:16
```

Then, in the project folder:

```bash
pnpm install
```

```bash
cp .env.example .env.local
```

Edit `.env.local`: set `AUTH_SECRET` and `CRON_SECRET` to two different random strings (`openssl rand -hex 32`), and add a line `ALLOW_DEV_LOGIN=1`.

```bash
pnpm db:reset
```

```bash
pnpm dev
```

Open http://localhost:3000/login and type one of the demo staff emails. Without Resend the login link is shown on screen.

| Demo login | Role | Sees |
| --- | --- | --- |
| ines@example.com | Dueña (owner) | everything |
| asistente@example.com | Administración | everything except settings, pricing, users, reports |
| camila@example.com | Cotizaciones (quoter) | brides, quotes, pricing; read-only calendar |
| carla@example.com | Artista | only her own calendar and time off |

Public pages: http://localhost:3000/novias, http://localhost:3000/reservar.

**Check:** you can log in as Ines and see Hoy, Calendario, Bandeja, Novias, Clientes, Pagos, Reportes, Ajustes.

Optional, to run the automated tests:

```bash
createdb -h localhost -U apc apc_test
```

```bash
pnpm test && pnpm test:integration
```

```bash
pnpm exec playwright install chromium
```

```bash
pnpm e2e
```

(`pnpm test:integration` wipes and refills the `apc_test` database each time. `pnpm e2e` needs `pnpm dev` running with `ALLOW_DEV_LOGIN=1` and no Stripe key; it adds a few demo bookings to your dev database.)

---

## 2. Supabase (production database and receipt files)

1. Create a project at https://supabase.com. Choose a region close to Mexico (for example *East US* or *West US*) and a strong database password. A paid plan gives daily backups (the spec asks for them).
2. **Turn off the Data API** (Project Settings → Data API → disable), or at least never share the anon key. The app talks to the database directly. Every table already has row-level security with no rules for Supabase's own roles, so the Data API would return nothing anyway; turning it off is belt and braces.
3. Copy two connection strings (Project → **Connect**):
   - **Session pooler or direct** (port 5432): used once, to run the migrations from your computer.
   - **Transaction pooler** (port 6543): the app's `DATABASE_URL` on Vercel.
4. Create the tables and your owner account from your computer (use the port-5432 string):

```bash
DATABASE_URL="postgresql://postgres.xxxx:PASSWORD@aws-0-us-east-1.pooler.supabase.com:5432/postgres" pnpm db:migrate
```

```bash
DATABASE_URL="…same…" OWNER_EMAIL="your-email" OWNER_NAME="Ines" pnpm db:seed --production
```

   The production seed adds only: email/WhatsApp templates, default staffing rules and one owner account. No demo data.
5. Storage: Storage → New bucket → name `receipts`, **private** (not public). Artist photos for the booking page are stored in the same bucket (folder `artists/`) and served by the app, so the bucket stays private. Copy Project URL and the `service_role` key (Project Settings → API keys). These become `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Keep the service key secret: only Vercel gets it.

**Check:** in Supabase → Table Editor you see tables such as `appointments`, `quotes`, `staff_users` with one row (you).

Later schema updates: run `pnpm db:migrate` again with the port-5432 string. It applies only new files and never deletes data.

A database set up before the English version needs those migrations (`0004_english.sql` for clients, `0005_staff_language.sql` for the staff language switch) plus `OWNER_EMAIL=… pnpm db:seed --production` once. The seed only fills English email texts that are still empty, so it never overwrites your edits. (`pnpm db:reset` refuses to run against anything but localhost.)

---

## 3. Vercel (hosting and scheduled jobs)

1. Push this folder to a private GitHub repository, then at https://vercel.com → Add New → Project → import it. Framework: Next.js (detected).
2. Project → Settings → **Functions → Region**: pick the same area as Supabase (e.g. Washington `iad1` for East US). Every page talks to the database, so this matters for speed.
3. Project → Settings → **Environment Variables** (Production). Use `.env.example` as the list:

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Supabase **transaction pooler** string (port 6543) |
| `APP_URL` | `https://your-domain` (no trailing slash) |
| `AUTH_SECRET` | new random string, `openssl rand -hex 32` |
| `CRON_SECRET` | another random string |
| `STUDIO_TIMEZONE` | `America/Mexico_City` |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | from step 2 |
| `SUPABASE_RECEIPTS_BUCKET` | `receipts` |

   Do **not** set `ALLOW_DEV_LOGIN` in production (the dev shortcuts are also blocked in production builds regardless).
4. Deploy. Add your domain (Settings → Domains), for example `app.anapaulacelis.com`, and update `APP_URL` to match, then redeploy.
5. **Scheduled jobs.** `vercel.json` runs `/api/cron/all` every hour: hold expiry, payment status and reminders, quote follow-ups and expiry, appointment reminders, marking weddings done. Hourly crons need the **Vercel Pro** plan. On Hobby, change the schedule in `vercel.json` to once a day (e.g. `"0 14 * * *"`); expired holds are still released whenever someone books, but reminders will go out once a day.

**Check:**
- `https://your-domain/novias` loads.
- `https://your-domain/api/cron/all` without the secret answers `{"error":"unauthorized"}`.
- Vercel → Project → Cron Jobs shows the job; after its first run, the logs show `ok: true`.

---

## 4. First login and Ajustes (put in your real data)

Until Resend is set up (step 5) you cannot receive the login email in production, so do step 5 first or right after this one.

Log in at `/login` with the `OWNER_EMAIL`. Then fill **Ajustes** (Settings). Everything the spec lists as "the admin decides" is there; nothing is hard-coded:

1. **Reglas y políticas → Estudio / Marca**: name, legal name, full address, WhatsApp, Instagram, sender email, staff alert emails, privacy email and who handles privacy requests (shown in the aviso de privacidad), colors, logo URL.
2. **Usuarios y roles**: add Ana Paula (owner), the assistant (admin), Camila (quoter) and each artist (artist, linked to her artist record).
3. **Artistas**: level (Ana Paula / senior / team), skills (makeup, hair, brows), working hours per weekday, calendar color. Each artist's page has her **iCal link** for her phone.
4. **Servicios**: name, duration, buffer, price, deposit (none, % or fixed pesos), bookable online yes/no. **Precios por nivel de artista**: optional different price per artist level.
5. **Precios (novias)**: Paquetes de novia (Ana Paula / Equipo: base price, extra social price, hair prices, durations), destinations (travel time, needs flight, hotel threshold), seasons, travel rates (destination × package × season), hotel rules, Ana Paula extras (José's travel, checked bag, meals), staffing rule (artists per number of socials).
6. **Reglas y políticas**: bridal limits and windows, quote validity and follow-up days, deposit per package (fixed or %), balance due months before the wedding, payment reminder offsets, MSI/SPEI on or off, booking hold minutes, notice, cancellation cut-off and policy text, inbox overdue minutes, AI tone and models.
7. **Mensajes**: Plantillas de mensajes (email texts with variables like `{{name}}`, and the WhatsApp texts used for wa.me links), Respuestas rápidas, and **Preguntas frecuentes (IA)** (the AI and the rule-based drafts answer from these).

8. **English texts** (for English-speaking clients). Each text clients see has an English field next to the Spanish one; an empty English field shows the Spanish text.
   - **Servicios**: name and description in English.
   - **Paquetes de novia**: name and "includes" in English.
   - **Extras Ana Paula**: name in English.
   - **Plantillas de mensajes**: English subject and body.
   - **Reglas y políticas**: the cancellation policy, the bridal intro text, quote terms, bank details and the "How did you hear about us" list in English. The English list must keep the same order as the Spanish one; reports always count the Spanish value.

   Then try `/bridal` and `/book`, the English addresses to use in your Instagram bio or ads.

**Check:** `/novias` shows your packages with "desde" prices; `/reservar` shows only the services marked "bookable online"; a test inquiry produces a quote with the right lines and travel fee.

---

## 5. Resend (email)

1. https://resend.com → Domains → add `anapaulacelis.com` (or a subdomain such as `mail.anapaulacelis.com`). Add the DNS records Resend shows (SPF, DKIM) at your domain provider. Wait until it says *Verified*.
2. API Keys → create a key with "Sending access" → Vercel env `RESEND_API_KEY` → redeploy.
3. Ajustes → Reglas y políticas → Estudio → *Remitente de correos*: e.g. `APC Studio <hola@anapaulacelis.com>` (must be on the verified domain).

**Check:** log out and request a login link; it arrives by email. Resend → Logs shows it.

**Not sending emails to clients?** Ajustes → Mensajes e IA → **Avisos por correo** → *Apagado*. Quotes, payment links, receipts and reminders then go by WhatsApp or Instagram (see step 7). Resend is still needed for the staff login link.

---

## 6. Stripe Mexico (payments)

Needs a Stripe account **registered in Mexico** (business entity, RFC, Mexican bank account). SPEI bank transfers and meses sin intereses only exist for Mexican accounts.

Do everything in **test mode** first (toggle at the top of the Stripe Dashboard), then repeat with live keys.

1. Settings → **Payment methods**: turn on *Cards* and *Bank transfers*. Turn on *Meses sin intereses* if you want to offer it. The app only offers what is on here and in Ajustes → Reglas y políticas (MSI/SPEI switches).
2. Developers → API keys → Secret key → Vercel `STRIPE_SECRET_KEY`.
3. Developers → Webhooks → **Add endpoint**:
   - URL: `https://your-domain/api/webhooks/stripe`
   - Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `payment_intent.succeeded`, `payment_intent.partially_funded`, `charge.refunded`
   - Copy the *Signing secret* (`whsec_…`) → Vercel `STRIPE_WEBHOOK_SECRET` → redeploy.
4. Optional: Settings → Emails → turn on bank transfer instruction emails, and Settings → Branding (logo and colors on the Stripe page).

**Check (test mode):**
- Book on `/reservar`, pay with test card `4242 4242 4242 4242` (any future date, any CVC). The appointment turns *confirmed*, Pagos shows the payment, and Stripe → Webhooks shows `200` responses.
- SPEI: accept a test quote, choose bank transfer, then in Stripe open that customer → Payment methods → *Fund cash balance (test only)*. The deposit should be marked paid within seconds.
- MSI: use the Mexico installment test cards listed at https://docs.stripe.com/payments/mx-installments (amounts from $300 MXN).

Going live: switch the Dashboard to live, repeat steps 1–3 with live keys (the live webhook has a different signing secret).

---

## 7. Zernio (Instagram DMs + WhatsApp)

1. Create an account at https://zernio.com. Connect the studio **Instagram** account and the **WhatsApp Business** number. For WhatsApp choose **coexistence**, so the number keeps working in the WhatsApp Business app on the studio phone.
   ⚠️ Before connecting: other providers report that linked companion devices (WhatsApp Web, a second phone) get unlinked when a number is connected this way. Check with Zernio and tell the team before you do it.
2. Dashboard → API keys → create one → Vercel `ZERNIO_API_KEY`.
3. Dashboard → **Webhooks** → new endpoint:
   - URL `https://your-domain/api/webhooks/zernio`
   - Events: `message.received` and `message.sent`
   - Secret: make one up (`openssl rand -hex 32`); Zernio does not generate it. Put the same value in Vercel `ZERNIO_WEBHOOK_SECRET`. Redeploy.
   - Use Zernio's *Test* button: the app answers 2xx.

**Check:** send a WhatsApp and an Instagram DM to the studio from a personal phone. Within seconds they appear in **Bandeja** as "Necesita respuesta" with a client record and an AI draft. Reply from the app: it arrives on the phone. Reply from the WhatsApp Business app on the studio phone: it shows in the thread as sent from the app.

**Instagram → WhatsApp:** Ajustes → Reglas → Estudio → *WhatsApp del estudio* must be the studio's real number: the "Pasar a WhatsApp" link opens a chat with it. Check: in an Instagram chat, tap **Poner enlace de WhatsApp en la respuesta**, send it, open the link on a phone and send the text. The WhatsApp chat appears under the same client ("Sus otros chats").

Costs to know: Meta bills WhatsApp messages sent through the API (replies inside 24 h are normally free service messages; check Meta's current pricing). Messages typed in the phone app are free.

---

## 8. Claude API (AI triage and drafts)

1. https://console.anthropic.com → Settings → API keys → create a key → Vercel `ANTHROPIC_API_KEY` → redeploy. Add a monthly spend limit under Billing.
2. Ajustes → Reglas y políticas → IA: models (defaults: a small fast model for classifying, a stronger one for drafts), tone instructions, and the on/off switch.

**Check:** a new inbound message gets a draft that reads naturally and uses your FAQ; on a quote, **Revisar** returns comments. If the key is missing or the API fails, the app quietly falls back to rule-based drafts; nothing is ever sent automatically.

---

## 9. Go-live checklist

- [ ] `ALLOW_DEV_LOGIN` is **not** set in Vercel production.
- [ ] Stripe is on **live** keys and the live webhook shows `200`s.
- [ ] One real end-to-end test with a small real card payment, then refund it in Stripe (the app alerts staff; adjust the record in Pagos).
- [ ] Zernio webhook test passes; one real WhatsApp and one Instagram message arrive.
- [ ] Resend domain verified; a login email and a booking confirmation arrive and are not in spam.
- [ ] Cron job ran at least once (Vercel → Cron Jobs → logs show `ok: true`).
- [ ] Each artist subscribed to her iCal link on her phone.
- [ ] Ajustes → Estudio y marca → **Aviso de privacidad** says *Completo* (legal name, full address and privacy email filled in). Then read `/aviso-de-privacidad` and `/privacy` (English) once; a Mexican lawyer should review the text before launch.
- [ ] English texts reviewed (Ajustes, step 4.8): open `/book` and `/bridal`, and send yourself one test booking with an English browser.
- [ ] Staff accounts: owner role only for Ines and Ana Paula.
- [ ] Supabase backups on; try one restore into a staging project.
- [ ] Optional but recommended: an uptime check (e.g. Better Stack or UptimeRobot) on `/novias` and `/reservar`, and Sentry for error alerts (not yet installed, see REPORT.md).

Runbooks:

- **Payments not arriving:** Stripe → Developers → Webhooks → your endpoint → look for failed deliveries and *Resend*. The app ignores duplicates, so resending is safe. A transfer to the studio's own bank account is recorded by hand in Pagos → Registrar pago manual.
- **Messages not arriving:** Zernio → Webhooks → logs. A `401` means the secret in Zernio and in Vercel differ. Redelivering is safe (duplicates are ignored).
