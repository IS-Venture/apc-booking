-- Per-user access for office users (admin and quoter roles).
--
-- staff_users.permissions holds the user's own list of permissions; null means the
-- role's defaults. Owner and artist access is fixed by role. The lists match
-- lib/auth/permissions.ts (ROLE_DEFAULTS); tests/integration/staff-permissions.test.ts
-- checks that app.role_permissions() returns the same.
--
-- Row-level security now asks for a permission instead of a role, so access that is
-- switched on for a user also works in the database. Each check is written so that
-- the role defaults give exactly the access the roles had before:
--   owner only           -> the owner-only permission of that area (settings, users, payouts)
--   owner + quoter       -> pricing
--   owner + admin        -> app.office_writer(): calendar.edit, inbox.reply or payments.record
--   owner + admin + quoter -> app.is_office() (unchanged: any non-artist user)

alter table staff_users add column if not exists permissions text[];

create or replace function app.role_permissions(r text) returns text[]
language sql immutable as $$
  select case r
    when 'owner' then array['today','calendar.view','calendar.edit','clients','inbox','inbox.reply','brides','quotes',
                            'payments.view','payments.record','settings','pricing','reports','users','payouts']
    when 'admin' then array['today','calendar.view','calendar.edit','clients','inbox','inbox.reply','brides','quotes',
                            'payments.view','payments.record']
    when 'quoter' then array['today','calendar.view','clients','inbox','brides','quotes','payments.view','pricing']
    when 'artist' then array['calendar.own','timeoff.own']
    else array[]::text[]
  end
$$;

-- the signed-in user's permissions (owner and artist: fixed by role)
create or replace function app.staff_permissions() returns text[]
language sql stable security definer set search_path = public as $$
  select case when role in ('admin','quoter') and permissions is not null then permissions
              else app.role_permissions(role) end
  from staff_users where id = app.staff_id() and active
$$;

-- true when the user has at least one of the permissions
create or replace function app.can(variadic perms text[]) returns boolean
language sql stable as $$
  select coalesce(app.staff_permissions() && perms, false)
$$;

create or replace function app.is_office() returns boolean
language sql stable as $$
  select app.has_role('owner','admin','quoter')
$$;

-- writes that used to be owner + admin: appointments, payments and chats touch each other
-- (booking with a deposit, payment notices in the chat, merging clients)
create or replace function app.office_writer() returns boolean
language sql stable as $$
  select app.can('calendar.edit','inbox.reply','payments.record')
$$;

grant execute on all functions in schema app to app_staff;

-- ───────────── policies ─────────────

-- users: whoever has "users"; only an owner may touch an owner row or make someone owner
select app.define_policies('staff_users', 'app.is_staff()',
  $p$app.can('users') and (app.has_role('owner') or role <> 'owner')$p$);

select app.define_policies('artists', 'app.is_staff()', $p$app.can('settings')$p$);
select app.define_policies('working_hours', 'app.is_staff()', $p$app.can('settings')$p$);
select app.define_policies('time_off', 'app.is_staff()',
  $p$app.can('calendar.edit') or (app.has_role('artist') and artist_id = app.staff_artist_id())$p$);
select app.define_policies('services', 'app.is_staff()', $p$app.can('settings')$p$);
select app.define_policies('service_prices', 'app.is_staff()', $p$app.can('settings')$p$);
select app.define_policies('settings', 'app.is_staff()',
  $p$app.can('settings') or (app.can('pricing') and category in ('bridal','quotes'))$p$);

select app.define_policies('clients',
  $p$app.is_office() or (app.has_role('artist') and app.artist_sees_client(id))$p$,
  $p$app.is_office()$p$);
select app.define_policies('appointments',
  $p$app.is_office() or artist_id = app.staff_artist_id()$p$,
  $p$app.office_writer()$p$);

select app.define_policies(t, 'app.is_staff()', $p$app.can('pricing')$p$)
from unnest(array['packages','destinations','seasons','travel_rates','hotel_rules','quote_extras','artist_bridal']) t;

select app.define_policies('bridal_inquiries',
  $p$app.is_office() or (app.has_role('artist') and app.artist_on_inquiry(id))$p$,
  $p$app.is_office()$p$);
select app.define_policies('bridal_inquiry_artists', $p$app.is_office()$p$, $p$app.is_office()$p$);
select app.define_policies('quotes', $p$app.is_office()$p$, $p$app.is_office()$p$);
select app.define_policies('quote_lines', $p$app.is_office()$p$, $p$app.is_office()$p$);
select app.define_policies('bridal_bookings',
  $p$app.is_office() or (app.has_role('artist') and app.artist_on_booking(id))$p$,
  $p$app.is_office()$p$);
select app.define_policies('bridal_booking_artists',
  $p$app.is_office() or artist_id = app.staff_artist_id()$p$,
  $p$app.is_office()$p$);

select app.define_policies('payment_installments', $p$app.is_office()$p$, $p$app.is_office()$p$);
select app.define_policies('payments', $p$app.is_office()$p$, $p$app.office_writer()$p$);

select app.define_policies('conversations', $p$app.is_office()$p$, $p$app.office_writer()$p$);
select app.define_policies('messages', $p$app.is_office()$p$, $p$app.office_writer()$p$);
select app.define_policies('tasks',
  $p$app.is_office() or assignee_id = app.staff_id()$p$,
  $p$app.is_office()$p$);
select app.define_policies('chat_notices', $p$app.is_office()$p$, $p$app.is_office()$p$);

select app.define_policies('faq_entries', 'app.is_staff()', $p$app.can('settings')$p$);
select app.define_policies('message_templates', 'app.is_staff()', $p$app.can('settings')$p$);
select app.define_policies('quick_replies', 'app.is_staff()', $p$app.can('settings','inbox.reply')$p$);

select app.define_policies('artist_commissions', $p$app.can('payouts')$p$, $p$app.can('payouts')$p$);
select app.define_policies('artist_payouts', $p$app.can('payouts')$p$, $p$app.can('payouts')$p$);

-- logs: append-only for staff, as before
select app.define_policies('email_log', $p$app.can('settings') or app.office_writer()$p$, 'app.is_staff()');
select app.define_policies('audit_log', $p$app.can('settings')$p$, 'app.is_staff()');
drop policy if exists audit_log_update on audit_log;
drop policy if exists audit_log_delete on audit_log;
drop policy if exists email_log_update on email_log;
drop policy if exists email_log_delete on email_log;

-- appointment changes: append-only, written by whoever may change appointments
select app.define_policies('appointment_changes',
  $p$exists (select 1 from appointments a where a.id = appointment_id)$p$,
  $p$app.office_writer()$p$);
drop policy if exists appointment_changes_update on appointment_changes;
drop policy if exists appointment_changes_delete on appointment_changes;
