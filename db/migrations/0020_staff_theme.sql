-- Each staff member chooses the look of the staff app: 'system' follows the device setting,
-- 'light' and 'dark' fix it. Chosen in Mi cuenta → Apariencia. Client pages are not affected.
alter table staff_users add column if not exists theme text not null default 'system';
alter table staff_users drop constraint if exists staff_users_theme_check;
alter table staff_users add constraint staff_users_theme_check check (theme in ('system', 'light', 'dark'));

-- Only owners may update staff_users (RLS), so changing one's own theme goes through this
-- function: it touches only the caller's row and only the theme column.
create or replace function app.set_staff_theme(t text) returns void
language sql security definer set search_path = public as $$
  update staff_users set theme = t where id = app.staff_id() and active and t in ('system', 'light', 'dark')
$$;
grant execute on function app.set_staff_theme(text) to app_staff;
