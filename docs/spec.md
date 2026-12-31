# APC Studio Platform – Feature List & Build Spec

Dec 9, 2026 · @Simon

## Overview

One custom web app replaces the six paper agendas, the scattered WhatsApp and Instagram chats and the hand-built bridal quotes at APC Studio (Ana Paula Celis, Guadalajara). It is built with Claude Code in about 35–45 dev days across five phases. Every booking, conversation, quote and payment lives in one database, so the team can see from anywhere who is booked, who is waiting for an answer and who still owes money.

**Goals**

- One shared digital calendar for all 7 artists, including the hair artists and bridal days.
- No unanswered message: every chat has an owner and a status, and overdue replies show on the Today screen.
- Bridal quotes prepared automatically from the bride's answers and the pricing rules; the assistant only reviews and sends.
- Deposits and balances tracked automatically, by card or SPEI transfer, with reminders before the balance is due.
- Social makeup, hair and brow appointments bookable online with a deposit.

**In scope:** staff calendar, client records, unified Instagram + WhatsApp inbox with AI drafts, bridal inquiry and quote flow, Stripe payments, reminders, public booking page, light reporting.

**Not in scope (v1):** CFDI invoicing (facturas), payroll and artist commissions, a native mobile app, marketing broadcasts, automatic sending of AI replies without a human.

## Users and roles

Five roles; clients never create an account and reach their pages through signed links.

| Role | Who | Can do |
| --- | --- | --- |
| Owner | Ines, Ana Paula | Everything, including settings, prices, travel rules, reports and user management |
| Admin | Studio assistant | Calendar, inbox, clients, brides pipeline, quotes (send and edit), record payments |
| Quoter | Camila | Brides pipeline, quotes, pricing and travel tables; read-only calendar |
| Artist | The 7 artists, incl. 2 hair artists | See own schedule and assigned brides, block own time off, subscribe to own calendar feed |
| Client | Brides and social clients | Book online, submit bridal inquiry, view and accept a quote, pay, reschedule or cancel via a signed link |

Staff log in with an email magic link. Permissions are enforced in the database with row-level security, not only in the UI.

## Architecture

One Next.js app holds the public pages, the admin app, webhooks and scheduled jobs; all data lives in one Supabase database.

&#91;embedded content: system architecture · 1 app, 6 services\]

WhatsApp keeps working in the phone app: coexistence syncs those chats into the inbox through Zernio, and staff send drafts there with a wa.me link.

## Tech stack and repo structure

A single TypeScript Next.js app, chosen so Claude Code can work on every layer in one place.

| Layer | Choice | Why |
| --- | --- | --- |
| App framework | Next.js (App Router) + TypeScript | Public pages and admin app in one codebase; server actions and API routes |
| UI | Tailwind CSS + shadcn/ui; FullCalendar (resource timeline) for the staff calendar | Fast to build, easy to style to anapaulacelis.com |
| Database, auth, files | Supabase: Postgres, Auth (magic link), Storage, row-level security | Managed Postgres with exclusion constraints against double booking |
| ORM / queries | Drizzle ORM + SQL migrations in the repo | Typed queries, migrations reviewed in git |
| Payments | Stripe Mexico: Checkout, cards, meses sin intereses, Mexico bank transfers (SPEI) | Automatic reconciliation of transfers, one payment link per installment |
| Messaging | Zernio API (Instagram DMs, WhatsApp via coexistence) + webhooks | One API and webhook for both channels; the WhatsApp Business app keeps working |
| AI | Claude API: Sonnet for reply drafts and quote checks, Haiku for triage | Drafts in Spanish, classification of incoming messages |
| Email | Resend + React Email templates | Confirmations, quotes, payment receipts |
| PDF | @react-pdf/renderer | Downloadable quote PDF |
| Jobs | Vercel Cron calling protected API routes | Reminders, follow-ups, expiring holds |
| Hosting / monitoring | Vercel + Sentry | Zero-ops deploys, error alerts |
| Tests | Vitest (rules, pricing), Playwright (booking and quote flows) | Pricing and availability are the parts that must not break |

Conventions: all times stored as `timestamptz` in UTC and shown in `America/Mexico_City`; money stored as integer cents with a currency code; UI in Spanish (es-MX), code and comments in English.

