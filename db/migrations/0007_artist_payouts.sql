-- Artist commissions and weekly payouts. Owner only: no other role can read or change them.
--
-- artist_commissions: what each artist earns.
--   percent_bp        commission on the price of her appointments, in basis points (4000 = 40%)
--   wedding_fee_cents fixed amount per wedding she works (wedding appointments carry no price)
-- artist_payouts: one row per artist and week (Monday, studio time) once it has been paid.
--   The amounts are a snapshot taken when it was marked paid, so a later change of rate or of an
--   appointment does not rewrite what was paid; the payouts page flags the difference instead.

create table if not exists artist_commissions (
  artist_id uuid primary key references artists(id) on delete cascade,
  percent_bp integer not null default 0 check (percent_bp between 0 and 10000),
  wedding_fee_cents integer not null default 0 check (wedding_fee_cents >= 0),
  currency text not null default 'MXN',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists artist_payouts (
  id uuid primary key default gen_random_uuid(),
  artist_id uuid not null references artists(id),
  week_start date not null check (extract(isodow from week_start) = 1),
  appointments integer not null default 0,
  weddings integer not null default 0,
  sales_cents integer not null default 0,
  amount_cents integer not null check (amount_cents >= 0),
  currency text not null default 'MXN',
  percent_bp integer not null default 0,
  wedding_fee_cents integer not null default 0,
  paid_at timestamptz not null default now(),
  paid_by uuid references staff_users(id),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (artist_id, week_start)
);
create index if not exists artist_payouts_week on artist_payouts (week_start);

drop trigger if exists artist_commissions_touch on artist_commissions;
create trigger artist_commissions_touch before update on artist_commissions for each row execute function app.touch_updated_at();
drop trigger if exists artist_payouts_touch on artist_payouts;
create trigger artist_payouts_touch before update on artist_payouts for each row execute function app.touch_updated_at();

select app.define_policies('artist_commissions', $p$app.has_role('owner')$p$, $p$app.has_role('owner')$p$);
select app.define_policies('artist_payouts', $p$app.has_role('owner')$p$, $p$app.has_role('owner')$p$);
