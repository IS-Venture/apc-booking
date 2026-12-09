-- Row-level security per staff role.
--
-- Staff requests run inside a transaction that does
--   set local role app_staff; select set_config('app.staff_id', '<uuid>', true);
-- (see lib/db.ts asStaff). Public pages, webhooks and cron jobs use the
-- service connection (table owner), which bypasses RLS and validates
-- signed tokens itself. Every table has RLS enabled, so any other role
-- (for example Supabase's anon/authenticated through the Data API) sees nothing.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_staff') then
    create role app_staff nologin;
  end if;
end $$;

do $$
begin
  execute format('grant app_staff to %I', current_user);
exception when others then
  raise notice 'could not grant app_staff to %: %', current_user, sqlerrm;
end $$;

grant usage on schema public, app to app_staff;
grant select, insert, update, delete on all tables in schema public to app_staff;
alter default privileges in schema public grant select, insert, update, delete on tables to app_staff;

-- ───────────── helpers ─────────────

create or replace function app.staff_id() returns uuid
language sql stable as $$
  select nullif(current_setting('app.staff_id', true), '')::uuid
$$;

create or replace function app.staff_role() returns text
language sql stable security definer set search_path = public as $$
  select role from staff_users where id = app.staff_id() and active
$$;

create or replace function app.staff_artist_id() returns uuid
language sql stable security definer set search_path = public as $$
  select artist_id from staff_users where id = app.staff_id() and active
$$;

create or replace function app.has_role(variadic roles text[]) returns boolean
language sql stable as $$
  select coalesce(app.staff_role() = any(roles), false)
$$;

create or replace function app.is_staff() returns boolean
language sql stable as $$
  select app.staff_role() is not null
$$;

-- artist can see a client when they have an appointment with them or are assigned to their wedding
create or replace function app.artist_sees_client(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from appointments a where a.client_id = cid and a.artist_id = app.staff_artist_id())
      or exists (select 1 from bridal_bookings b join bridal_booking_artists ba on ba.bridal_booking_id = b.id
                 where b.client_id = cid and ba.artist_id = app.staff_artist_id())
$$;

create or replace function app.artist_on_booking(bid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from bridal_booking_artists ba where ba.bridal_booking_id = bid and ba.artist_id = app.staff_artist_id())
$$;

create or replace function app.artist_on_inquiry(iid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from bridal_bookings b join bridal_booking_artists ba on ba.bridal_booking_id = b.id
                 where b.inquiry_id = iid and ba.artist_id = app.staff_artist_id())
$$;

grant execute on all functions in schema app to app_staff;

-- policy helper: one SELECT policy and one write policy (insert/update/delete)
create or replace function app.define_policies(tbl text, read_expr text, write_expr text) returns void
language plpgsql as $$
begin
  execute format('alter table %I enable row level security', tbl);
  execute format('drop policy if exists %I on %I', tbl || '_read', tbl);
  execute format('drop policy if exists %I on %I', tbl || '_insert', tbl);
  execute format('drop policy if exists %I on %I', tbl || '_update', tbl);
  execute format('drop policy if exists %I on %I', tbl || '_delete', tbl);
  execute format('create policy %I on %I for select to app_staff using (%s)', tbl || '_read', tbl, read_expr);
  execute format('create policy %I on %I for insert to app_staff with check (%s)', tbl || '_insert', tbl, write_expr);
  execute format('create policy %I on %I for update to app_staff using (%s) with check (%s)', tbl || '_update', tbl, write_expr, write_expr);
  execute format('create policy %I on %I for delete to app_staff using (%s)', tbl || '_delete', tbl, write_expr);
end $$;

-- Owner: everything. Admin: calendar, inbox, clients, brides, quotes, payments.
-- Quoter: brides, quotes, pricing tables; read-only calendar. Artist: own schedule.