```text
/app
  /(public)          booking, bridal inquiry, quote/[token], pay/[token], manage/[token]
  /(admin)           today, inbox, brides, calendar, clients, payments, settings, reports
  /api
    /webhooks        stripe, zernio
    /cron            reminders, follow-ups, holds
    /ical/[token]    per-artist calendar feed
/lib
  /availability      slot and bridal-date availability engine
  /pricing           quote engine (pure functions, fully tested)
  /payments          Stripe helpers, payment schedules
  /messaging         Zernio client, wa.me / ig.me link builders, 24h-window logic
  /ai                Claude prompts and calls
  /notifications     email + WhatsApp templates
/db                  Drizzle schema, migrations, seed data
/tests               unit (vitest) and e2e (playwright)
CLAUDE.md
```

## Feature list

Twelve modules; the phase number (P1–P5) says when each feature ships, matching the build plan below.

### 1. Staff calendar (P1)

- Day and week views with one column per artist; filter by artist, service type, bridal only.
- Create, edit, move (drag and drop) and cancel appointments; walk-in and phone bookings entered by staff.
- Appointment status: held, confirmed, completed, no-show, cancelled; payment badge (unpaid, deposit paid, paid in full, completed with payment missing). Status changes are confirmed in a dialog; completing a social appointment with money still owed asks how the rest was paid (cash, card terminal, payment link, or not yet, which keeps it flagged).
- Artist working hours per weekday, time off and blocks (training, travel); bridal days block the assigned artists automatically.
- Database-level protection against double booking of the same artist.
- Per-artist iCal feed (secret link) so artists see their schedule in their phone calendar.
- Bulk entry screen for transferring the six paper agendas (fast keyboard entry, duplicate check).

### 2. Clients (P1)

- One record per person with name, WhatsApp number, Instagram handle, email, notes, tags.
- Timeline per client: appointments, conversations, bridal inquiries, quotes, payments.
- Automatic matching of new chats and form submissions to an existing client by phone number or Instagram handle; merge duplicates.

### 3. Unified inbox (P2)

- Instagram DMs and WhatsApp chats in one list, received through Zernio webhooks.
- Conversation status: needs reply, waiting on client, closed; assignee; tags (bride, social, price question, other).
- Timer showing how long a client has been waiting; overdue conversations flagged on Today.
- Reply options: send through the API when the 24-hour window is open; outside it, open WhatsApp with the draft pre-filled (wa.me link) or copy the draft and open the Instagram chat (ig.me link).
- Quick replies (saved answers), internal notes, link a conversation to a client and a bridal inquiry.
- Side panel with the client's record, upcoming appointments, open quotes and balance.

### 4. AI assistant (P2, extended in P3)

- Triage of every incoming message: topic, language, wedding date and location if mentioned.
- Draft reply in the studio's tone, using the FAQ knowledge base, current prices, live availability and the right link (booking page or bridal inquiry).
- Follow-up drafts for brides who went quiet after a quote.
- Quote check before sending: flags mismatches such as a team quote for a bride who asked for Ana Paula while Ana Paula is free.
- Every AI message is a draft; a person sends it.
- Staff can give the assistant photos (e.g. a page of the paper agenda): it proposes the appointments and asks for what is missing; a person accepts each change.

### 5. Today screen (P2)

- One list of what needs action now: chats waiting too long, new bridal inquiries, quotes to review, brides who have not answered, payments due or overdue, unmatched payments, tomorrow's appointments without deposit.
- Each item opens the place where it is resolved.

### 6. Bridal inquiry page (P3)

- Step 1: wedding date. Step 2: the bride picks her artist. Every artist the studio offers for brides (Ajustes → Precios de novia por artista) is a card with photo, package price, socials included and price per extra social, and her availability for that date. An optional "any artist from the team" card (setting `bridal.offer_any_artist`) is priced at the team package; staff then pick a free artist before the quote. An unavailable card stays visible but greyed out; if none is free, a message invites direct contact on WhatsApp.
- Step 3: short form with mostly selectable answers: location (destination list + other), time the bride must be ready (a list of half hours, 6:00–21:00, or "not sure yet"), number of additional social makeups (0, or whole groups done by extra social-only artists: each does between `bridal.social_artist_min` and `bridal.social_artist_max` socials, 5–6 by default, so 5–6, 10–12, 15–18…; capped by the artists free that day), hair (yes / not sure yet / no, shown only if a hair artist is free), travel needs, name, WhatsApp, email, how she found the studio.
- Confirmation page and message; the inquiry appears in the Brides pipeline and on Today.
- Shareable link with the date pre-filled, for sending from chat.

