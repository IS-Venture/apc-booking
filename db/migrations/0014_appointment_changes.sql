-- Reschedule history: one row each time an appointment's time or artist changes, with who did it
-- and an optional reason. Written by the calendar (drag and drop, which asks to confirm), the
-- appointment's edit form, and the client's manage link (changed_by null, source 'client').
-- Append-only: no update or delete policy for staff.

create table if not exists appointment_changes (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references appointments(id) on delete cascade,
  changed_by uuid references staff_users(id) on delete set null,
  source text not null check (source in ('calendar', 'edit', 'client')),
  old_starts_at timestamptz not null,
  new_starts_at timestamptz not null,
  old_ends_at timestamptz not null,
  new_ends_at timestamptz not null,
  old_artist_id uuid references artists(id),
  new_artist_id uuid references artists(id),
  reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists appointment_changes_appt on appointment_changes (appointment_id, created_at desc);

-- read: whoever can see the appointment (the subquery runs under the appointments policy, so an
-- artist sees only the history of her own appointments). write: the roles that move appointments.
select app.define_policies('appointment_changes',
  $p$exists (select 1 from appointments a where a.id = appointment_id)$p$,
  $p$app.has_role('owner','admin')$p$);
drop policy if exists appointment_changes_update on appointment_changes;
drop policy if exists appointment_changes_delete on appointment_changes;

-- The notice staff can send when they move an appointment ("Avisar a la clienta" in the dialog).
-- Seeded here too so databases seeded before this change get it; editable in Ajustes like the others.
insert into message_templates (key, channel, name, subject_es, body_es, subject_en, body_en)
values ('appointment_rescheduled', 'email', 'Cita reprogramada', 'Cambiamos tu cita: {{date}} {{time}}', E'Hola {{name}},\n\nTu cita de {{service}} del {{old_date}} a las {{old_time}} cambió al {{date}} a las {{time}}, con {{artist}}.\n\nDirección: {{address}}\n\nSi este horario no te queda, puedes cambiarlo o cancelar aquí: {{manage_url}}\n\n{{studio}}', 'Your appointment has moved: {{date}} {{time}}', E'Hi {{name}},\n\nYour {{service}} appointment on {{old_date}} at {{old_time}} has moved to {{date}} at {{time}}, with {{artist}}.\n\nAddress: {{address}}\n\nIf this time does not work for you, you can change or cancel it here: {{manage_url}}\n\n{{studio}}')
on conflict (key) do nothing;
