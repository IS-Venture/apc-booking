// Drizzle table definitions. The SQL in db/migrations is the source of truth
// (RLS, exclusion constraints); keep this file in step with it.
import { sql } from "drizzle-orm";
import {
  pgTable, uuid, text, integer, boolean, timestamp, date, time, jsonb,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const stamps = {
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
};

export type Option = "ana_paula" | "team";
export type ArtistLevel = "ana_paula" | "senior" | "team";
export type Role = "owner" | "admin" | "quoter" | "artist";

export const artists = pgTable("artists", {
  id: id(),
  name: text("name").notNull(),
  level: text("level").$type<ArtistLevel>().notNull().default("team"),
  skills: text("skills").array().$type<string[]>().notNull().default(["makeup"]),
  color: text("color").notNull().default("#b08968"),
  email: text("email"),
  phoneE164: text("phone_e164"),
  active: boolean("active").notNull().default(true),
  sort: integer("sort").notNull().default(0),
  icalToken: text("ical_token").notNull().default(sql`app.random_token()`),
  /** storage key of the photo shown on the booking page (0008_artist_prices_photos.sql) */
  photoFile: text("photo_file"),
  ...stamps,
});

export type StaffTheme = "system" | "light" | "dark";

export const staffUsers = pgTable("staff_users", {
  id: id(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  role: text("role").$type<Role>().notNull(),
  artistId: uuid("artist_id"),
  active: boolean("active").notNull().default(true),
  lastLoginAt: ts("last_login_at"),
  /** Language of the staff app for this person (0005_staff_language.sql). */
  language: text("language").$type<"es" | "en">().notNull().default("es"),
  /** Look of the staff app for this person: follows the device, or always light or dark (0020_staff_theme.sql). */
  theme: text("theme").$type<StaffTheme>().notNull().default("system"),
  /** Own access list of an admin/quoter user; null = the role's defaults (0016_staff_permissions.sql, lib/auth/permissions.ts). */
  permissions: text("permissions").array(),
  /** Bumped on password change or deactivation: older session cookies stop working (0018). */
  sessionVersion: integer("session_version").notNull().default(0),
  ...stamps,
});

/** Optional staff password (scrypt hash). Service connection only: RLS has no policy (0018). */
export const staffPasswords = pgTable("staff_passwords", {
  staffUserId: uuid("staff_user_id").primaryKey(),
  passwordHash: text("password_hash").notNull(),
  ...stamps,
});

export const authTokens = pgTable("auth_tokens", {
  id: id(),
  email: text("email").notNull(),
  tokenHash: text("token_hash").notNull(),
  /** login = sign-in link, password_reset = link to choose a new password (0018) */
  purpose: text("purpose").$type<"login" | "password_reset">().notNull().default("login"),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
  ...stamps,
});

/** Sign-in attempts for rate limiting; key = sha256 of email or IP (0018). */
export const authAttempts = pgTable("auth_attempts", {
  id: id(),
  kind: text("kind").$type<"password" | "link" | "reset">().notNull(),
  key: text("key").notNull(),
  ok: boolean("ok").notNull().default(false),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const workingHours = pgTable("working_hours", {
  id: id(),
  artistId: uuid("artist_id").notNull(),
  weekday: integer("weekday").notNull(),
  startTime: time("start_time").notNull(),
  endTime: time("end_time").notNull(),
  ...stamps,
});

export const timeOff = pgTable("time_off", {
  id: id(),
  artistId: uuid("artist_id").notNull(),
  startsAt: ts("starts_at").notNull(),
  endsAt: ts("ends_at").notNull(),
  kind: text("kind").notNull().default("time_off"),
  reason: text("reason"),
  ...stamps,
});

export const services = pgTable("services", {
  id: id(),
  nameEs: text("name_es").notNull(),
  descriptionEs: text("description_es"),
  nameEn: text("name_en"),
  descriptionEn: text("description_en"),
  category: text("category").notNull(),
  skillRequired: text("skill_required").notNull().default("makeup"),
  durationMin: integer("duration_min").notNull(),
  bufferMin: integer("buffer_min").notNull().default(0),
  priceCents: integer("price_cents").notNull().default(0),
  currency: text("currency").notNull().default("MXN"),
  depositType: text("deposit_type").$type<"none" | "fixed" | "percent">().notNull().default("none"),
  depositValue: integer("deposit_value").notNull().default(0),
  bookableOnline: boolean("bookable_online").notNull().default(false),
  /** months ahead the service can be booked online; null = setting booking.max_days_ahead */
  maxMonthsAhead: integer("max_months_ahead"),
  /** services suggested at the end of an online booking of this one (0024) */
  suggestedServiceIds: uuid("suggested_service_ids").array().notNull().default([]),
  active: boolean("active").notNull().default(true),
  sort: integer("sort").notNull().default(0),
  ...stamps,
});

/**
 * Joint services (0024_services_together.sql), e.g. "Maquillaje y peinado". Each part lists services
 * of which the client picks one; the third part is optional. Price, duration and artists come from
 * the services picked, which are booked as one appointment each (appointments.booking_group_id).
 */
export const serviceCombos = pgTable("service_combos", {
  id: id(),
  nameEs: text("name_es").notNull(),
  nameEn: text("name_en"),
  descriptionEs: text("description_es"),
  descriptionEn: text("description_en"),
  part1ServiceIds: uuid("part1_service_ids").array().notNull().default([]),
  part2ServiceIds: uuid("part2_service_ids").array().notNull().default([]),
  part3ServiceIds: uuid("part3_service_ids").array().notNull().default([]),
  active: boolean("active").notNull().default(true),
  sort: integer("sort").notNull().default(0),
  ...stamps,
});

export const servicePrices = pgTable("service_prices", {
  id: id(),
  serviceId: uuid("service_id").notNull(),
  /** exactly one of artistId (price for one artist) or artistLevel (price for a level) */
  artistId: uuid("artist_id"),
  artistLevel: text("artist_level").$type<ArtistLevel>(),
  priceCents: integer("price_cents").notNull(),
  ...stamps,
});

export const clients = pgTable("clients", {
  id: id(),
  fullName: text("full_name").notNull(),
  phoneE164: text("phone_e164"),
  instagramHandle: text("instagram_handle"),
  whatsappBsuid: text("whatsapp_bsuid"),
  email: text("email"),
  notes: text("notes"),
  tags: text("tags").array().$type<string[]>().notNull().default([]),
  source: text("source"),
  stripeCustomerId: text("stripe_customer_id"),
  /** language for emails, quotes and links to this client: "es" or "en" */
  language: text("language").$type<"es" | "en">().notNull().default("es"),
  /** code in the "Pasar a WhatsApp" link; links the WhatsApp chat she opens to this client */
  handoffCode: text("handoff_code"),
  ...stamps,
});

export const packages = pgTable("packages", {
  id: id(),
  option: text("option").$type<Option>().notNull(),
  nameEs: text("name_es").notNull(),
  basePriceCents: integer("base_price_cents").notNull().default(0),
  currency: text("currency").notNull().default("MXN"),
  includesEs: text("includes_es"),
  nameEn: text("name_en"),
  includesEn: text("includes_en"),
  extraSocialPriceCents: integer("extra_social_price_cents").notNull().default(0),
  hairBridePriceCents: integer("hair_bride_price_cents").notNull().default(0),
  hairSocialPriceCents: integer("hair_social_price_cents").notNull().default(0),
  brideDurationMin: integer("bride_duration_min").notNull().default(120),
  socialDurationMin: integer("social_duration_min").notNull().default(45),
  hairDurationMin: integer("hair_duration_min").notNull().default(60),
  /** socials included in the package; artists without their own number use this */
  includedSocials: integer("included_socials").notNull().default(0),
  /** price in the studio / in another city; null = basePriceCents (0015) */
  studioPriceCents: integer("studio_price_cents"),
  travelPriceCents: integer("travel_price_cents"),
  /** socials the bridal hair package includes, and what it includes (shown under the hair line) */
  hairIncludedSocials: integer("hair_included_socials").notNull().default(0),
  hairIncludesEs: text("hair_includes_es"),
  hairIncludesEn: text("hair_includes_en"),
  active: boolean("active").notNull().default(true),
  ...stamps,
});

export const destinations = pgTable("destinations", {
  id: id(),
  name: text("name").notNull(),
  zone: text("zone"),
  requiresTravel: boolean("requires_travel").notNull().default(false),
  needsFlight: boolean("needs_flight").notNull().default(false),
  travelMin: integer("travel_min").notNull().default(0),
  /** the studio itself: studio prices, no socials included (0015_location_prices.sql) */
  atStudio: boolean("at_studio").notNull().default(false),
  airportTransferMin: integer("airport_transfer_min").notNull().default(0),
  active: boolean("active").notNull().default(true),
  sort: integer("sort").notNull().default(0),
  ...stamps,
});

export const seasons = pgTable("seasons", {
  id: id(),
  name: text("name").notNull(),
  ranges: jsonb("ranges").$type<{ start: string; end: string }[]>().notNull().default([]),
  priority: integer("priority").notNull().default(0),
  ...stamps,
});

export const travelRates = pgTable("travel_rates", {
  id: id(),
  destinationId: uuid("destination_id").notNull(),
  option: text("option").$type<Option>().notNull(),
  seasonId: uuid("season_id"),
  feeCents: integer("fee_cents").notNull(),
  ...stamps,
});

export const hotelRules = pgTable("hotel_rules", {
  id: id(),
  destinationId: uuid("destination_id").notNull(),
  nightBeforeIfReadyBefore: time("night_before_if_ready_before"),
  nightAfterMode: text("night_after_mode").$type<"never" | "always" | "if_ready_after">().notNull().default("never"),
  nightAfterIfReadyAfter: time("night_after_if_ready_after"),
  hotelCentsAnaPaula: integer("hotel_cents_ana_paula").notNull().default(0),
  hotelCentsTeam: integer("hotel_cents_team").notNull().default(0),
  ...stamps,
});

export const quoteExtras = pgTable("quote_extras", {
  id: id(),
  nameEs: text("name_es").notNull(),
  nameEn: text("name_en"),
  option: text("option").$type<Option | "any">().notNull().default("ana_paula"),
  appliesWhen: text("applies_when").$type<"always" | "requires_travel" | "needs_flight" | "has_hotel">().notNull().default("requires_travel"),
  pricing: text("pricing").$type<"fixed" | "per_night" | "per_social">().notNull().default("fixed"),
  amountCents: integer("amount_cents").notNull().default(0),
  optional: boolean("optional").notNull().default(false),
  active: boolean("active").notNull().default(true),
  sort: integer("sort").notNull().default(0),
  /** quote section: travel fees (travel expenses) or other extras */
  section: text("section").$type<"travel" | "extras">().notNull().default("travel"),
  ...stamps,
});

/** Bridal price per artist (0009_bridal_artists.sql). Null = the price of her tier's package. */
export const artistBridal = pgTable("artist_bridal", {
  id: id(),
  artistId: uuid("artist_id").notNull(),
  /** shown to brides on /novias */
  offered: boolean("offered").notNull().default(true),
  /** local price (outside the studio, no travel); studio and travel prices null = this (0015) */
  priceCents: integer("price_cents"),
  studioPriceCents: integer("studio_price_cents"),
  travelPriceCents: integer("travel_price_cents"),
  /** her price per social when she does additional socials at a wedding, before the wedding surcharge */
  socialPriceCents: integer("social_price_cents"),
  includedSocials: integer("included_socials"),
  /** what her bridal service includes (quote line description); null = the package text (0011) */
  includesEs: text("includes_es"),
  includesEn: text("includes_en"),
  ...stamps,
});

export type Stage =
  | "new_inquiry" | "quote_drafted" | "quote_sent" | "accepted" | "deposit_paid"
  | "balance_due" | "paid_in_full" | "wedding_done" | "lost" | "date_taken";

export const bridalInquiries = pgTable("bridal_inquiries", {
  id: id(),
  clientId: uuid("client_id").notNull(),
  weddingDate: date("wedding_date").notNull(),
  /** price tier of the assigned artist: ana_paula (level ana_paula) or team (anyone else, or not assigned yet) */
  option: text("option").$type<Option>().notNull(),
  /** the bride's artist: the one she chose or the one staff assigned */
  artistId: uuid("artist_id"),
  /** the artist she asked for on the form; null = "any artist of the team" */
  requestedArtistId: uuid("requested_artist_id"),
  destinationId: uuid("destination_id"),
  destinationOther: text("destination_other"),
  venue: text("venue"),
  readyByTime: time("ready_by_time"),
  extraSocials: integer("extra_socials").notNull().default(0),
  hairInterest: text("hair_interest").$type<"yes" | "unsure" | "no">().notNull().default("no"),
  /** guests who want hair besides the bride (0015) */
  hairSocials: integer("hair_socials").notNull().default(0),
  /** whose hair: bride and guests, only the bride, only the guests (0021) */
  hairFor: text("hair_for").$type<"both" | "bride" | "guests">().notNull().default("both"),
  travelNotes: text("travel_notes"),
  howFound: text("how_found"),
  answers: jsonb("answers").$type<Record<string, unknown>>().notNull().default({}),
  stage: text("stage").$type<Stage>().notNull().default("new_inquiry"),
  assignedTo: uuid("assigned_to"),
  nextAction: text("next_action"),
  nextActionAt: ts("next_action_at"),
  lostReason: text("lost_reason"),
  notes: text("notes"),
  sourceConversationId: uuid("source_conversation_id"),
  publicToken: text("public_token").notNull().default(sql`app.random_token()`),
  ...stamps,
});

/**
 * Artists for the additional socials (makeup) and hair on a bride, chosen by her on the form or by staff.
 * Hair: sort 0 is the bride's hairstylist, the others are additional hairstylists.
 */
export const bridalInquiryArtists = pgTable("bridal_inquiry_artists", {
  id: id(),
  inquiryId: uuid("inquiry_id").notNull(),
  artistId: uuid("artist_id").notNull(),
  role: text("role").$type<"makeup" | "hair">().notNull(),
  sort: integer("sort").notNull().default(0),
  /** socials this additional makeup artist does (0015); 0 for hair */
  socials: integer("socials").notNull().default(0),
  ...stamps,
});

export type QuoteStatus = "draft" | "sent" | "accepted" | "expired" | "superseded";

export const quotes = pgTable("quotes", {
  id: id(),
  inquiryId: uuid("inquiry_id").notNull(),
  version: integer("version").notNull(),
  status: text("status").$type<QuoteStatus>().notNull().default("draft"),
  validUntil: date("valid_until"),
  currency: text("currency").notNull().default("MXN"),
  subtotalCents: integer("subtotal_cents").notNull().default(0),
  totalCents: integer("total_cents").notNull().default(0),
  // notes and terms in Spanish and English, like the line texts (0022); the PDF and the bride's page pick one
  notesEs: text("notes_es"),
  termsEs: text("terms_es"),
  notesEn: text("notes_en"),
  termsEn: text("terms_en"),
  language: text("language").$type<"es" | "en">().notNull().default("es"),
  flags: jsonb("flags").$type<string[]>().notNull().default([]),
  aiCheck: jsonb("ai_check").$type<{ issues: { severity: string; message: string }[]; checkedAt: string } | null>(),
  publicToken: text("public_token").notNull().default(sql`app.random_token()`),
  createdBy: uuid("created_by"),
  sentAt: ts("sent_at"),
  acceptedAt: ts("accepted_at"),
  ...stamps,
});

/** travel_expense = an extra in the "Gastos de viaje" section (0010_quote_sections.sql) */
export type LineKind = "package" | "socials" | "hair" | "travel" | "hotel" | "travel_expense" | "extra" | "discount" | "other";

export const quoteLines = pgTable("quote_lines", {
  id: id(),
  quoteId: uuid("quote_id").notNull(),
  sort: integer("sort").notNull().default(0),
  kind: text("kind").$type<LineKind>().notNull(),
  labelEs: text("label_es").notNull(),
  qty: integer("qty").notNull().default(1),
  unitCents: integer("unit_cents").notNull().default(0),
  optional: boolean("optional").notNull().default(false),
  selected: boolean("selected").notNull().default(true),
  /** lighter text under the label, e.g. what the package includes (0011) */
  description: text("description"),
  /** the same texts in English; null = not written in English, the Spanish is shown (0022) */
  labelEn: text("label_en"),
  descriptionEn: text("description_en"),
  sourceRuleId: text("source_rule_id"),
  /** the artist who does this line: her commission is a percent of it (0015); null = no artist */
  artistId: uuid("artist_id"),
  ...stamps,
});

export const bridalBookings = pgTable("bridal_bookings", {
  id: id(),
  inquiryId: uuid("inquiry_id").notNull(),
  quoteId: uuid("quote_id").notNull(),
  clientId: uuid("client_id").notNull(),
  weddingDate: date("wedding_date").notNull(),
  option: text("option").$type<Option>().notNull(),
  status: text("status").$type<"confirmed" | "paid_in_full" | "completed" | "cancelled">().notNull().default("confirmed"),
  totalCents: integer("total_cents").notNull().default(0),
  currency: text("currency").notNull().default("MXN"),
  ...stamps,
});

export const bridalBookingArtists = pgTable("bridal_booking_artists", {
  id: id(),
  bridalBookingId: uuid("bridal_booking_id").notNull(),
  artistId: uuid("artist_id").notNull(),
  role: text("role").$type<"lead" | "makeup" | "hair">().notNull().default("makeup"),
  ...stamps,
});

export type AppointmentStatus = "held" | "confirmed" | "completed" | "no_show" | "cancelled";

export const appointments = pgTable("appointments", {
  id: id(),
  clientId: uuid("client_id"),
  artistId: uuid("artist_id").notNull(),
  serviceId: uuid("service_id"),
  startsAt: ts("starts_at").notNull(),
  endsAt: ts("ends_at").notNull(),
  blockedUntil: ts("blocked_until").notNull(),
  status: text("status").$type<AppointmentStatus>().notNull().default("confirmed"),
  holdExpiresAt: ts("hold_expires_at"),
  location: text("location").$type<"studio" | "on_site">().notNull().default("studio"),
  address: text("address"),
  priceCents: integer("price_cents"),
  currency: text("currency").notNull().default("MXN"),
  notes: text("notes"),
  source: text("source").notNull().default("staff"),
  bridalBookingId: uuid("bridal_booking_id"),
  /** same value on appointments booked online together (makeup + hair): one payment, one confirmation, one link (0024) */
  bookingGroupId: uuid("booking_group_id"),
  manageToken: text("manage_token").notNull().default(sql`app.random_token()`),
  cancelledReason: text("cancelled_reason"),
  reminderSentAt: ts("reminder_sent_at"),
  createdBy: uuid("created_by"),
  ...stamps,
});

/** Reschedule history (0014_appointment_changes.sql): one row per change of time or artist. Append-only. */
export const appointmentChanges = pgTable("appointment_changes", {
  id: id(),
  appointmentId: uuid("appointment_id").notNull(),
  changedBy: uuid("changed_by"),
  source: text("source").$type<"calendar" | "edit" | "client" | "reassign">().notNull(),
  oldStartsAt: ts("old_starts_at").notNull(),
  newStartsAt: ts("new_starts_at").notNull(),
  oldEndsAt: ts("old_ends_at").notNull(),
  newEndsAt: ts("new_ends_at").notNull(),
  oldArtistId: uuid("old_artist_id"),
  newArtistId: uuid("new_artist_id"),
  reason: text("reason"),
  ...stamps,
});

export type InstallmentStatus = "open" | "partially_paid" | "paid" | "overdue" | "void";

export const paymentInstallments = pgTable("payment_installments", {
  id: id(),
  ownerType: text("owner_type").$type<"bridal_booking" | "appointment" | "quote">().notNull(),
  ownerId: uuid("owner_id").notNull(),
  clientId: uuid("client_id"),
  kind: text("kind").$type<"deposit" | "balance" | "other">().notNull(),
  labelEs: text("label_es"),
  amountCents: integer("amount_cents").notNull(),
  currency: text("currency").notNull().default("MXN"),
  dueDate: date("due_date").notNull(),
  status: text("status").$type<InstallmentStatus>().notNull().default("open"),
  paidCents: integer("paid_cents").notNull().default(0),
  publicToken: text("public_token").notNull().default(sql`app.random_token()`),
  stripeCheckoutId: text("stripe_checkout_id"),
  stripePaymentIntentId: text("stripe_payment_intent_id"),
  remindersSent: jsonb("reminders_sent").$type<string[]>().notNull().default([]),
  ...stamps,
});

/** "terminal": card on the studio's own terminal; "card"/"spei" arrive through Stripe. */
export type PaymentMethod = "card" | "spei" | "cash" | "terminal" | "external_transfer" | "other";

export const payments = pgTable("payments", {
  id: id(),
  installmentId: uuid("installment_id"),
  clientId: uuid("client_id"),
  method: text("method").$type<PaymentMethod>().notNull(),
  amountCents: integer("amount_cents").notNull(),
  currency: text("currency").notNull().default("MXN"),
  receivedAt: ts("received_at").notNull().defaultNow(),
  stripeChargeId: text("stripe_charge_id"),
  stripePaymentIntentId: text("stripe_payment_intent_id"),
  receiptFile: text("receipt_file"),
  reference: text("reference"),
  notes: text("notes"),
  recordedBy: uuid("recorded_by"),
  ...stamps,
});

/** What a payment looked like before or after a correction (payment_changes.before / after). */
export type PaymentSnapshot = { amountCents: number; currency: string; method: PaymentMethod; receivedAt: string; reference: string | null; notes: string | null };

/** Corrections to payments recorded by hand (0019_payment_changes.sql): one row per edit or delete. Append-only. */
export const paymentChanges = pgTable("payment_changes", {
  id: id(),
  paymentId: uuid("payment_id").notNull(),
  installmentId: uuid("installment_id"),
  changedBy: uuid("changed_by"),
  action: text("action").$type<"edited" | "deleted">().notNull(),
  before: jsonb("before").$type<PaymentSnapshot>().notNull(),
  after: jsonb("after").$type<PaymentSnapshot | null>(),
  reason: text("reason"),
  ...stamps,
});

export const webhookEvents = pgTable("webhook_events", {
  id: id(),
  provider: text("provider").notNull(),
  eventId: text("event_id").notNull(),
  eventType: text("event_type"),
  processedAt: ts("processed_at"),
  error: text("error"),
  ...stamps,
});

export type ConversationStatus = "needs_reply" | "waiting_client" | "closed";

export const conversations = pgTable("conversations", {
  id: id(),
  clientId: uuid("client_id"),
  channel: text("channel").$type<"whatsapp" | "instagram">().notNull(),
  zernioConversationId: text("zernio_conversation_id"),
  zernioAccountId: text("zernio_account_id"),
  participantId: text("participant_id"),
  participantName: text("participant_name"),
  participantUsername: text("participant_username"),
  status: text("status").$type<ConversationStatus>().notNull().default("needs_reply"),
  assigneeId: uuid("assignee_id"),
  tags: text("tags").array().$type<string[]>().notNull().default([]),
  lastInboundAt: ts("last_inbound_at"),
  lastOutboundAt: ts("last_outbound_at"),
  lastMessagePreview: text("last_message_preview"),
  inquiryId: uuid("inquiry_id"),
  draftBody: text("draft_body"),
  draftGeneratedAt: ts("draft_generated_at"),
  triage: jsonb("triage").$type<Record<string, unknown> | null>(),
  ...stamps,
});

export const messages = pgTable("messages", {
  id: id(),
  conversationId: uuid("conversation_id").notNull(),
  direction: text("direction").$type<"in" | "out" | "note">().notNull(),
  body: text("body"),
  attachments: jsonb("attachments").$type<{ type: string; url?: string }[]>().notNull().default([]),
  sentVia: text("sent_via").$type<"api" | "app" | "external" | "staff_note" | null>(),
  zernioMessageId: text("zernio_message_id"),
  aiDraft: boolean("ai_draft").notNull().default(false),
  triage: jsonb("triage").$type<Record<string, unknown> | null>(),
  authorId: uuid("author_id"),
  ...stamps,
});

export const tasks = pgTable("tasks", {
  id: id(),
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  ownerType: text("owner_type"),
  ownerId: uuid("owner_id"),
  link: text("link"),
  dueAt: ts("due_at"),
  assigneeId: uuid("assignee_id"),
  doneAt: ts("done_at"),
  dedupeKey: text("dedupe_key"),
  ...stamps,
});

export const settings = pgTable("settings", {
  id: id(),
  key: text("key").notNull(),
  value: jsonb("value").$type<unknown>().notNull(),
  category: text("category").notNull().default("general"),
  ...stamps,
});

export const faqEntries = pgTable("faq_entries", {
  id: id(),
  questionEs: text("question_es").notNull(),
  answerEs: text("answer_es").notNull(),
  tags: text("tags").array().$type<string[]>().notNull().default([]),
  active: boolean("active").notNull().default(true),
  sort: integer("sort").notNull().default(0),
  ...stamps,
});

export const messageTemplates = pgTable("message_templates", {
  id: id(),
  key: text("key").notNull(),
  channel: text("channel").$type<"email" | "whatsapp">().notNull().default("email"),
  name: text("name").notNull(),
  subjectEs: text("subject_es"),
  bodyEs: text("body_es").notNull(),
  subjectEn: text("subject_en"),
  bodyEn: text("body_en"),
  active: boolean("active").notNull().default(true),
  ...stamps,
});

export const quickReplies = pgTable("quick_replies", {
  id: id(),
  title: text("title").notNull(),
  bodyEs: text("body_es").notNull(),
  tags: text("tags").array().$type<string[]>().notNull().default([]),
  sort: integer("sort").notNull().default(0),
  ...stamps,
});

/** A client notice sent (or waiting to be sent) by WhatsApp/Instagram instead of email. */
export const chatNotices = pgTable("chat_notices", {
  id: id(),
  clientId: uuid("client_id").notNull(),
  conversationId: uuid("conversation_id"),
  channel: text("channel").$type<"whatsapp" | "instagram" | null>(),
  templateKey: text("template_key").notNull(),
  body: text("body").notNull(),
  status: text("status").$type<"pending" | "sent" | "dismissed">().notNull().default("pending"),
  sentVia: text("sent_via").$type<"api" | "phone" | null>(),
  error: text("error"),
  sentAt: ts("sent_at"),
  sentBy: uuid("sent_by"),
  ...stamps,
});

export const emailLog = pgTable("email_log", {
  id: id(),
  toEmail: text("to_email").notNull(),
  subject: text("subject").notNull(),
  templateKey: text("template_key"),
  status: text("status").notNull().default("queued"),
  providerId: text("provider_id"),
  error: text("error"),
  bodyText: text("body_text"),
  ...stamps,
});

export const auditLog = pgTable("audit_log", {
  id: id(),
  staffUserId: uuid("staff_user_id"),
  action: text("action").notNull(),
  entity: text("entity").notNull(),
  entityId: text("entity_id"),
  before: jsonb("before"),
  after: jsonb("after"),
  ...stamps,
});

/** Commission per artist (0007_artist_payouts.sql). Owner only. */
export const artistCommissions = pgTable("artist_commissions", {
  artistId: uuid("artist_id").primaryKey(),
  /** commission on the price of her appointments and of her lines on wedding quotes, in basis points (4000 = 40%) */
  percentBp: integer("percent_bp").notNull().default(0),
  /** no longer used (0015): a wedding pays the percent of her quote lines; kept for old rows */
  weddingFeeCents: integer("wedding_fee_cents").notNull().default(0),
  currency: text("currency").notNull().default("MXN"),
  ...stamps,
});

/** A week (Monday, studio time) paid to an artist, with the amounts as they were when paid. Owner only. */
export const artistPayouts = pgTable("artist_payouts", {
  id: id(),
  artistId: uuid("artist_id").notNull(),
  weekStart: date("week_start").notNull(),
  appointments: integer("appointments").notNull().default(0),
  weddings: integer("weddings").notNull().default(0),
  salesCents: integer("sales_cents").notNull().default(0),
  amountCents: integer("amount_cents").notNull(),
  currency: text("currency").notNull().default("MXN"),
  percentBp: integer("percent_bp").notNull().default(0),
  weddingFeeCents: integer("wedding_fee_cents").notNull().default(0),
  paidAt: ts("paid_at").notNull().defaultNow(),
  paidBy: uuid("paid_by"),
  note: text("note"),
  ...stamps,
});

/** Accepted assistant proposals (0017_assistant_proposals.sql): one row per proposal so it is applied once. */
export const assistantProposals = pgTable("assistant_proposals", {
  id: uuid("id").primaryKey(),
  staffUserId: uuid("staff_user_id").notNull(),
  action: text("action").notNull(),
  ...stamps,
});