### 7. Brides pipeline (P3)

- Board and list views by stage: new inquiry, quote drafted, quote sent, accepted, deposit paid, balance due, paid in full, wedding done, lost, date taken.
- Per bride: answers, conversation, quote versions, payments, assigned artists, notes, next action and due date.
- Artists card: the artist the bride asked for, the bride's artist, one social artist per group of extra socials (prefilled with free suggestions) and the hair artist. Each choice shows whether that artist is free, booked, or in another bride's pending quote that day. The quote cannot be generated or sent while the team is incomplete or someone is not free.
- Interest view per date: how many brides are considering the same date and the same artists.

### 8. Quote engine and quotes (P3)

- Automatic draft from the inquiry once the artists are assigned (right away when the bride picked a specific artist and needs no extra social artists): the package with the bride's artist at her price (or her level's package price), additional socials at her price per social, hair (included or optional add-on), travel fee from the travel table, hotel nights from the night-before/after rule, Ana Paula travel extras.
- Assistant reviews, edits or adds line items, adds notes, sets validity date; every change saved as a new version.
- Quote page for the bride (signed link, Spanish, studio branding) with line items, optional add-ons she can toggle, terms, payment schedule and an Accept button; PDF download.
- Accepting creates the payment schedule and sends the deposit payment link.

### 9. Payments (P3; social deposits in P4)

- Payment schedule per booking: deposit, balance due 4 months before the wedding (configurable), any further installments.
- Stripe Checkout link per installment with card, meses sin intereses and SPEI bank transfer.
- Webhooks mark installments paid, update the booking status and lock the date when the deposit arrives.
- Manual payments (cash, the studio's card terminal, transfer to the studio's own account) recorded with a receipt upload.
- Payments view: received, due in the next 30 days, overdue, partially paid; balance per booking.

### 10. Public booking page (P4)

- Service catalog (social makeup, hair, brows) with prices and durations, styled like anapaulacelis.com.
- Choose service, artist or "any artist", date and time slot from live availability.
- Each service opens its calendar a set number of months ahead (e.g. guest makeup 6 months); services without one use the general maximum days ahead. Bride requests have their own limit (e.g. 1 year).
- Joint services (e.g. makeup and hair) booked in one go: the client picks a service and an artist for each part, and only sees times when every part has a free artist. Choosing one of its services alone offers the joint service first.
- Suggestions before paying ("other clients also add"): services from joint services or from the service's own list, only when an artist is free right before or after the chosen time.
- Client details and deposit payment; the slot is held while the client pays and released if payment does not complete.
- Confirmation by email and WhatsApp; reminder before the appointment.
- Manage link: reschedule or cancel within the studio's policy.

### 11. Notifications (P2–P4)

- Email: inquiry received, quote sent, payment link, payment received, balance reminder, appointment confirmation and reminder.
- WhatsApp: drafts opened in the app by staff; optional approved templates for automated reminders.
- Staff alerts: new inquiry, payment received, payment overdue.

### 12. Settings and reporting (P1, reporting in P5)

- Settings: artists (level, services, hours, hair or makeup), services and prices, packages, travel table (destinations, seasons, ready-time rules), Ana Paula extras, deposit and cancellation policies, message templates, FAQ knowledge base, users and roles.
- Reports: inquiries per month, inquiry-to-deposit conversion, response time, revenue booked and collected, open balances, bookings per artist.

## Data model

26 Postgres tables in five groups; pricing and travel rules are data, not code, so Camila can change them in Settings. Every table has `id` (uuid), `created_at` and `updated_at`.

