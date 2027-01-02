# Build report

Status on 9 December 2026. All 12 modules of `docs/spec.md` are built and run end to end in demo mode. Client-facing pages, emails, quotes and payments also work in English, and each staff member can switch the staff app to English (module 13). **No real outside service was called**: Stripe, Zernio, Claude and Resend were built from their current documentation and tested with mock or synthetic data, because no keys were available. Your first job is to connect them in test mode (SETUP.md steps 5–8) and run the checks there.

## Contents

1. Research: tools and APIs
2. What was built, module by module, and how to test it
3. Automated tests
4. What needs your attention
5. Where the build differs from the spec

---

## 1. Research: tools and APIs

| Tool | What the app uses | Facts that shaped the code |
| --- | --- | --- |
| **Next.js 16** (App Router) | Public pages, admin app, server actions, API routes, `proxy.ts` for auth | `params` and `searchParams` are Promises; `after()` runs AI drafting after the webhook answers; `connection()` marks pages that must be rendered per request. |
| **Postgres / Supabase** | Database with row-level security, Storage for receipts | An exclusion constraint on `tstzrange(starts_at, blocked_until)` blocks double booking at database level. Staff queries run as role `app_staff` with the staff id in the session, so RLS applies. Use the transaction pooler for the app and the direct/session connection for migrations. |
| **Drizzle ORM** | Typed queries | Migrations are hand-written SQL (RLS policies, exclusion constraints, triggers), applied by `pnpm db:migrate`. |
| **Stripe Mexico** (SDK 23, API 2026-11-18) | Checkout per installment: card, meses sin intereses, SPEI bank transfer | Checkout now takes `allowed_payment_method_types` (filters what is enabled in the Dashboard). SPEI = `customer_balance` with `mx_bank_transfer` and needs a Customer. MSI = `payment_method_options.card.installments.enabled` (from $300 MXN). A SPEI session completes as *unpaid*; the money arrives later as `checkout.session.async_payment_succeeded`. Partial transfers arrive as `payment_intent.partially_funded`. Checkout sessions expire 30 min to 24 h after creation. |
| **Zernio API v2** | Instagram DMs + WhatsApp (coexistence) inbox | Base URL `https://api.zernio.com/v2` (v1 supported until March 2027; new features are v2 only). Send: `POST /messages` with `conversationId` and an `Idempotency-Key`. Webhooks: `message.received` / `message.sent`, HMAC-SHA256 hex of the raw body in `X-Zernio-Signature`, answer within 5 s, dedupe on the event id. Messages typed on the phone arrive as `message.sent` with `source: whatsapp_business_app`. |
| **Claude API** (TypeScript SDK) | Triage (small model) and reply drafts and quote checks (larger model) | Structured output with a Zod schema for triage and quote checks, `effort: "low"` for triage. The SDK's server-side model fallback is used for drafts, then a plain call, then rule-based drafts. A refusal falls back to rules. Model names are settings, not code. |
| **Resend** | Transactional email | Needs a verified sending domain (SPF + DKIM). Without a key, emails are logged in Ajustes → Correos enviados. |
| **@react-pdf/renderer** | Quote PDF | Rendered on request from the same data as the quote page. |
| **Vercel Cron** | Hourly jobs | Sends `Authorization: Bearer CRON_SECRET`. Hourly schedules need the Pro plan. |
| **iCal (RFC 5545)** | Read-only artist feeds | Text escaping of `; , \` and CRLF line endings; first names only, no phone numbers. |

---

## 2. What was built, and how to test each feature

Start the local demo first (SETUP.md step 1). Log in with the demo emails listed there. "✅ Works" means checked by hand in the browser and/or by automated tests in demo mode. "⚠️" marks parts that still need checking against the real service.

### 1. Staff calendar ✅

**Built**
- Day and week views with a column per artist; filters by artist, service type and "only weddings".
- Drag and drop to move an appointment: dropping it opens **Reprogramar cita** ("¿Reprogramar esta cita del … al …?", plus the artist change if any) with an optional reason, a warning when the new time is on the artist's day off, outside her hours or over her time off (staff can still confirm), and an **Avisar a la clienta del cambio** box (off by default) that sends the new `appointment_rescheduled` notice through `notifyClient`. Nothing moves until it is confirmed. A new time clears `reminder_sent_at`, so the reminder goes out again for the new date (calendar, Editar form and the client's manage link). The appointment page shows the same schedule warning while it is still ahead. Create, edit, change status (held, confirmed, completed, no-show, cancelled). Every status change opens a confirmation dialog first.
- Payment badge on each appointment: no deposit, deposit, paid.
- **Reschedule history** (added after the spec): every change of time or artist is kept in `appointment_changes` (who, when, old and new time, old and new artist, reason) and listed under **Historial de cambios** on the appointment. It records moves on the calendar, date/time/artist changes in the Editar form (with an optional "Motivo del cambio de fecha" and the same "Avisar a la clienta" box), and client reschedules from the manage link. Owner and admin write it; whoever can see the appointment can read it; nobody can edit or delete it.
- **End of service** (added after the spec): marking a social appointment *Completada* while part of its price is unpaid asks how the rest was paid: **Efectivo**, **Terminal (tarjeta)** (optional receipt number), **Crear enlace de pago** (a balance link sent to the client) or **Aún no ha pagado**. Cash and terminal are recorded as payments on a "Saldo" installment (open deposit links are closed so they cannot be paid twice). Anything not yet collected keeps the appointment flagged: a red **Falta pago** tag on the calendar (completed and paid ones show a ✓), a "Pago pendiente" badge and a **Cobrar saldo** button on the appointment, a "Sólo con pago pendiente" calendar filter and a line in Hoy → Revisar. Without a price, the amount typed becomes the price. Wedding-day appointments are paid through the wedding's own schedule and only get the confirmation.
- Working hours per weekday, time off and blocks; wedding days block the assigned artists automatically.
- Double booking is refused by the database, buffers included. Tested with two simultaneous bookings: exactly one succeeds.
- Per-artist iCal feed with a secret link.
- "Captura rápida (agendas)" screen for the paper agendas: paste rows from Excel or type them; it parses dates and times, matches client names and flags duplicates before saving.
- **Calendar quick view and live updates** (added after the spec): a click on an appointment opens a small card next to it (client, time, service, artist, status and payment, phone, notes, WhatsApp/Instagram) with **Abrir cita**, **Mover**, **Confirmar** (held), **No asistió**, **Cancelar cita** (asks first) and **Reactivar** (cancelled). Ctrl/⌘-click still opens the page. On phones it is a bottom sheet. **Mover**, or pressing and holding an appointment on a touch screen, starts a move: the next tap on a free slot (or a day in the week view, keeping the time) opens the same Reprogramar cita dialog, so tablets and phones can reschedule without drag and drop. The day view draws a red line at the current time and the week view marks today. Filters add **Mostrar canceladas** (struck through, next to whatever took the slot) and **Buscar clienta** (name without accents, phone digits or @instagram): it filters the board and lists the client's appointments on any date, next ones first. Open calendars check every 20 seconds (and when the tab comes back into view) whether anything in the visible range changed (appointments, time off, payments) and refresh by themselves, waiting while a dialog, the quick view or a move is open.
- **Potential brides** (added after the spec): brides who asked for a date and have not paid the deposit show in a dashed "Posibles novias" box under each of their artists, in Día and Semana, with their stage; a click opens the bride. They block nothing and disappear when they book, are lost, expire or the date is taken. Brides without an artist yet are listed above the calendar. Only staff with access to Novias see them (`lib/bridal/interest.ts`).
- Artists see only their own calendar and can block their own time ("Mis bloqueos").

**Test**
1. As Ines: Calendario → Nueva cita. Then try a second appointment for the same artist at an overlapping time; you get a clear error.
2. Switch Día/Semana; drag an appointment to another time or artist: confirm in the dialog with a reason, then open the appointment and see it under Historial de cambios.
3. Calendario → Captura rápida (agendas): paste a few rows (date, time, artist, client, service) and save.
4. Ajustes → an artist → copy the iCal link and subscribe on a phone.
5. Log in as carla@example.com: you see only Carla's appointments.
6. Open a confirmed appointment → **Completada** → choose **Aún no ha pagado** → Confirmar: the calendar shows it with a red **Falta pago** tag. Open it again → **Cobrar saldo** → **Terminal (tarjeta)** → Confirmar: the tag turns into a ✓ and the payment is listed in Pagos as "Terminal (tarjeta)".

### 2. Clients ✅

**Built**
- One record per person: phone (normalized to +52), Instagram, email, notes, tags.
- A timeline of appointments, conversations, bridal inquiries, quotes and payments.
- Automatic matching by phone or Instagram handle from chats, the bridal form and online bookings.
- Merge duplicates (owner/admin only).
- **Chat buttons** (added after the spec) on the client list, the client page, every appointment and every bride: a WhatsApp and an Instagram button. When she has a chat in the Inbox the button opens it there (a red dot means it waits for a reply) and the ↗ beside it opens the WhatsApp / Instagram app; without a chat in the Inbox the button opens the app directly (wa.me / ig.me). Artists only get the app links.
- **One record for Instagram and WhatsApp.** The usual path is that a client writes on Instagram first and then moves to WhatsApp. Three things keep her on one record:
  - **"Pasar a WhatsApp"** (Instagram chats in the inbox). It puts a message in the reply box with a link to the studio's WhatsApp. The link opens WhatsApp with a ready text that carries her code ("¡Hola! Vengo de Instagram (@sofi.hdz). Ref K7Q2MX"). When she sends it, the new WhatsApp chat is joined to her Instagram record automatically, and a note in the chat says so.
  - **A phone number she types on Instagram** ("mi cel es 33 1234 5678") is saved as her WhatsApp, so her WhatsApp chat lands on the same record. If that number already belongs to another record, the conversation shows "Unir en esta ficha" instead of changing anything.
  - **By hand:** "¿Escribió también por otro canal? Unir fichas" on every conversation opens the merge search on her record.
  - The conversation page lists her other chats, so staff see both channels side by side.

**Test:** Clientes → open María López and check her timeline. Create a duplicate with the same phone; the form and the inbox match it to the existing client. Merge two records. Inbox → Sofía Hernández (Instagram) → **Poner enlace de WhatsApp en la respuesta**: the reply box holds the WhatsApp link. With Zernio connected, send it, tap it on a phone and send the WhatsApp text: the WhatsApp chat appears under Sofía's record ("Sus otros chats").

### 3. Unified inbox ✅ (⚠️ real Zernio not yet connected)

**Built**
- One list for Instagram and WhatsApp, with statuses: needs reply, waiting on client, closed.
- Assignee, tags, a waiting timer, and an overdue flag after the minutes set in Ajustes.
- Quick replies and internal notes.
- Link a conversation to a client; create a bridal inquiry from a chat.
- Side panel with the client, upcoming appointments, open quotes and balance.
- How a reply goes out depends on the channel and the 24-hour window:
  - inside 24 h: sent through the API;
  - outside it on WhatsApp: a wa.me link with the draft filled in;
  - on Instagram: copy the draft and open ig.me.
- Replies typed in the WhatsApp Business app on the phone are synced into the thread and marked as sent from the app.
- Webhooks are signed and idempotent: a repeated event or message is stored once, and the echo of our own sent message is ignored.

**Test (demo):** Bandeja has a **Simular un mensaje entrante (pruebas)** box (dev only). Send "Hola, me caso el 20 de junio, ¿tienen fecha?". The chat appears with a client, an intent and a draft. Edit and send (mock mode stores it), add a note, create the bride inquiry from the chat.

**Test (real, after SETUP step 7):** message the studio from a personal WhatsApp and Instagram account; reply from the app and from the phone.

### 4. AI assistant ✅ rules / ⚠️ Claude not yet connected

**Built**
- Triage of every incoming message: topic, urgent, wedding date, location, language, and a one-line summary.
- Reply drafts in the studio's tone, using the FAQ, the client record, upcoming appointments and live date availability for brides. They always include the right link (/reservar or /novias).
- "Revisar" on a quote: rule checks plus an AI check.
- Every AI message is a draft: nothing is sent without a person.
- Without a key, or when the API fails, triage and drafts come from built-in rules and FAQ matching.

**Test:** as above in the inbox, and Novias → a quote → Revisar. After adding the key, compare the drafts with the rule-based ones.

### 5. Today screen ✅

**Built**
- Today's appointments with payment badges.
- Chats waiting, with overdue ones highlighted.
- Tasks created by the system: new inquiry, follow-ups, overdue payments, deposit conflicts, partial transfers, reminders that need WhatsApp.
- Brides needing action (every new bride until her quote is sent, also when the form already drafted it) and bride balances due within 7 days.
- A "Revisar" card: draft quotes, unmatched payments, tomorrow's appointments without a deposit, services completed in the last 60 days with payment still missing.
- Every item links to where it is resolved.

**Test:** log in as Ines, then as the assistant and as Camila (each sees what her role allows).

### 6. Bridal inquiry page ✅

**Built**
- `/novias`, one step at a time ("Paso 1 de 4", Atrás, a summary of earlier answers with "Cambiar"): date → artist → the wedding → her details:
  - date first;
  - one card per artist the studio offers for brides (photo, package price, socials included, price per extra social), plus an optional "any artist from the team" card; each is greyed out when not available that day (optional "few spots left");
  - a WhatsApp message when no artist is free;
  - then a short form: destination, ready-by time, extra socials (in groups of 5–6 per extra artist), hair (shown only if a hair artist is free), how she found the studio.
- Shareable link with the date filled in (`/novias?fecha=2027-05-22`); it opens on the artist step.
- `/` is the clients' front door: "¿Qué quieres reservar?" with one card for an appointment (`/reservar`, hidden while online booking is paused) and one for brides (`/novias`), plus a small "Acceso del equipo" link. Signed-in staff who open `/` go to their home page.
- **How far ahead brides can ask**: Ajustes → Novias y disponibilidad → "Agenda de bodas abierta (meses hacia adelante)", e.g. 12. A later wedding date shows "Aún no abrimos la agenda para esa fecha. Recibimos solicitudes de bodas hasta el …" and the form, the availability check and the submit all refuse it. 0 (the default) = no limit.
- Spam guards: a hidden honeypot field and a minimum time on the page.
- A validation error keeps everything she typed.
- Same phone and same date update her open inquiry instead of duplicating it.

- Two brides who share a phone or Instagram each get their own inquiry, even for the same day: the name each one typed shows on the board, the calendar and her quote (`lib/bridal/bride-name.ts`), and her page says which client record she is on. The same bride asking again for the same day updates her inquiry and brings it back to "Nueva solicitud"; if she had already accepted a quote, staff get a next step instead.

**Test:** open `/novias`, pick a date, fill the form; the thank-you page appears, the inquiry is on the board under "Nueva solicitud" until staff work on her quote (with a drafted quote when she picked a specific artist and no extra socials), and a task appears on Today.

### 7. Brides pipeline ✅

**Built**
- Board by stage (filter by artist, including "Por asignar"), a "por fecha" view (how many brides are interested in each date, with their artists), and closed (lost, date taken, done).
- Bride page: answers, chat, quote versions, payments, the Artistas card (see section 15), notes, next action and due date, WhatsApp template links (e.g. quote follow-up).

**Test:** Novias → open a bride, change the stage, set the next action, open the "Por fecha" tab.

### 8. Quotes ✅

**Built**
- Automatic draft from the inquiry once the artists are assigned, in the spec's order: package with the bride's artist and her price, socials at her price per social, hair (optional when she said "not sure"), travel from the travel table and season, hotel nights from the rules, Ana Paula extras, discounts.
- The quote is grouped in sections with a subtotal each: **Servicios** (package, socials, hair), **Gastos de viaje / Travel fees** (location fee, hotel, and travel expenses such as "Viáticos de asistente (José)", checked bag, meals) and **Extras**, then discounts. Optional lines sit in their section with a checkbox. A line can carry a description in lighter text under it (the bridal makeup line gets what the artist's service includes); staff can edit it in the quote editor. The same grouping appears on the bride's page, the PDF and the staff editor. Each quote extra has an "Apartado en la cotización" field (Ajustes → Extras de cotización) to put it under Gastos de viaje or Extras; a line's type "Viáticos" puts a hand-added line under Gastos de viaje.
- An unknown destination flags "travel to price manually".
- The editor saves the whole line table. A sent quote is never edited in place: saving changes to it creates a new draft version (or use "Copiar como nueva versión"). The bride keeps seeing the sent version until the new one is sent; after that, her old link opens the newest version.
- The bride's page puts her name large at the top (stage, wedding date, place, artist), then the steps from Solicitud to Boda. The quote comes first: its total in large type, the ways to hand it to her as large buttons (**Compartir PDF**: the phone's share sheet sends the file itself to WhatsApp or Instagram, shown only where the browser can share files; **Copiar mensaje**: a message in her language with the PDF download link and the online quote, the main button where files can't be shared; **Descargar PDF**), then its lines. A draft shows "Marcar como enviada para compartir el PDF" instead (it asks first if guest hair is still at $0), and an orange notice when guest hair has no price yet. Then the wedding details as tiles, the team as cards (what each artist does and for whom), payments. On the right: the next step (red when late, orange when due today) with "Escribirle por WhatsApp", "Hecho" (clears it) and "Posponer o cambiar"; contact; that day's availability. On phones the next step comes first.
- The quote editor shows each section as a card. A line has its concept and amount in large type and its type, description, quantity, unit price and "Siempre incluida / Opcional · marcada / Opcional · sin marcar" below. Totals follow every keystroke. Each section has "Agregar línea" (several lines per save); the trash button asks "¿Quitar esta línea?" before removing a saved line. A bar at the bottom counts unsaved changes, with Descartar and Guardar cambios; while something is unsaved, sending and the review are disabled so a quote never goes out without the changes on screen.
- Public quote page with the studio's colors: optional lines she can toggle with a live total, terms, payment schedule, Accept, and a PDF.
- Accept re-checks that the quote is still valid and the bride's artist still free, creates the deposit and balance, and opens the deposit payment.
- **Another bride on the same date** (added after the spec): her quote page says "Otra novia también está cotizando esta fecha con Carla. La fecha se aparta al pagar el anticipo." only when another client has a valid sent or accepted quote for that day with that artist. No names. Switch: Ajustes → Cotizaciones → "Avisar a la novia si otra novia cotiza la misma fecha y artista" (on).
- **Accepted but not paid** (added after the spec): an accepted quote without its deposit expires at the end of its validity or N days after accepting, whichever is later (Ajustes → Cotizaciones → "Días para pagar el anticipo después de aceptar", 3). She moves to Perdida ("No pagó el anticipo", if expired quotes do), her payment link closes and staff get a task. A SPEI transfer that arrives later still books her if her artist is free.
- Expired quotes move to Perdida if the setting says so. Follow-up tasks after X days without an answer.

**Test:** Novias → bride → v1 → edit a line → Guardar cambios → Revisar → "Marcar como enviada" → "Vista de la novia" → toggle the optional hair line → Acepto → pay (simulated). Download the PDF. Then edit a sent quote: a v2 draft appears; send it and open the v1 link: it shows v2. For the travel section: a bride with Ana Paula in Puerto Vallarta, ready at 09:00, gets "Gastos de viaje" with the location fee, the night before, José's travel expenses, the checked bag and meals, and their subtotal.

### 9. Payments ✅ demo / ⚠️ real Stripe not yet connected

**Built**
- Schedule per booking: deposit (fixed or %, per package), optional middle installments, balance N months before the wedding, with a minimum time to pay for weddings that are close.
- Stripe Checkout per installment: card, MSI from $300, SPEI (not offered for short holds).
- Webhooks are signed and idempotent. One payment per PaymentIntent, so repeated and partial-then-full notifications update one row.
- A bride's deposit locks the date:
  - The first deposit wins, guarded by a database lock on the date.
  - A second bride on the same date: her inquiry moves to "date taken" and staff get a task to call her.
  - Her quote and payment pages then say her artist is no longer available and take no payment. A bride's Checkout page closes after about 30–40 minutes (her link opens a new one while the date is free), so an old tab cannot charge her for a taken date.
  - If money still arrives (both paying in the same minutes, a slow SPEI transfer, a payment recorded by staff), no booking is made and a conflict task is created.
- Manual payments (cash, the studio's card terminal, transfer to the studio's own account) with a receipt upload, plus matching for payments not yet assigned to an installment.
- Pagos tabs: upcoming, overdue, received, unmatched.
- Reminder emails before, on and after the due date (offsets in settings). Overdue installments create a task.
- Refunds are made by hand in Stripe; the app alerts staff (the spec's v1 rule).

**Test (demo):** accept a quote and click **Simular tarjeta** or **Simular SPEI** on the pay page. Pagos → Registrar pago manual with a receipt.

**Test (real):** follow SETUP step 6: test card, SPEI via "Fund cash balance", an MSI test card.

### 10. Public booking ✅

**Built**
- `/reservar`, one step at a time (five screens: service, day with a 12-day picker plus "Otra fecha", artist, time, details; Atrás and "Cambiar" go back): **service** (card shows "desde" the cheapest artist's price, and the deposit rule) → **date** → **artist**, each with her photo, name, price and deposit (artists with no free time that day are shown greyed out) → **time** with that artist. There is no "any artist": prices differ per artist, so the client always sees the price she will pay. Ana Paula is never offered here. Times come from working hours, appointments, time off and buffers.
- **Price per artist**: Ajustes → the artist → **Precios** (one field per service she does; empty = general price). The price used is her own price, else her level's price (Ajustes → Precios por artista o nivel), else the service base price (`lib/pricing/service-price.ts`). Staff appointments created without a price get the same price.
- **Deposit from the artist's price**: a percentage deposit is worked out from the chosen artist's price; a fixed deposit stays fixed.
- **Artist photo**: Ajustes → the artist → **Foto** (JPG, PNG or WebP, up to 4 MB). Without a photo the card shows her initials in her calendar color.
- Minimum notice and how far ahead the calendar is open. **Each service can open its own number of months ahead** (Ajustes → Servicios → "Agenda abierta (meses hacia adelante)", e.g. 6 for Maquillaje social); a service without one uses "Días máximos de anticipación" (Ajustes → Reservas en línea, 90 days by default). The date picker stops at that day, the page says "Agenda abierta hasta el …", and a later date shows that the calendar is not open yet. Reschedules follow the same limit. Staff can still book any date from the calendar.
- A service with a deposit holds the slot for N minutes while the client pays. If she does not pay, the hold is released and the payment page closes. A service without a deposit is confirmed straight away.
- Confirmation email with a manage link. After paying, the pay page also links to it.
- Reschedule and cancel up to the cut-off; after it, the client is asked to write on WhatsApp. A reschedule stays with the same artist, so the price and the deposit paid still match.

**Test:** As Ines: Ajustes → Equipo y horarios → Carla → Precios (Maquillaje social 2,500) and Foto. Then `/reservar` → Maquillaje social → date: each artist shows her price; choose Carla → the button reads "Apartar y pagar anticipo de $1,250". Or `/reservar` → Diseño de cejas → date → an artist → time → details → Apartar y pagar → Simular tarjeta → "Ver, cambiar o cancelar mi cita" → change the time → cancel.

### 11. Notifications ✅ email or WhatsApp/Instagram / ❌ approved WhatsApp templates

**Built**
- **Ajustes → Mensajes e IA → Avisos por correo** (an on/off switch). Off: every client notice below goes by WhatsApp or Instagram instead of email. A client without an email gets them by chat even when the switch is on.
  - **Inside the 24-hour window** (she wrote in the last 24 hours), the app sends the notice in that chat through Zernio, and it shows in the conversation. Turn this off with *Avisos por chat → Enviar los avisos por chat automáticamente*.
  - **Outside the window** (Meta does not allow it) the notice waits on **Hoy → Avisos por enviar**, and on her conversation. Staff open WhatsApp with the text already filled in (or copy it into Instagram), send it from the phone, and tap **Ya lo envié**. **Enviar ahora** appears once she writes again.
  - The chat text is the WhatsApp version of the template when there is one (`wa_balance_reminder`, `wa_appointment_reminder`), otherwise the email text.
  - With the switch off, the email field of the bride form and the booking form is optional. The pages say "te enviamos … por WhatsApp" instead of "por correo".
  - On the quote page the checkbox is now "Avisar a la clienta" and says how the notice will go.
  - The staff login link and staff alerts stay on email.
- Emails:
  - inquiry received;
  - quote sent;
  - payment link and payment received;
  - balance reminder;
  - appointment confirmation, reminder and cancellation;
  - staff login link.
- All texts are editable in Ajustes → Mensajes.
- Staff alerts by email: new inquiry, payment received, overdue, refund, failed SPEI.
- WhatsApp: staff open pre-filled templates (wa.me) from the bride page and the inbox.
- When an email cannot be sent (no client email), the reminder becomes a "send by WhatsApp" task.

**Test:** Ajustes → Correos enviados shows every email the app sent or would send (mock mode). Then turn **Avisos por correo** off. Send a bride form without an email, then send her quote: Hoy → *Avisos por enviar* shows "Cotización enviada" with **Abrir WhatsApp con el texto** (the link includes the quote link). Turn the switch back on.

### 12. Settings and reports ✅

**Built**
- **Ajustes page (list and detail):** a list of topics on the left and the chosen topic's settings on the right. The topics are Estudio y marca, Equipo y horarios, Citas y reservas, Novias y cotizaciones, Pagos, Mensajes e IA, and Registros y enlaces.
  - Each row shows its current value, such as "Anticipo paquete Equipo · 50%" or "Calendario · 07:00–21:00". A click opens that table, or the rules page scrolled to that exact field, which is highlighted. Each editor's "← Ajustes" link goes back to the same topic.
  - A search box finds a setting by name in Spanish or English, ignoring accents.
  - Each role sees only what it can change: the owner sees everything, Cotizaciones sees bridal pricing, Administración sees quick replies, and an artist sees their own time off.
  - On a phone, the topics scroll sideways above the list.
  - The topics are defined in `app/(admin)/settings/topics.ts`.
- Ajustes: artists (level, skills, hours, time off), services, prices per artist level, bridal packages, destinations, seasons, travel rates, hotel rules, Ana Paula extras, bridal price per artist.
- About 50 rules and texts: brand, limits, policies, deposits, reminders, AI tone and models.
- Message templates, FAQ, quick replies.
- Users and access (Ajustes → Usuarios y accesos, `/settings/users`): add office users and pick what each one can see or do (calendar, clients, messages, brides, quotes, bridal prices, payments, reports, artist payouts, studio settings, user management). Picking a role fills in its defaults; admin and quoter users can then be adjusted one by one (stored in `staff_users.permissions`, null = role defaults). Owner and artist access is fixed. RLS checks the same permissions (`app.can()`, `db/migrations/0016_staff_permissions.sql`). Only an owner can add or change an owner, nobody can switch off their own user or their own user access, and one active owner must remain.
- Audit log of price, quote and payment changes.
- Reports for a chosen period:
  - inquiry funnel and conversion;
  - median response time;
  - collected by method;
  - future confirmed weddings;
  - appointments per service;
  - load per artist;
  - lost reasons;
  - "how did you find us".

**Test:** open Ajustes → Pagos → Anticipo paquete Equipo: the rules page opens at that field. Search "anticipo" or "deposit". Sign in as camila@example.com: only Novias y cotizaciones and Registros y enlaces are shown. Change a package price, then create a new inquiry: its quote uses the new price, and the change shows in the audit log. Reportes → change dates.

### 13. English version ✅

Everything a client sees works in Spanish and English, and so does the staff app.

**Built**
- **Language switch** ("Español | English") at the top of every public page: `/novias`, `/reservar`, `/quote/…`, `/pay/…`, `/manage/…`, and the thank-you page.
  - The first visit follows the browser language (English browser → English page). After that, the visitor's choice is remembered.
  - Short English addresses for Instagram bios and ads: `/bridal` (opens `/novias` in English) and `/book` (opens `/reservar` in English). Any public link also accepts `?lang=en` or `?lang=es`.
- **The client's language is saved**: the bridal form or online booking she filled in sets it, and so does triage when she writes in English in the inbox. Staff can change it on the client page ("Idioma para correos y cotizaciones"). An English bride shows an **Inglés** badge on her page.
- **Everything sent to an English-speaking client is in English**:
  - emails: the English version of each template;
  - quotes: line labels, terms, PDF, file name;
  - payment labels (Deposit, Balance, Payment 2);
  - Stripe Checkout;
  - dates ("Saturday, March 13, 2027") and times (2:30 PM);
  - every link carries `?lang=en`, so the page opens in English;
  - the AI draft in the inbox, and the rule-based draft when AI is off;
  - the WhatsApp texts on the bride page.
- **Every quote is kept in both languages.** Each line has a Spanish and an English text (concept and description), and the quote has notes and terms in both. This means:
  - the bride's page and the PDF show one language in full, following `?lang=` (her own language by default);
  - staff download either one: "PDF en español" / "PDF en inglés" in the quote editor (a dot marks her language), and a small link for the other language under the big PDF buttons on the bride page;
  - the editor has an "Español | Inglés" switch above the lines. The English side marks each text that has no English (orange field, count on the switch) and says where to write it: here for this quote, or in Ajustes for the next ones;
  - a text with no English is shown in Spanish on the English page and PDF. A new quote gets its English from Ajustes, and an Ajustes field left empty stays empty in English, so the editor can flag it;
  - quotes made before this change got the other language too (migration 0023, run `pnpm db:migrate`): every text the app wrote itself (package, socials, hair, travel, hotel, extras, descriptions, terms). A text typed or edited by hand is left as it is, so check it in the editor or use "Recalcular nueva versión". The text in the bride's own language never changes.
- The staff app shows the studio's own texts in the reader's language too: quote lines on the bride page and in the review, service names in Pagos a artistas, Reportes (and its CSV) and Captura rápida, conversation tags, payment names on the client page, and the lists in Ajustes. Messages, client notes and quick replies stay in the language they were written in.
- **Error messages** (slot just taken, quote expired, too late to change, etc.) are shown in the visitor's language.
- **Studio texts get an English field next to the Spanish one**. An empty English field falls back to the Spanish text. The English fields are:
  - Ajustes → Servicios: name, description;
  - Paquetes de novia: name, includes, hair includes;
  - Precios de novia por artista: includes;
  - Extras de cotización: concept;
  - Paquete en el estudio (Reglas y políticas): includes;
  - Plantillas de mensajes: subject, body;
  - Reglas y políticas: cancellation policy, bridal intro text, quote terms, bank details, "How did you hear about us" options.
- The demo data has English versions of every email template, service, package and extra.

**Test**
1. Open `/book`: the page is in English with AM/PM times. Book "Brow design", simulate the card payment, and change and cancel the appointment. Everything is in English.
2. Ajustes → Correos enviados shows the English cancellation email, and its link ends in `?lang=en`.
3. Click **Español** at the top: the page switches, and the choice is remembered on the next page.
4. With an English browser (or `/bridal`), fill in the bride form. As staff, open her: she has the **Inglés** badge, and her draft quote reads "Additional guest makeup", "Bridal hair"… Send it, then open "Vista de la novia" and the PDF: both are in English.
5. In the quote editor, click "PDF en español": the whole PDF is in Spanish (lines, notes, terms, footer). "PDF en inglés" is all English. Switch the editor to **Inglés**, clear the English of a line, and the count and the orange field show it is missing.

**Staff app in English**
- Every staff member chooses **Español | English** at the top of the sidebar (in the top bar on a phone). The choice is saved on their user, so it follows them to any device, and the login page uses it after they sign out.
- Everything the app writes is translated: menus, pages, buttons, forms, flash messages, errors, settings and the table editors in Ajustes, status labels, dates (Sat, May 22, 2027 · 4:00 PM) and reports. Task titles and "next actions" saved in Spanish (e.g. "Nueva novia: … Revisa y envía la cotización.") are shown in English, including the dates inside them.
- **What stays as written** is your data: client names and messages, service and package names, message templates, and the emails sent to Spanish-speaking clients. A Spanish-speaking client still gets Spanish; the staff member's language never changes what a client receives.
- Test: sign in, click **English** in the sidebar: "Hoy" becomes "Today", and Pagos, Ajustes, the calendar and the quote pages are in English. Open another page or sign in again: still English. Click **Español** to go back. Every other staff member still sees Spanish.
- The English texts are in `messages/staff-en.ts`. A unit test fails if any staff text in the code has no English, so new screens cannot ship half-translated.

**Not translated**
- Destination names: place names are the same in both languages.
- FAQ answers. The AI translates them in its draft; the rule-based draft (AI off) quotes them in Spanish.
- Prices are always pesos in Mexican format ($1,800); English pages add "Prices in Mexican pesos (MXN)".

### 14. Artist commissions and weekly payouts ✅ (added after the spec)

The spec listed artist commissions as out of scope for v1; they were added on request. **Owner only**: no other role sees the menu item, the page or the commission field, and RLS hides both tables from them (`db/migrations/0007_artist_payouts.sql`).

**Built**
- **Commission per artist** (Ajustes → Equipo y horarios → the artist → "Comisión"): a percentage of the price of each appointment she does, and a fixed amount per wedding. Wedding appointments carry no price (the wedding is billed as a whole), so they earn the fixed fee.
- **Pagos a artistas** (`/payouts`): one week at a time, Monday to Sunday in studio time. Per artist: appointments, weddings, sales, amount to pay and status; "Ver citas" lists each appointment and what it earns. Confirmed and completed appointments count; cancelled, no-show and held do not.
- **Mark paid** per artist or for the whole week; "Deshacer" undoes it. The amount is recomputed on the server and saved as it was at that moment. If an appointment or the commission changes afterwards, the row shows "Pagado, cambió" with the difference, and "Actualizar pago" records the new amount.
- **Earlier unpaid weeks** (last 8) are listed under the table.

**Test:** As Ines: Ajustes → Equipo y horarios → Carla → Comisión 40 %, $1,500 per wedding → Guardar. Open **Pagos a artistas**: Carla's week shows 40 % of her appointment prices. Press "Marcar pagado", then change her commission: the row shows "Pagado, cambió". Log in as asistente@example.com: no "Pagos a artistas" in the menu, and `/payouts` shows the 403 page.

### 15. An artist per bride ✅ (added after the spec)

There is no "APC team" option any more. Every bride is tied to one artist, because that artist's calendar must be free and is blocked once the bride pays.

**Built**
- **Which artists brides can pick, and their prices:** Ajustes → Novias y cotizaciones → **Precios de novia por artista**, or the **Novias** card on each artist's page (Equipo y horarios → the artist).
  - "Se ofrece a las novias": she appears as a card on `/novias`.
  - Precio novia, Socials incluidos, Precio por social adicional: empty means the bridal package of her tier.
  - Qué incluye (Spanish and English): what her service includes. It appears in lighter text under the bridal makeup line of the quote (page and PDF) and on her card in the bride form. Empty = the package text.
  - Tiers: travel, hotel, extras and deposits keep two tiers, Ana Paula and every other artist. Ana Paula is one of the artists and keeps her daily and yearly limits and her travel extras.
- **Socials included** in a package: the bridal package's "Socials incluidos" (Ajustes → Paquetes de novia). The artist card shows it, and the quote reads "Maquillaje de novia con Carla (incluye 2 socials)". The bride's artist does those socials herself.
- **Extra socials** are done by extra social-only artists, each doing between a minimum and a maximum (Ajustes → Novias y cotizaciones → **Socials adicionales: mínimo / máximo por artista adicional**, 5 and 6 by default). The bride chooses 0, 5–6, 10–12, 15–18…; the form only offers as many groups as there are artists free that day.
- **"Cualquier artista del equipo"** (setting `bridal.offer_any_artist`, on by default): priced at the team package. Before the quote, staff pick a free artist on the bride's page.
- **Artistas card** on the bride's page: shows the artist she asked for. Staff choose the bride's artist, one social artist per group (the free ones are prefilled as suggestions) and the hair artist ("Al pagar el anticipo" picks the first free one then).
  - Every option shows whether the artist is free, booked, at her limit, or in **another bride's pending quote** that day, and whether she already has another role on this wedding.
  - **One artist does one thing** per wedding: the bride's makeup, additional socials or hair. Saving the same artist in two roles is refused.
  - **Hair:** when the bride wants hair (yes or not sure), a free hair artist is picked as soon as she sends the form (one without another bride's pending quote first); staff can change her. The quote waits until a hair artist is set (or Peinado is "No"). If hair was optional and the bride leaves it out, the hair artist is not booked.
  - **Whose hair** (bride form "¿Para quién es el peinado?", the hairstylist's row on her page, and "Editar datos de la boda"): **Novia + sociales** (the bridal hair package and the guests beyond it), **Solo novia** (the package only, no guests) or **Solo sociales** (no bridal package; the guest hair lines go on the quote at $0 with the flag "Peinado solo de sociales: escribe el precio a mano", and the main hairstylist shares the guests with additional ones when there are more than she does). The data row, the hairstylist picker and the team cards say whom each hairstylist does ("Peinado · novia + 3 sociales", "Peinadora adicional · 5 sociales").
  - **The quote names the artists:** "Maquillaje social adicional con Daniela y Fernanda", "Peinado novia con Héctor" (English: "Additional guest makeup with Daniela and Fernanda", "Bridal hair with Héctor"). If staff change the artists after the quote was made, the check before sending warns to make a new version.
  - "Generar cotización" stays disabled while an artist is missing or not free; sending a quote in that state is refused, and the quote check flags it.
- **Blocking:** nothing is blocked before payment. Same-day open quotes that use the same artists are shown as "cotización pendiente" on the bride's page, the availability card and the AI quote check. When the deposit is paid:
  - every assigned artist gets the wedding in her calendar (with the same hours);
  - other open brides that day whose artist is no longer free move to "Fecha ocupada" with a task to offer another artist;
  - if only a social or hair artist clashes, they stay open with a task to reassign.
  - Changing the artists of a booked wedding moves the appointments (removed artists' appointments are cancelled).
- Migration `0009_bridal_artists.sql` moves existing data: every active makeup artist is offered, booked weddings keep their artists, Ana Paula inquiries point to her, and the old staffing rules table is removed.

**Test:** Open `/novias`, pick a date: Ana Paula, Carla ($22,000, incluye 2 socials), Daniela, Fernanda and "Cualquier artista del equipo" appear (Gabriela is not offered). Choose Carla, 5 socials adicionales. As Camila: open the bride → Artistas shows Carla and a suggested social artist → Guardar artistas → Generar cotización. Send it, accept and pay as the bride: Carla and the social artist have the wedding in the Calendario. Start a second bride on the same date with Carla: Carla is greyed out. Then try the date with "Cualquier artista": the bride's page shows who is free and who has a pending quote.

### 16. Staff app redesign ✅ (added after the spec)

A new look for the staff app only, from the "Apple style" mockups. **The client pages are unchanged**: their screenshots before and after are pixel-identical, on desktop, on a phone and in dark mode. The new look applies inside the `.staff` class of the staff layout, so `/`, `/novias`, `/book`, quotes and pay pages keep the brand look from Ajustes → Marca.

**Built**
- **Theme** (`app/globals.css`): system font and grey-white surfaces. Colours have fixed meanings: red = act now, orange = soon, green = paid or done, blue = messages and links, indigo = brides. Buttons, cards, inputs, badges and tables are restyled through the existing classes, so pages needed no changes. Tabs (`<Tabs>`) and the Día/Semana switch are segmented controls. Stat tiles have a coloured icon, and a red number only when something is wrong.
- **Sidebar**:
  - icons and sections (Dinero, Estudio), plus a search field (⌘K);
  - grey counts for Inbox, Novias and Calendario (today's appointments);
  - a **red badge only for what is late**: chats past the reply time, overdue payments (`lib/nav-badges.ts`).
  - "Reducir menú" at the bottom (or ⌘\ / Ctrl+\) shrinks it to icons only, for more room. Names show on hover, late items keep their red badge, and the choice is remembered per browser (cookie `apc_sidebar`).
- **Calendar**:
  - each artist's colour tints her blocks, with text that keeps 4.5:1 contrast for any colour (`lib/colors.ts`, unit-tested);
  - statuses: upcoming = tint, finished = paler tint with ✓, held = stripes and a dashed edge, wedding = deep indigo, money missing after the service = red ring;
  - the legend shows real sample blocks;
  - the quick view shows what is still owed, with **Cobrar $X**. It opens the appointment with "Registrar pago manual" already unfolded (the receipt is sent as before);
  - Ajustes → an artist → Color offers bright swatches, and the demo seeds use them. Existing artists keep their colour until it is changed there.
- **Hoy**:
  - four tiles: Urgente, Por responder, Citas hoy (with the next one), Cobrado hoy;
  - one **Para hacer** list grouped Ahora / Hoy / Mañana / Próximos días (`lib/today.ts`, unit-tested). It holds late chats, unpaid finished services, bride balances, tomorrow's appointments without a deposit, bride next steps, tasks (with a "Listo" button), draft quotes and unmatched payments;
  - the next appointment (Cobrar and chat buttons), today's appointments as tinted rows, and the Inbox list;
  - "Avisos por enviar" works as before.
- **Phones**:
  - a tab bar for Hoy, Calendario, Inbox and Pagos, with badges;
  - "Más" opens the rest of the menu as a sheet;
  - a search button in the top bar.
- **⌘K / Ctrl+K search** (`components/command-palette.tsx`, `app/(admin)/search-actions.ts`):
  - finds clients, their appointments and brides by name, phone or @, with the staff member's own access (RLS and permissions);
  - the first row is the next thing to do (her next appointment, or the bride's next step);
  - it also jumps to pages and "Nueva cita".
- **Light or dark**: each staff member picks Automático (follows the device), Claro or Oscuro in Ajustes → Apariencia or Mi cuenta; saved in `staff_users.theme` (0020, changed only through `app.set_staff_theme`, which touches the caller's own row). Staff app only.
- **Inbox** on wide screens (≥1280 px) has three columns: the conversation list (with the same filter), the conversation, and the client panel.

**Test:** As Ines, open Hoy and the Calendario in day and week view; press ⌘K and type "sof"; open a conversation on a wide window; switch the computer to dark mode; open the app on a phone.

**Second pass: every page matched to its mockup (20 December 2026)**
- **Inbox**: two panes (three on wide screens). Search, status buttons with counts, channel and tag chips, and an avatar per chat. The AI draft is a card with "Usar este borrador"; the text box starts empty. "Nota interna" is a tab of the composer. The client panel holds past visits, upcoming appointments, tags, "Pasar a WhatsApp", "¿Es novia?" and "Unir".
- **Novias**: a board with six active stages and four closed ones as chips with counts. Cards are outlined red when the next step is due and yellow when another bride has the date. Each card shows its artists' avatars and the latest quote total. Search, an artist filter and a "Por fecha" view.
- **Bride page**: a stage stepper, a red banner when the next step is due, read-only wedding details with Editar, coloured team cards, the quote lines and payment plan, and a right column for contact, availability, next step and notes.
- **Appointment page**: a hero card with a status switch (Apartada / Confirmada / Completada), "Cobrar saldo" in the banner, and details, history, client and payments as rows.
- **Clientes** and **client page**: tinted avatars, Todas / Novias / Con saldo pendiente, a profile card with action circles and four number tiles, and the data form inline.
- **Pagos**: a ring tile for this month, Por cobrar split this week / later, a red Vencido tile, and rows grouped "Esta semana" / "Más adelante".
- **Pagos a artistas**: a week stepper, coloured tiles, an artist table with avatars and status chips (click a name to see her appointments), and earlier unpaid weeks with their own "Marcar pagado". **Exportar** downloads the week as CSV.
- **Reportes**: Semana / Mes / Trimestre / Año, each compared with the same days of the period before (`reportPeriod` in `lib/reports.ts`, unit-tested). A custom range is under "Fechas". The tables are now bar charts, and **Exportar CSV** downloads the numbers (`lib/csv.ts`; text that starts like a spreadsheet formula is escaped).
- **Ajustes**: a grouped list like Apple Settings (profile, coloured topic icons, artist colours); each topic opens on its own page with "‹ Ajustes" back.
- **Mis bloqueos**: upcoming blocks with date tiles, a red warning when a block covers one of her appointments, a month calendar with dots, and a form with a "Todo el día" switch.
- **Mi cuenta**: a profile header with her calendar colour, the language switch, the password form in rows and "Cerrar sesión".
- Fixed along the way: the Clientes counts were always 0 (an unqualified column in a subquery), and the calendar's Filtros panel opened on its own and covered the board.
- Checked on 20 December 2026: unit 233 passed, integration 116 passed, end to end 12 of 12 (after pointing "staff app in English" at the Clientes search box's label, since the visible placeholder is now shorter), typecheck and lint clean. The production build was not rerun. No client page imports the changed staff components, and the CSS changes are new classes or scoped to `.staff`.
- **Nueva cita** opens as a pop-up over the page you are on (Hoy, the calendar, a client, ⌘K). It has four steps and a summary:
  - **Clienta**: search by name, phone or @instagram, or create a new client: her name first (required), then WhatsApp, Instagram and email (optional).
  - **Artista y servicio**: choosing an artist leaves only the services she does (her skills in Ajustes, "Hace"); names only, the price is in the Resumen once there is an artist. Or a free block. At the studio or at home (with the address).
  - **Fecha y hora**: a week strip, then each artist's free times for that day, with the price and deposit (`staffDaySlots` in `lib/booking`). "Sólo horas libres" also lists artists who are off or full, with the reason. "Otra hora" sets any artist and time by hand.
  - **Pago**: hold and ask for the deposit, or confirm without one.
  - The **Resumen** shows the date, client, price, deposit and place. A switch decides whether the client gets the payment link or the confirmation; it is on by default and staff turn it off when they do not want to send anything. "Agendar y copiar enlace de pago" books and copies the deposit link, with or without that switch. Duration, price and source are under "Más opciones".
  - A direct link or a refresh of `/calendar/new` shows the same form as a full page. Esc or a click outside closes the pop-up. An error keeps what was typed.
- **Calendario**: the artist chips (and the avatars on phones) pick several artists. From "Todas", a click shows only that artist; each next click adds one; clicking a chosen one removes it, and removing the last goes back to "Todas" (`?artist=` holds a comma-separated list).
- **Asistente**: a floating rounded panel in the app style, with message bubbles, suggestions in an inset list, a typing indicator and a round send button.
- Everything clickable in the staff app shows the hand cursor (Tailwind v4 leaves buttons with the arrow), and segmented controls such as the language switch highlight on hover. The client pages are unchanged.
- **Cita → Historial** is one timeline, newest first: created (by whom, or online by the client), rescheduled, deposit or balance requested, payments received (method, date, who recorded it or Stripe), and payment corrections. Staff who can record payments (owner and admin by default) can **Corregir** a payment recorded by hand: change the amount, method, date, reference or notes (optional reason), or delete one recorded by mistake (reason required). Each correction keeps the old and new values in `payment_changes` (0019, append-only, readable by whoever sees payments) and in the audit log; the installment's paid amount and status are worked out again and nothing is sent to the client. Card and SPEI payments that came through Stripe cannot be changed here (refunds are done in Stripe). Artists see the appointment's history without payments.
- **Cita** header tile: the time no longer wraps in English (AM/PM sits small under it).
- **Chat** (Inbox) looks like the app it came from: WhatsApp threads on the beige wallpaper with green outgoing bubbles, a tail on the first bubble of a group and the time inside the bubble; Instagram threads with grey incoming and blue-purple outgoing pills. Messages from the same side within 5 minutes are grouped, days get a centred pill, internal notes are yellow and centred. Long words and links wrap inside the bubble instead of widening the page, and links open in a new tab. Dark mode uses each app's dark colours.
- **Calendario** day cards show as many lines as the slot fits and end a line with "…" instead of cutting text off; the payment badge (Anticipo, Pagado, Por cobrar…) sits at the top right of each card. Hover shows the full time range, client, service and status.
- Checked on 20 December 2026, after the chat, calendar card, theme and translation changes: unit 233 passed, integration 122 passed (including payment corrections and the English-template fallback), end to end 12 of 12, typecheck and lint clean; the production build was not rerun. An English pass over every staff page (as Ines) found no staff text left in Spanish besides data (client names, messages, studio texts written only in Spanish, copies of sent emails).
- **Translations**: fixed the staff texts still shown in Spanish in English (Inbox "Esperando" filter, "Siguiente cita" on Hoy, the quote check note, the wedding note "Boda (principal) · … · hora por confirmar"); service names follow the staff language on Hoy, client, chat, calendar tooltips and the appointment form (Captura rápida keeps the Spanish names that the paper agendas use). The staff-i18n test now also checks texts picked from label maps (`<T>{LABEL[k]}</T>`, `<T>{a ? "x" : "y"}</T>`), and `<T>` keeps the spaces around a text.
- **Client notices in one language**: when a template's English text is empty in Ajustes, an English-speaking client now gets the whole notice in Spanish (Spanish date, service and policy) instead of a Spanish text with English dates and an English policy. `noticeLocale()` in lib/notifications/notify.ts decides it per template; the template editor says so under "Texto (inglés)".
- Still different from the mockups: the Inbox's "Más corto" draft button has no backend yet, so it is not shown. Ajustes shows no "cosas por revisar" count: the app has no list of missing settings yet.

- **Asistente: fotos.** Staff can take a photo (on phones), upload up to 4, or paste one in the chat: a page of the paper agenda, a list, a screenshot. Claude reads it and proposes the appointments, blocks or changes; what is missing or unclear it asks for in one list. Nothing is saved until the cards are accepted; cards without warnings can be accepted together. A new appointment's card warns about clashes, days off, a client who already exists or already has an appointment that day. A deposit already paid is recorded with its date and method, without messaging the client. Photos are shrunk in the browser and are not stored on the server; they go to Claude with the conversation (the privacy notice says so). **Not tested with the real Claude API yet** (no key here; the flow was checked with a stand-in): try a few real agenda pages before relying on it.

### 17. Services booked together and suggestions ✅ (added after the spec)

**Built**
- **Joint services** (Ajustes → Citas y reservas → Servicios conjuntos): two or three parts, each with one or more services the client chooses from (e.g. makeup + any of the hair services). They appear first in `/reservar`. Whoever clicks only makeup or only hair is offered the joint service before the date.
- The client picks one artist per part and a start time. A time is shown only when every part has a free artist (`lib/availability/together.ts`, pure and unit-tested). Artists who do not fit with the one already chosen say so.
- **Timing** (rule "Horarios de servicios juntos"): one after the other, in either order (default), or at the same time with different artists.
- **Suggestions** on the last step, before paying: "Otras clientas también agregan". They come from the joint services that include what she chose and from each service's "Sugerir también" list (Ajustes → Servicios). A service is suggested only if an artist is free right after or right before, without moving the chosen time, and never one of a category already chosen. Up to 4 services per booking.
- Each service is its own appointment (artist, price, deposit, commission), joined by `appointments.booking_group_id`. They are booked in one transaction (all or none) and share one payment, confirmation, reminder and manage link. On that link the client moves everything together, and can cancel one service or all.
- The staff appointment page shows "Reservado junto con". Staff changes to one appointment do not touch the others.
- Migration `0024` creates "Maquillaje y peinado" from the active online makeup and hair services, if both exist.

**Test:** `/reservar` → Maquillaje social → Maquillaje y peinado → a day → an artist for each → a time → pay one deposit → open the manage link. Then again with "Sólo Maquillaje social": hair is suggested on the last step.

**Limits:** the price is the sum of the services; there is no package discount. Suggestions are chosen by the studio, not worked out from past bookings.

- Checked on 22 December 2026: unit 257 passed, integration 138 passed, end to end 14 of 14, typecheck, lint and the production build clean. Payments were tested in demo mode and with simulated Stripe events, not against a real Stripe account.

---

## 3. Automated tests

| Suite | Command | Result |
| --- | --- | --- |
| Unit (pricing incl. English quote lines, slots, bridal availability, payment schedule, messaging rules, iCal, AI fallbacks, dictionary parity, language helpers, every staff text has English, Ajustes topics per role, notice routing, handoff codes and phone detection, appointment balance and "payment missing" badge, how far ahead the calendar is open) | `pnpm test` | 160 passed |
| Integration (real Postgres: double booking, concurrency, RLS per role, inbox webhooks, bridal flow incl. "first deposit wins", Stripe events incl. SPEI and duplicates, cron, online booking, English client emails/quotes/links, staff language, notices by chat incl. the 24-hour window and RLS fallback, Instagram → WhatsApp linking, artist payouts incl. owner-only RLS, price and deposit per artist, sending a quote closes its task, bridal artists: specific or any artist, socials rule, pending quotes, calendars blocked on deposit, reassignment, quote sections, artist names on the quote, one role per artist, optional hair not booked, end-of-service balance by cash, terminal, link or later, chat links per client, months ahead per service) | `pnpm test:integration` | 72 passed |
| End to end (browser: online booking with pay → reschedule → cancel; bride picks Carla with 5 extra socials → staff assign the social artist → quote → accept → pay → booked, PDF; quote versions and old links; language switch; English booking and English bride → quote → PDF → pay; staff app switched to English and back; studio without email: bride form, quote notice on Hoy, sent from WhatsApp; completing a service unpaid → flagged → balance collected) | `pnpm e2e` | 9 passed |
| Typecheck, lint, production build | `pnpm typecheck`, `pnpm lint`, `pnpm build` | clean |

Problems the tests found and that were fixed along the way:
- React 19 cleared the bride's form after a validation error and silently switched her package choice back to "team".
- The bot check could be skipped by leaving out the timer field.
- `/reservar` and the public brand colors were frozen at build time.
- A double-escaping bug in the iCal feed.
- Editing a sent quote changed it in place, and the bride's link stopped working until it was re-sent (spec rule: changes create a new version).
- The Today screen was missing draft quotes, unmatched payments and tomorrow's appointments without a deposit.

Checked for the staff redesign (19 December 2026):
- Unit tests: 227 passed (they include the new colour and Hoy grouping tests).
- Typecheck, lint and production build: clean.
- Integration: 116 passed, on plain runs and with the file order shuffled (seeds 1, 7, 42, 99, 123, 2024). The earlier random failures came from tests leaving data behind for later files: an extra active owner (which let the last-owner check demote Ines), test artists and a quote extra left active. Each test now cleans up after itself. Search also no longer reads digits inside a word query as a phone number, so "Ana 2349" no longer matches a stranger whose phone contains 2349; a query of only digits and phone signs still searches phones.
- End to end: 12 of 12 passed. "English bride" expected `quote-v1.pdf`, but a bride whose artist is free gets a draft v1 when she submits (December 11 change), so staff's "Recalcular nueva versión" makes v2. The test now expects the version the click creates.

---

## 4. What needs your attention

### Accounts and keys (SETUP.md)
1. **Stripe Mexico account** (business entity, RFC, bank account): turn on cards, bank transfers and MSI in the Dashboard, add the webhook, and run the test-mode checks.
2. **Zernio**:
   - Connect Instagram and WhatsApp (coexistence).
   - Ask Zernio first whether WhatsApp Web or a second phone will be unlinked.
   - Set up the webhook with a secret.
   - The first real webhook is the moment to confirm the payload fields match: the code follows Zernio's documented examples.
3. **Resend**: verify the domain.
4. **Claude API key**, with a spend limit.
5. **Supabase**: project, Storage bucket `receipts`, backups.
6. **Vercel**: Pro plan for hourly jobs, or change the cron to daily.

### Your data (Ajustes; the spec's "open decisions")
- Services, artists, hours, and which artists do hair; deposits and cancellation policy for social bookings.
- Camila's travel table: destinations, fees per package and season, night-before/after thresholds, Ana Paula extras, which artists brides can pick and their prices (Precios de novia por artista).
- FAQ entries and quick replies: the drafts are only as good as these.
- The inbox overdue minutes and who answers chats.
- Privacy notice (`/aviso-de-privacidad`, English at `/privacy`): the text is in `messages/privacy.ts`; the legal name, full address, privacy email and who answers requests come from Ajustes → Estudio. Have a Mexican lawyer review it, and update it when the app collects new data or uses a new provider.
- **English texts**: the demo English versions are a starting point. Have someone fluent review them, then write the English fields for your real services, packages, policies and bank details (Ajustes; see SETUP step 4.8). An empty English field shows the Spanish text to English visitors. The staff app's English (`messages/staff-en.ts`) is worth the same review if English-speaking staff will use it.

### Not built yet
- **Approved WhatsApp templates** (Meta) for notices outside the 24-hour window. Today, without email, those notices wait on Hoy and staff send them from the phone (free). Sending them automatically needs templates approved in Meta and Zernio's template-send endpoint; Meta charges for each one.
- **AI-written follow-ups** for brides who went quiet: the app creates follow-up tasks on day 3 and 7 and offers an editable WhatsApp template, but the text is not AI-generated per bride.
- **Sentry / uptime monitoring**: not installed. Recommended before launch.
- **Rate limiting** on public endpoints (`/api/public/*`, the forms): only a honeypot and time check exist. Turn on Vercel Firewall rate limiting for `/novias`, `/reservar` and `/api/public/*`.
- **CFDI invoices**: open decision; not built.
- **Client data export/deletion on request** (privacy law): merge exists; export and delete are manual (Supabase table editor) for now.
- **Prompt test set**: the spec asks for tests on real anonymized chats. The fallbacks are tested; the live AI prompts are not evaluated yet. Collect 20–30 anonymized chats after launch and check drafts against them.
- **Staging environment**: SETUP describes production. For staging, repeat steps 2–3 with a second Supabase project and Stripe test keys.

### Known limits to be aware of
- **Holds and Stripe**: Checkout pages stay open for at least 30 minutes (Stripe's minimum), even if the hold is shorter. If a client pays after her hold ended, the payment is recorded and staff get an alert to rebook or refund.
- **Receipts**: without Supabase Storage they are saved to the server's disk, which Vercel wipes. Set the Supabase variables in production.
- **Login**: staff log in with an email link, or with email and password once they create one in Mi cuenta (scrypt hashes in `staff_passwords`, service connection only; "¿Olvidaste tu contraseña?" emails a reset link; failed attempts are limited per email and per IP in `auth_attempts`; a password change signs out other devices). Until Resend works in production, a person without a password can only log in through the dev shortcut, which is disabled in production.
- **An artist leaving**: Ajustes → her page → Dar de baja lists her upcoming appointments, moves them all to another artist (clashes, time off, missing skill and weddings she already works stay listed), and only then deactivates her. Deactivating also switches off her artist login and her iCal feed. The calendar keeps an inactive artist's column on days where she still has appointments.
- **Instagram → WhatsApp linking needs the code**: if the client deletes the "Ref …" text before sending, or writes from another number, the WhatsApp chat starts as a new record. Join them with "Unir fichas" on the conversation or the client page.
- **Chat notices sent automatically** (switch "Avisos por chat", on by default) are the same fixed texts the emails had; AI drafts are still never sent on their own.
- **Staff dark mode** is chosen per staff member (Automático, Claro or Oscuro). The login page keeps the old look and follows the device.
- **Emails are sent inside database transactions** in a few jobs. A rare failure after sending could send a reminder twice; it never loses one.

---

## 5. Where the build differs from the spec, and why

| Spec | Built | Why |
| --- | --- | --- |
| FullCalendar resource timeline | Own calendar board (day/week, column per artist, drag and drop, payment badges) | The resource timeline is a paid FullCalendar Premium license; the custom board covers the listed needs. If you prefer FullCalendar later, the data API (`lib/calendar.ts`) stays the same. |
| Supabase Auth (magic link) | Own magic-link login (hashed one-time tokens, signed session cookie, roles in `staff_users`) | Lets the database apply RLS per staff member through one connection (`asStaff`), avoids a second user table to keep in sync, and works the same locally and on Supabase. |
| shadcn/ui, React Email | Tailwind components; plain-text email templates stored in the database | The studio can edit every email text in Ajustes without a deploy. |
| Drizzle-generated migrations | Hand-written SQL migrations | RLS policies, exclusion constraints and triggers are clearer in SQL. |
| Prompts in `/lib/ai/prompts` | Prompts sit next to each call in `lib/ai/*.ts` | Each prompt is short and tied to its schema. |
| Bride chooses "Ana Paula or the team"; team staffing rule per number of socials | Bride chooses an artist (or any free artist, assigned by staff); extra socials in groups of 5–6 per extra artist | Requested by the studio: each wedding must block a specific artist's calendar (section 15). |
| Booking confirmation "by email and WhatsApp" | Email only (WhatsApp via staff) | See "Not built yet". |
