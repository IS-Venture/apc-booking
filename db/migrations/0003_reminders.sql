-- Appointment reminders are sent once; the cron job stamps this column.
alter table appointments add column if not exists reminder_sent_at timestamptz;
create index if not exists appointments_reminder_idx on appointments (starts_at) where reminder_sent_at is null and status = 'confirmed';