| Table | Key fields | Notes |
| --- | --- | --- |
| **Team and catalog** |  |  |
| `staff_users` | auth\_user\_id, name, role (owner, admin, quoter, artist), artist\_id | Links Supabase Auth users to roles |
| `artists` | name, level (ana\_paula, senior, team), skills (makeup, hair, brows), color, active, ical\_token | Ana Paula is an artist with level `ana_paula` |
| `working_hours` | artist\_id, weekday, start\_time, end\_time | Several rows per day allowed |
| `time_off` | artist\_id, starts\_at, ends\_at, reason | Blocks availability |
| `services` | name\_es, category (social, hair, brows, bridal), duration\_min, buffer\_min, price\_cents, deposit\_type (none, fixed, percent), deposit\_value, bookable\_online, suggested\_service\_ids | Price can vary by artist level via `service_prices` |
| `service_prices` | service\_id, artist\_level, price\_cents | Optional override per level |
| `service_combos` | name\_es, name\_en, two or three parts (each a list of service ids), sort, active | Joint services; the price is the sum of the services chosen |
| **Clients and calendar** |  |  |
| `clients` | full\_name, phone\_e164, instagram\_handle, email, notes, tags, source | Unique on phone and on Instagram handle |
| `appointments` | client\_id, artist\_id, service\_id, starts\_at, ends\_at, status (held, confirmed, completed, no\_show, cancelled), hold\_expires\_at, location (studio, on\_site), address, bridal\_booking\_id, manage\_token, booking\_group\_id | `booking_group_id` joins services booked together. Exclusion constraint on (artist\_id, time range) where status is held or confirmed |
| **Bridal** |  |  |
| `bridal_inquiries` | client\_id, wedding\_date, artist\_id (bride's artist, null until assigned), requested\_artist\_id, option (price tier, from the artist's level), destination\_id, destination\_other, ready\_by\_time, extra\_socials, hair\_interest (yes, unsure, no), travel\_notes, stage, assigned\_to, next\_action\_at, lost\_reason, source\_conversation\_id | `stage` follows the state machine below |
| `quotes` | inquiry\_id, version, status (draft, sent, accepted, expired, superseded), valid\_until, currency, subtotal\_cents, total\_cents, notes\_es, public\_token, sent\_at, accepted\_at | New version on every change after sending |
| `quote_lines` | quote\_id, kind (package, socials, hair, travel, hotel, travel\_expense, extra, discount), label\_es, description (lighter text under the label, e.g. what the package includes), qty, unit\_cents, optional, selected, source\_rule\_id | `optional` lines the bride can toggle |
| `bridal_bookings` | inquiry\_id, quote\_id, wedding\_date, option, status (confirmed, paid\_in\_full, completed, cancelled) | Created when the deposit arrives; owns the bridal-day appointments |
| **Pricing rules** |  |  |
| `packages` | option (ana\_paula, team), base\_price\_cents, included\_socials, includes\_es, extra\_social\_price\_cents, hair\_bride\_price\_cents, hair\_social\_price\_cents | Starting prices shown on the inquiry page come from here |
| `artist_bridal` | artist\_id, offered, price\_cents, social\_price\_cents, included\_socials, includes\_es, includes\_en | Which artists brides can pick, what each charges and what her service includes; empty = the package of her tier |
| `bridal_inquiry_artists` | inquiry\_id, artist\_id, role (makeup, hair) | Social and hair artists assigned to an inquiry; copied to `bridal_booking_artists` on deposit |
| `destinations` | name (Guadalajara, CDMX, Mérida, Monterrey, Tequila, Chapala…), zone, needs\_flight, airport\_transfer\_min | Open list, editable |
| `travel_rates` | destination\_id, option, season\_id, fee\_cents | Fixed fee per destination, option and season |
| `seasons` | name, date ranges | High and low season |
| `hotel_rules` | destination\_id, ready\_before\_time, night\_before, night\_after, hotel\_cents\_by\_option | Night-before/after logic |
| **Payments and messaging** |  |  |
| `payment_installments` | owner\_type (bridal\_booking, appointment), owner\_id, kind (deposit, balance, other), amount\_cents, due\_date, status (open, partially\_paid, paid, overdue, void), paid\_cents, stripe\_checkout\_id, stripe\_payment\_intent\_id | One row per expected payment |
| `payments` | installment\_id, method (card, spei, cash, terminal, external\_transfer), amount\_cents, received\_at, stripe\_charge\_id, receipt\_file, recorded\_by | Actual money received |
| `conversations` | client\_id, channel (whatsapp, instagram), zernio\_conversation\_id, status (needs\_reply, waiting\_client, closed), assignee\_id, last\_inbound\_at, last\_outbound\_at, inquiry\_id | `last_inbound_at` decides whether the 24-hour window is open |
| `messages` | conversation\_id, direction, body, attachments, sent\_via (api, app, external), zernio\_message\_id, ai\_draft, created\_at | Messages sent from the phone app arrive through coexistence sync |
| `tasks` | kind, owner\_type, owner\_id, due\_at, assignee\_id, done\_at | Powers the Today screen together with computed queries |
| `settings`, `faq_entries`, `message_templates`, `audit_log` | key/value settings, FAQ for the AI, reusable texts, who changed what | Audit log covers prices, quotes and payments |