select app.define_policies('staff_users', 'app.is_staff()', $p$app.has_role('owner')$p$);
select app.define_policies('artists', 'app.is_staff()', $p$app.has_role('owner')$p$);
select app.define_policies('working_hours', 'app.is_staff()', $p$app.has_role('owner')$p$);
select app.define_policies('time_off', 'app.is_staff()',
  $p$app.has_role('owner','admin') or (app.has_role('artist') and artist_id = app.staff_artist_id())$p$);
select app.define_policies('services', 'app.is_staff()', $p$app.has_role('owner')$p$);
select app.define_policies('service_prices', 'app.is_staff()', $p$app.has_role('owner')$p$);
select app.define_policies('settings', 'app.is_staff()',
  $p$app.has_role('owner') or (app.has_role('quoter') and category in ('bridal','quotes'))$p$);

select app.define_policies('clients',
  $p$app.has_role('owner','admin','quoter') or (app.has_role('artist') and app.artist_sees_client(id))$p$,
  $p$app.has_role('owner','admin','quoter')$p$);
select app.define_policies('appointments',
  $p$app.has_role('owner','admin','quoter') or artist_id = app.staff_artist_id()$p$,
  $p$app.has_role('owner','admin')$p$);

-- pricing rules: owner and quoter edit
select app.define_policies(t, 'app.is_staff()', $p$app.has_role('owner','quoter')$p$)
from unnest(array['packages','destinations','seasons','travel_rates','hotel_rules','quote_extras','staffing_rules']) t;

select app.define_policies('bridal_inquiries',
  $p$app.has_role('owner','admin','quoter') or (app.has_role('artist') and app.artist_on_inquiry(id))$p$,
  $p$app.has_role('owner','admin','quoter')$p$);
select app.define_policies('quotes', $p$app.has_role('owner','admin','quoter')$p$, $p$app.has_role('owner','admin','quoter')$p$);
select app.define_policies('quote_lines', $p$app.has_role('owner','admin','quoter')$p$, $p$app.has_role('owner','admin','quoter')$p$);
select app.define_policies('bridal_bookings',
  $p$app.has_role('owner','admin','quoter') or (app.has_role('artist') and app.artist_on_booking(id))$p$,
  $p$app.has_role('owner','admin','quoter')$p$);
select app.define_policies('bridal_booking_artists',
  $p$app.has_role('owner','admin','quoter') or artist_id = app.staff_artist_id()$p$,
  $p$app.has_role('owner','admin','quoter')$p$);

select app.define_policies('payment_installments', $p$app.has_role('owner','admin','quoter')$p$, $p$app.has_role('owner','admin','quoter')$p$);
select app.define_policies('payments', $p$app.has_role('owner','admin','quoter')$p$, $p$app.has_role('owner','admin')$p$);

select app.define_policies('conversations', $p$app.has_role('owner','admin','quoter')$p$, $p$app.has_role('owner','admin')$p$);
select app.define_policies('messages', $p$app.has_role('owner','admin','quoter')$p$, $p$app.has_role('owner','admin')$p$);
select app.define_policies('tasks',
  $p$app.has_role('owner','admin','quoter') or assignee_id = app.staff_id()$p$,
  $p$app.has_role('owner','admin','quoter')$p$);

select app.define_policies('faq_entries', 'app.is_staff()', $p$app.has_role('owner')$p$);
select app.define_policies('message_templates', 'app.is_staff()', $p$app.has_role('owner')$p$);
select app.define_policies('quick_replies', 'app.is_staff()', $p$app.has_role('owner','admin')$p$);
select app.define_policies('email_log', $p$app.has_role('owner','admin')$p$, 'app.is_staff()');
select app.define_policies('audit_log', $p$app.has_role('owner')$p$, 'app.is_staff()');

-- service-only tables: RLS on, no policies for app_staff
alter table auth_tokens enable row level security;
alter table webhook_events enable row level security;

-- audit and email logs are append-only for staff
drop policy if exists audit_log_update on audit_log;
drop policy if exists audit_log_delete on audit_log;
drop policy if exists email_log_update on email_log;
drop policy if exists email_log_delete on email_log;
