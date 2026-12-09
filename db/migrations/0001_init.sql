-- APC Studio Platform: initial schema.
-- Conventions: uuid ids, timestamptz in UTC, money as integer cents + currency.

create extension if not exists btree_gist;
create schema if not exists app;

-- 64 hex chars from two v4 uuids (~244 random bits); avoids depending on pgcrypto
create or replace function app.random_token() returns text
language sql volatile as $$
  select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
$$;

create or replace function app.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- ───────────── Team and catalog ─────────────

create table artists (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  level text not null default 'team' check (level in ('ana_paula', 'senior', 'team')),
  skills text[] not null default '{makeup}',
  color text not null default '#b08968',
  email text,
  phone_e164 text,
  active boolean not null default true,
  sort int not null default 0,
  ical_token text not null unique default app.random_token(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table staff_users (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  name text not null,
  role text not null check (role in ('owner', 'admin', 'quoter', 'artist')),
  artist_id uuid references artists(id) on delete set null,
  active boolean not null default true,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index staff_users_email_key on staff_users (lower(email));

create table auth_tokens (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table working_hours (
  id uuid primary key default gen_random_uuid(),
  artist_id uuid not null references artists(id) on delete cascade,
  weekday int not null check (weekday between 0 and 6), -- 0 = Sunday
  start_time time not null,
  end_time time not null check (end_time > start_time),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on working_hours (artist_id, weekday);

create table time_off (
  id uuid primary key default gen_random_uuid(),
  artist_id uuid not null references artists(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  kind text not null default 'time_off' check (kind in ('time_off', 'training', 'travel', 'block')),
  reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on time_off (artist_id, starts_at);

create table services (
  id uuid primary key default gen_random_uuid(),
  name_es text not null,
  description_es text,
  category text not null check (category in ('social', 'hair', 'brows', 'bridal', 'other')),
  skill_required text not null default 'makeup' check (skill_required in ('makeup', 'hair', 'brows')),
  duration_min int not null check (duration_min > 0),
  buffer_min int not null default 0 check (buffer_min >= 0),
  price_cents int not null default 0 check (price_cents >= 0),
  currency text not null default 'MXN',
  deposit_type text not null default 'none' check (deposit_type in ('none', 'fixed', 'percent')),
  deposit_value int not null default 0 check (deposit_value >= 0),
  bookable_online boolean not null default false,
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table service_prices (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references services(id) on delete cascade,
  artist_level text not null check (artist_level in ('ana_paula', 'senior', 'team')),
  price_cents int not null check (price_cents >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (service_id, artist_level)
);

-- ───────────── Clients and calendar ─────────────

create table clients (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  phone_e164 text unique,
  instagram_handle text unique,
  whatsapp_bsuid text unique,
  email text,
  notes text,
  tags text[] not null default '{}',
  source text,
  stripe_customer_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index clients_name_idx on clients (lower(full_name));

-- bridal tables are referenced by appointments, so create them first
create table packages (
  id uuid primary key default gen_random_uuid(),
  option text not null unique check (option in ('ana_paula', 'team')),
  name_es text not null,
  base_price_cents int not null default 0,
  currency text not null default 'MXN',
  includes_es text,
  extra_social_price_cents int not null default 0,
  hair_bride_price_cents int not null default 0,
  hair_social_price_cents int not null default 0,
  bride_duration_min int not null default 120,
  social_duration_min int not null default 45,
  hair_duration_min int not null default 60,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table destinations (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  zone text,
  requires_travel boolean not null default false,
  needs_flight boolean not null default false,
  travel_min int not null default 0,          -- one-way travel time from the studio
  airport_transfer_min int not null default 0,
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table seasons (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  -- recurring yearly ranges: [{"start":"12-01","end":"01-15"}]
  ranges jsonb not null default '[]',
  priority int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table travel_rates (
  id uuid primary key default gen_random_uuid(),
  destination_id uuid not null references destinations(id) on delete cascade,
  option text not null check (option in ('ana_paula', 'team')),
  season_id uuid references seasons(id) on delete cascade, -- null = any season
  fee_cents int not null check (fee_cents >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique nulls not distinct (destination_id, option, season_id)
);

create table hotel_rules (
  id uuid primary key default gen_random_uuid(),
  destination_id uuid not null unique references destinations(id) on delete cascade,
  night_before_if_ready_before time,           -- null = never a night before
  night_after_mode text not null default 'never' check (night_after_mode in ('never', 'always', 'if_ready_after')),
  night_after_if_ready_after time,
  hotel_cents_ana_paula int not null default 0, -- per night
  hotel_cents_team int not null default 0,      -- per night
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table quote_extras (
  id uuid primary key default gen_random_uuid(),
  name_es text not null,
  option text not null default 'ana_paula' check (option in ('ana_paula', 'team', 'any')),
  applies_when text not null default 'requires_travel' check (applies_when in ('always', 'requires_travel', 'needs_flight', 'has_hotel')),
  pricing text not null default 'fixed' check (pricing in ('fixed', 'per_night', 'per_social')),
  amount_cents int not null default 0,
  optional boolean not null default false,
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table staffing_rules (
  id uuid primary key default gen_random_uuid(),
  socials_from int not null default 0,
  socials_to int,                               -- null = no upper bound
  makeup_artists_needed int not null default 1,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table bridal_inquiries (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id),
  wedding_date date not null,
  option text not null check (option in ('ana_paula', 'team')),
  destination_id uuid references destinations(id),
  destination_other text,
  venue text,
  ready_by_time time,
  extra_socials int not null default 0 check (extra_socials >= 0),
  hair_interest text not null default 'no' check (hair_interest in ('yes', 'unsure', 'no')),
  travel_notes text,
  how_found text,
  answers jsonb not null default '{}',
  stage text not null default 'new_inquiry' check (stage in (
    'new_inquiry', 'quote_drafted', 'quote_sent', 'accepted', 'deposit_paid',
    'balance_due', 'paid_in_full', 'wedding_done', 'lost', 'date_taken')),
  assigned_to uuid references staff_users(id) on delete set null,
  next_action text,
  next_action_at timestamptz,
  lost_reason text,
  notes text,
  source_conversation_id uuid,
  public_token text not null unique default app.random_token(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on bridal_inquiries (wedding_date, option);
create index on bridal_inquiries (stage);

create table quotes (
  id uuid primary key default gen_random_uuid(),
  inquiry_id uuid not null references bridal_inquiries(id) on delete cascade,
  version int not null,
  status text not null default 'draft' check (status in ('draft', 'sent', 'accepted', 'expired', 'superseded')),
  valid_until date,
  currency text not null default 'MXN',
  subtotal_cents int not null default 0,
  total_cents int not null default 0,
  notes_es text,
  terms_es text,
  flags jsonb not null default '[]',
  ai_check jsonb,
  public_token text not null unique default app.random_token(),
  created_by uuid references staff_users(id) on delete set null,
  sent_at timestamptz,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (inquiry_id, version)
);

create table quote_lines (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null references quotes(id) on delete cascade,
  sort int not null default 0,
  kind text not null check (kind in ('package', 'socials', 'hair', 'travel', 'hotel', 'extra', 'discount', 'other')),
  label_es text not null,
  qty int not null default 1,
  unit_cents int not null default 0,
  optional boolean not null default false,
  selected boolean not null default true,
  source_rule_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table bridal_bookings (
  id uuid primary key default gen_random_uuid(),
  inquiry_id uuid not null unique references bridal_inquiries(id),
  quote_id uuid not null references quotes(id),
  client_id uuid not null references clients(id),
  wedding_date date not null,
  option text not null check (option in ('ana_paula', 'team')),
  status text not null default 'confirmed' check (status in ('confirmed', 'paid_in_full', 'completed', 'cancelled')),
  total_cents int not null default 0,
  currency text not null default 'MXN',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on bridal_bookings (wedding_date);

create table bridal_booking_artists (
  id uuid primary key default gen_random_uuid(),
  bridal_booking_id uuid not null references bridal_bookings(id) on delete cascade,
  artist_id uuid not null references artists(id),
  role text not null default 'makeup' check (role in ('lead', 'makeup', 'hair')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bridal_booking_id, artist_id)
);

create table appointments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references clients(id),
  artist_id uuid not null references artists(id),
  service_id uuid references services(id),
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  -- ends_at + service buffer; the overlap constraint uses this so buffers are respected
  blocked_until timestamptz not null,
  status text not null default 'confirmed' check (status in ('held', 'confirmed', 'completed', 'no_show', 'cancelled')),
  hold_expires_at timestamptz,
  location text not null default 'studio' check (location in ('studio', 'on_site')),
  address text,
  price_cents int,
  currency text not null default 'MXN',
  notes text,
  source text not null default 'staff' check (source in ('staff', 'online', 'bulk', 'bridal', 'phone', 'walk_in')),
  bridal_booking_id uuid references bridal_bookings(id) on delete cascade,
  manage_token text not null unique default app.random_token(),
  cancelled_reason text,
  created_by uuid references staff_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (blocked_until >= ends_at),
  constraint appointments_no_overlap exclude using gist (
    artist_id with =,
    tstzrange(starts_at, blocked_until, '[)') with &&
  ) where (status in ('held', 'confirmed'))
);
create index on appointments (starts_at);
create index on appointments (client_id);

-- ───────────── Payments and messaging ─────────────

create table payment_installments (
  id uuid primary key default gen_random_uuid(),
  owner_type text not null check (owner_type in ('bridal_booking', 'appointment', 'quote')),
  owner_id uuid not null,
  client_id uuid references clients(id),
  kind text not null check (kind in ('deposit', 'balance', 'other')),
  label_es text,
  amount_cents int not null check (amount_cents > 0),
  currency text not null default 'MXN',
  due_date date not null,
  status text not null default 'open' check (status in ('open', 'partially_paid', 'paid', 'overdue', 'void')),
  paid_cents int not null default 0,
  public_token text not null unique default app.random_token(),
  stripe_checkout_id text,
  stripe_payment_intent_id text,
  reminders_sent jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on payment_installments (owner_type, owner_id);
create index on payment_installments (status, due_date);

create table payments (
  id uuid primary key default gen_random_uuid(),
  installment_id uuid references payment_installments(id) on delete set null,
  client_id uuid references clients(id),
  method text not null check (method in ('card', 'spei', 'cash', 'external_transfer', 'other')),
  amount_cents int not null check (amount_cents >= 0),
  currency text not null default 'MXN',
  received_at timestamptz not null default now(),
  stripe_charge_id text,
  stripe_payment_intent_id text unique,
  receipt_file text,
  reference text,
  notes text,
  recorded_by uuid references staff_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on payments (installment_id);

create table webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  event_id text not null,
  event_type text,
  processed_at timestamptz,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, event_id)
);

create table conversations (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references clients(id),
  channel text not null check (channel in ('whatsapp', 'instagram')),
  zernio_conversation_id text unique,
  zernio_account_id text,
  participant_id text,
  participant_name text,
  participant_username text,
  status text not null default 'needs_reply' check (status in ('needs_reply', 'waiting_client', 'closed')),
  assignee_id uuid references staff_users(id) on delete set null,
  tags text[] not null default '{}',
  last_inbound_at timestamptz,
  last_outbound_at timestamptz,
  last_message_preview text,
  inquiry_id uuid references bridal_inquiries(id) on delete set null,
  draft_body text,
  draft_generated_at timestamptz,
  triage jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on conversations (status, last_inbound_at);

alter table bridal_inquiries
  add constraint bridal_inquiries_source_conversation_fk
  foreign key (source_conversation_id) references conversations(id) on delete set null;

create table messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversations(id) on delete cascade,
  direction text not null check (direction in ('in', 'out', 'note')),
  body text,
  attachments jsonb not null default '[]',
  sent_via text check (sent_via in ('api', 'app', 'external', 'staff_note')),
  zernio_message_id text unique,
  ai_draft boolean not null default false,
  triage jsonb,
  author_id uuid references staff_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on messages (conversation_id, created_at);

create table tasks (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  title text not null,
  owner_type text,
  owner_id uuid,
  link text,
  due_at timestamptz,
  assignee_id uuid references staff_users(id) on delete set null,
  done_at timestamptz,
  dedupe_key text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on tasks (done_at, due_at);

create table settings (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  value jsonb not null,
  category text not null default 'general',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table faq_entries (
  id uuid primary key default gen_random_uuid(),
  question_es text not null,
  answer_es text not null,
  tags text[] not null default '{}',
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table message_templates (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  channel text not null default 'email' check (channel in ('email', 'whatsapp')),
  name text not null,
  subject_es text,
  body_es text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table quick_replies (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body_es text not null,
  tags text[] not null default '{}',
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table email_log (
  id uuid primary key default gen_random_uuid(),
  to_email text not null,
  subject text not null,
  template_key text,
  status text not null default 'queued' check (status in ('queued', 'sent', 'logged', 'failed')),
  provider_id text,
  error text,
  body_text text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table audit_log (
  id uuid primary key default gen_random_uuid(),
  staff_user_id uuid references staff_users(id) on delete set null,
  action text not null,
  entity text not null,
  entity_id text,
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on audit_log (entity, created_at desc);

-- updated_at triggers on every table
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('create trigger %I before update on %I for each row execute function app.touch_updated_at()',
                   t || '_touch', t);
  end loop;
end $$;