## Business rules

A bride's date is never blocked by an inquiry or a quote, only by a paid deposit; the first deposit wins.

&#91;embedded content: bridal lifecycle · 8 stages, 2 exits\]

When a bride pays, her artists' calendars are blocked (bride's artist, social artists, hair). Any open quote for the same date whose bride's artist is no longer free moves to Date taken, and the assistant is prompted to offer another artist; when only a social or hair artist clashes, the other bride stays open with a task to reassign. Before payment, the same artists in another open quote that day are shown as "quote pending".

While nobody has paid, every bride who asked for the date (new, drafted, sent or accepted quote) shows on the staff calendar as a potential bride under each of her artists; this blocks nothing. Her quote page tells her, without names, when another bride has a valid quote for the same date and artist (setting). The date is not held during the quote's validity. Once her artist is booked elsewhere, her quote and payment pages say so and take no payment.

### Bridal availability

1. Each artist is available on a date when she is active, has no confirmed bridal booking or appointment in the bridal window and no time off. Ana Paula also follows her daily and yearly bridal limits (settings).
2. "Any artist" is available when at least one offered team artist (not Ana Paula) is free.
3. Extra socials need one free social-only artist per `bridal.social_artist_max` socials; the bride's artist also does the socials her package includes. One artist does one thing per wedding (bride, additional socials or hair); the quote lines for additional socials and hair name the artists who do them, so the hair artist is picked before the quote when the bride wants hair.
4. Hair is offered only when a hair artist is free for that window.
5. The bridal window = ready-by time minus service duration, minus travel time, plus travel back; for destinations with a flight it blocks the whole day, and the night before or after when the hotel rule applies.
6. The inquiry page shows interest without holding: "available", "few spots left" (optional), or greyed out.

### Quote rules

