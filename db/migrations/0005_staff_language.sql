-- Each staff member chooses the language of the staff app (Spanish or English).
alter table staff_users add column if not exists language text not null default 'es';
alter table staff_users drop constraint if exists staff_users_language_check;
alter table staff_users add constraint staff_users_language_check check (language in ('es', 'en'));

-- Only owners may update staff_users (RLS), so changing one's own language goes through this
-- function: it touches only the caller's row and only the language column.
create or replace function app.set_staff_language(lang text) returns void
language sql security definer set search_path = public as $$
  update staff_users set language = lang where id = app.staff_id() and active and lang in ('es', 'en')
$$;
grant execute on function app.set_staff_language(text) to app_staff;
