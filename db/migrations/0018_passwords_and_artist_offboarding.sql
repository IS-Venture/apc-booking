-- Optional password login for staff (next to the email link), password reset by email, rate
-- limiting of sign-in attempts, and moving a leaving artist's appointments to another artist.

-- Password hashes live in their own table so they never travel with staff_users rows (Settings
-- lists those). RLS is on with no policy: only the service connection (login code) reads them.
create table if not exists staff_passwords (
  staff_user_id uuid primary key references staff_users(id) on delete cascade,
  password_hash text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table staff_passwords enable row level security;

-- Bumped when the password changes or the user is switched off: older session cookies stop working.
alter table staff_users add column if not exists session_version integer not null default 0;

-- The same single-use tokens serve the sign-in link and the password reset link.
alter table auth_tokens add column if not exists purpose text not null default 'login';
alter table auth_tokens drop constraint if exists auth_tokens_purpose_check;
alter table auth_tokens add constraint auth_tokens_purpose_check check (purpose in ('login', 'password_reset'));

-- Sign-in attempts, for rate limiting. key is a sha256 of the email or IP address (no personal data
-- in clear). Rows older than a day are deleted as new ones arrive. Service connection only.
create table if not exists auth_attempts (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('password', 'link', 'reset')),
  key text not null,
  ok boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists auth_attempts_key on auth_attempts (key, created_at desc);
alter table auth_attempts enable row level security;

-- Reschedule history: 'reassign' = moved to another artist from the artist's settings page
-- (when she leaves the studio).
alter table appointment_changes drop constraint if exists appointment_changes_source_check;
alter table appointment_changes add constraint appointment_changes_source_check
  check (source in ('calendar', 'edit', 'client', 'reassign'));

insert into message_templates (key, channel, name, subject_es, body_es, subject_en, body_en)
values ('password_reset', 'email', 'Restablecer contraseña (staff)', 'Restablece tu contraseña de {{studio}}',
  E'Hola {{name}},\n\nPara elegir una contraseña nueva abre este enlace (vence en 20 minutos):\n{{url}}\n\nSi no lo pediste, ignora este correo: tu contraseña no cambia.',
  'Reset your {{studio}} password',
  E'Hi {{name}},\n\nTo choose a new password, open this link (it expires in 20 minutes):\n{{url}}\n\nIf you did not ask for this, ignore this email: your password stays the same.')
on conflict (key) do nothing;

update message_templates
set subject_en = 'Your link to sign in to {{studio}}',
    body_en = E'Hi {{name}},\n\nSign in with this link (it expires in 20 minutes):\n{{url}}\n\nIf you did not ask for it, ignore this email.'
where key = 'login_link' and body_en is null;