1. Lines are built in a fixed order: package, extra socials, hair, travel, hotel, Ana Paula extras, discounts. The bride's quote page, the PDF and the staff editor group them in sections, each with its subtotal: Services (package, socials, hair), Travel fees / "Gastos de viaje" (location fee, hotel, and travel expenses such as the assistant's "viáticos"), Extras, then discounts. Each quote extra in Ajustes says whether it belongs under travel fees or extras.
2. Travel fee = `travel_rates` for destination × tier × season (tier = Ana Paula or any other artist, from the bride's artist level); unknown destination → the quote is flagged "travel to price manually".
3. Hotel nights from `hotel_rules`: a night before when the ready-by time is earlier than the destination's threshold, a night after when no return flight or drive is possible the same day.
4. Ana Paula extras (assistant José's travel, checked bag, meals, hotel standard) are added only when the bride's artist is Ana Paula and the destination needs travel.
5. "Not sure yet" on hair adds hair as an optional line the bride can toggle on the quote page.
6. A sent quote is never edited in place: changes create a new version and the old link shows the latest.
7. Quotes expire after the validity period (setting); expired quotes go to Lost unless renewed. An accepted quote whose deposit is not paid expires too, at the end of its validity or a few days after accepting (setting), whichever is later, and staff get a task.

### Payments

1. Deposit amount per tier (Ana Paula / other artist) is a setting (fixed or percent of total); the balance is due 4 months before the wedding date.
2. Reminders go out before the due date, on the due date and after it (offsets are settings); an unpaid installment after its due date turns overdue and appears on Today.
3. Bank transfers through Stripe are matched automatically; partial payments leave the installment partially paid with the remainder shown.
4. Payments to the studio's own bank account are recorded manually with a receipt; they are the only payments that need human matching.
5. Cancellation and refund rules are written in the policy and applied by a person; v1 does not refund automatically.

### Social appointments

1. A time slot is free when the artist works then, has no time off, and no held or confirmed appointment overlaps it (including buffers).
2. Online bookings create a held appointment that expires after a short window (setting, e.g. 20 minutes) if the deposit is not paid.
3. Reschedule and cancel through the manage link are allowed up to a cut-off before the appointment (setting); after it the client is asked to write on WhatsApp.
4. Services marked not bookable online can only be booked by staff.
5. Services booked together are one appointment each (own artist, price, deposit and commission) with one payment, one confirmation, one reminder and one manage link. They are all booked or none is. They run one after the other, or at the same time with different artists (setting). Through the manage link the client moves them together, and can cancel one or all.

### Messaging

1. A conversation needs a reply when the last message is from the client; the waiting timer starts at that message.
2. Send-through-API is offered only while the 24-hour window since the client's last message is open; otherwise the app offers the wa.me / ig.me draft.
3. AI drafts are never sent without a person pressing send.

## Integrations

Five outside services; each sits behind one module in `/lib` so it can be replaced without touching the rest.

### Stripe Mexico (payments)

- Needs a Stripe account registered in Mexico; Mexico bank transfers and meses sin intereses are only available to Mexican Stripe accounts.
- One Stripe Customer per client (required for bank transfers in Checkout).
- Per installment: create a Checkout Session in payment mode with card and `customer_balance` (Mexico bank transfer) enabled, MXN, metadata `installment_id`. The bride gets a unique CLABE and reference; Stripe reconciles the transfer, including partial and over-payments.
- Webhook route verifies the signature, is idempotent (store processed event ids) and updates `payments`, `payment_installments` and the booking or appointment status.
- Test the whole flow in Stripe test mode before going live. Docs: [Mexico bank transfers](https://docs.stripe.com/payments/mx-bank-transfers), [meses sin intereses](https://docs.stripe.com/payments/mx-installments).

### Zernio (Instagram + WhatsApp)

- Connect the studio's Instagram account and the WhatsApp Business number through Zernio; the free tier covers two connected accounts and 10,000 sent messages a month ([pricing](https://zernio.com/pricing.md)).
- Onboard WhatsApp with **coexistence** so the number stays active in the WhatsApp Business app on the studio phone and chats sync both ways ([Zernio guide](https://zernio.com/blog/whatsapp-coexistence)). Check before switching: other providers report that companion devices are unlinked when a number is connected.
- Webhook route receives new messages, upserts `clients`, `conversations` and `messages`, then triggers AI triage.
- Sending: API only inside the 24-hour window; outside it, the UI builds `https://wa.me/<number>?text=<draft>` for WhatsApp and copies the draft and opens `https://ig.me/m/<handle>` for Instagram.
- Meta bills WhatsApp messages sent through the API; messages sent from the app stay free.
- Zernio also offers an MCP server, which lets Claude Code read the real API docs during development.

### Claude API (AI)

- Haiku for triage of each incoming message (topic, wedding date, location, urgency) with JSON output.
- Sonnet for reply drafts, follow-up drafts and quote checks; the prompt gets the conversation, the client record, FAQ entries, current prices and live availability.
- Keep prompts in `/lib/ai/prompts` with tests on a set of real (anonymized) example chats.

### Resend (email)

- Transactional emails from a studio domain (SPF and DKIM set up on anapaulacelis.com).

### Calendar feeds (iCal)

- `/api/ical/[token].ics` per artist, read-only, regenerated on every request; artists subscribe once on their phone. No two-way sync: the app is the only source of truth.

## Build plan

Six phases, about 35–45 dev days in total; each phase ships something the studio uses before the next one starts.

| Phase | Scope | Dev days | Done when |
| --- | --- | --- | --- |
| P0 Foundation | Repo, Supabase, auth, roles, settings, artists, services, deploy | 3 | Staff can log in; artists and services are editable |
| P1 Calendar | Staff calendar, clients, availability engine, iCal feeds, bulk entry | 7–9 | Paper agendas are retired; artists see their schedule on their phones |
| P2 Inbox | Zernio integration, unified inbox, AI triage and drafts, Today screen | 6–8 | Every Instagram and WhatsApp chat is visible with a status and waiting time |
| P3 Brides | Inquiry page, pipeline, quote engine, quote page, Stripe payments, reminders | 12–15 | A bride can go from inquiry to paid deposit without manual quoting from scratch |
| P4 Booking | Public booking page, deposits, holds, manage link, confirmations | 7–10 | Social clients book and pay online |
| P5 Polish | Reports, FAQ auto-suggestions, on-location social bookings | as needed | Agreed with the studio after P4 |

### How to work with Claude Code

1. Put this spec in the repo as `docs/spec.md` and the CLAUDE.md below at the root.
2. Start every phase in plan mode: ask Claude Code to read the spec section and propose a plan, review it, then let it build.
3. One feature per session; commit after each working step; keep pricing and availability as pure functions with tests written first.
4. Use seed data with fake artists, clients and brides; never real client data in development.
5. After each phase: run the e2e tests, deploy to a staging project, let Ines and the assistant use it for a few days, then promote.

### P0 – Foundation

```text
Read docs/spec.md (Overview, Users and roles, Tech stack, Data model). Set up a Next.js App Router project with TypeScript, Tailwind, shadcn/ui, Drizzle and Supabase. Create migrations for staff_users, artists, working_hours, time_off, services, service_prices, settings and audit_log, with row-level security per role. Add magic-link login for staff, an admin layout in Spanish (es-MX) with sidebar sections Hoy, Inbox, Novias, Calendario, Clientes, Pagos, Ajustes, and Settings screens to manage artists, working hours and services. Seed 7 fake artists. Deploy to Vercel. Plan first, then implement.
```

Acceptance: owner can invite users and set roles; an artist user cannot open Settings; migrations run from scratch.

### P1 – Calendar

```text
Implement module 1 (Staff calendar) and module 2 (Clients) from docs/spec.md. Use FullCalendar resource views with one column per artist. Add the appointments table with a btree_gist exclusion constraint that prevents overlapping held or confirmed appointments for the same artist. Write /lib/availability as pure functions (working hours, time off, buffers, existing appointments) with Vitest tests first, including edge cases around midnight and buffers. Add a fast bulk-entry screen for transferring paper agendas, client matching by phone, and a per-artist iCal feed at /api/ical/[token].ics. Plan first.
```

Acceptance: two staff creating the same slot at once → one succeeds, one gets a clear error; feed shows in Google and Apple Calendar.

### P2 – Inbox

```text
Implement modules 3 (Unified inbox), 4 (AI assistant, triage and reply drafts only) and 5 (Today) from docs/spec.md. Use the Zernio API and webhooks (read docs.zernio.com or the Zernio MCP server for exact endpoints). Store conversations and messages, match clients by phone or Instagram handle, compute needs_reply and waiting time, and enforce the 24-hour rule: API send inside the window, otherwise a wa.me link with the draft pre-filled for WhatsApp, or copy-and-open ig.me for Instagram. Claude API: Haiku for triage to JSON, Sonnet for drafts using FAQ entries, prices and live availability. Nothing is sent automatically. Plan first.
```

Acceptance: a test message on Instagram and WhatsApp appears within seconds; a chat unanswered longer than the threshold shows on Today; a draft opens WhatsApp with the text filled in.

### P3 – Brides

```text
Implement modules 6 (Bridal inquiry page), 7 (Brides pipeline), 8 (Quote engine and quotes) and 9 (Payments) plus the bridal business rules from docs/spec.md. Write /lib/pricing as pure functions with Vitest tests first, covering every quote rule. Build the public inquiry page (date first, Ana Paula vs team with greyed-out availability, short form), the pipeline board, quote versions, the public quote page with optional lines and Accept, PDF export, and Stripe Checkout per installment with card, meses sin intereses and Mexico bank transfer. Webhooks must be idempotent. Add Vercel Cron jobs for balance reminders, quote follow-ups and expiry. Add the AI quote check. Plan first.
```

Acceptance: a test bride goes inquiry → quote → accept → deposit by SPEI in Stripe test mode, and the date shows as taken for a second test bride; a balance installment turns overdue on its due date.

### P4 – Public booking

```text
Implement module 10 (Public booking page) and the social appointment rules from docs/spec.md, reusing /lib/availability and /lib/payments. Flow: service → artist or any artist → date and slot → details → deposit. Create a held appointment that expires if payment does not complete (cron), confirm on payment webhook, send confirmation and reminder, and add a manage link for reschedule and cancel within the cut-off. Style it to match anapaulacelis.com. Add Playwright tests for the full flow. Plan first.
```

Acceptance: two clients racing for the same slot → one holds it; an abandoned payment frees the slot after the hold window.

## CLAUDE.md for the repo

Copy this file to the repository root; Claude Code reads it at the start of every session.

```markdown
# APC Studio Platform

Booking, bridal quoting, payments and messaging for APC Studio (Ana Paula Celis), a makeup studio in Guadalajara, Mexico. Full spec: docs/spec.md. Read the relevant section before changing a module.

## Stack
Next.js App Router + TypeScript, Tailwind + shadcn/ui, Supabase (Postgres, Auth, Storage, RLS), Drizzle ORM, Stripe Mexico, Zernio API, Claude API, Resend, Vercel (+ Cron), Sentry. Tests: Vitest, Playwright.

## Commands
- pnpm dev / pnpm build / pnpm lint / pnpm typecheck
- pnpm test (vitest) / pnpm e2e (playwright)
- pnpm db:generate / pnpm db:migrate / pnpm db:seed

## Rules
- Times: store timestamptz in UTC, display in America/Mexico_City. Never use the server's local time.
- Money: integer cents + currency code. Never floats.
- UI text in Spanish (es-MX) via /messages/es.json; code, comments and commit messages in English.
- Pricing (/lib/pricing) and availability (/lib/availability) are pure functions. Write or update tests before changing them.
- Pricing and travel rules live in the database, never hard-coded.
- Every schema change is a Drizzle migration with RLS policies for each role.
- Webhooks (Stripe, Zernio) verify signatures and are idempotent.
- Never send a message to a client automatically unless the spec says so; AI output is a draft.
- Never log or commit secrets or client personal data; use seed data in development.
- Public pages use signed tokens, never sequential ids.
- Prefer server components and server actions; keep client components small.
- Work in small steps: plan, implement, run typecheck + tests, commit.

## Domain words
novia = bride, social = guest makeup, cotización = quote, anticipo = deposit, saldo = balance, apartado = hold.
```

## Operations

The app runs on managed services with no servers to maintain, but it needs a named owner because the studio's bookings and deposits depend on it.

| Area | Setup |
| --- | --- |
| Environments | Production and staging: separate Supabase projects, separate Stripe test and live keys, Vercel preview deploys per branch |
| Secrets | Vercel environment variables only; Stripe, Zernio, Claude and Resend keys rotated if someone leaves |
| Backups | Supabase paid plan with daily backups; monthly test restore into staging |
| Monitoring | Sentry alerts to the maintainer; uptime check on the public booking and inquiry pages; alert when a webhook fails |
| Privacy | Aviso de privacidad (Mexican data protection law) linked from every form; data export and deletion on request; minimum data collected |
| Access | Staff accounts removed on the day someone leaves; owner role limited to Ines and Ana Paula |
| Costs | Hosting and database plans, Stripe fees per payment, Meta fees for API WhatsApp messages, Claude API usage; Zernio free for two accounts |
| Maintenance | Named maintainer, response time for urgent bugs, monthly dependency updates; a short runbook for "payments not arriving" and "messages not arriving" |

## Open decisions

These inputs are needed before the phase in brackets starts; the build can begin with P0 and P1 now.

**Ines**

- [ ] Who maintains the app after launch, and the support arrangement \[P0\]
- [ ] Which services, artists and working hours go into the system; which artists do hair \[P1\]
- [ ] Which WhatsApp number(s) to connect, and on how many devices the team uses it today \[P2\]
- [ ] Who answers chats, and the target response time that triggers the overdue flag \[P2\]
- [ ] Stripe Mexico account holder (business entity and RFC) and the bank account for payouts \[P3\]
- [ ] Whether clients need CFDI invoices, and which tool issues them \[P3\]
- [ ] Social booking: which services online, deposit per service, cancellation cut-off and policy \[P4\]

**Camila**

- [ ] Travel table: destinations, fee per destination for Ana Paula and for the team, seasons \[P3\]
- [ ] Night-before and night-after rules (ready-by thresholds per destination) \[P3\]
- [ ] Ana Paula extras: José's travel, checked bag, meals, hotel standard \[P3\]
- [x] Socials per extra artist: 5 minimum, 6 maximum (settings) \[P3\]
- [ ] Quote validity period and follow-up timing \[P3\]

**Ana Paula**

- [ ] Starting prices and their currency (the "$2K" and "$1K" from the meeting: MXN or USD?) \[P3\]
- [ ] Maximum brides per day and per year \[P3\]
- [ ] Deposit amount, balance timing (4 months confirmed?) and refund policy \[P3\]
- [ ] Whether to test a fixed all-Mexico price instead of travel fees \[P3\]
- [ ] Whether an accepted quote holds the date for a short time before the deposit \[P3\]
