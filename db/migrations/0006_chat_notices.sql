-- Client notices sent by WhatsApp or Instagram instead of email (Ajustes → "Avisos por correo" off,
-- or a client without an email). A notice the API could not send (24-hour window closed, no chat yet)
-- waits here as "pending" until staff send it from the phone and mark it sent.
create table if not exists chat_notices (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id),
  conversation_id uuid references conversations(id),
  channel text check (channel in ('whatsapp', 'instagram')),
  template_key text not null,
  body text not null,
  status text not null default 'pending' check (status in ('pending', 'sent', 'dismissed')),
  sent_via text check (sent_via in ('api', 'phone')),
  error text,
  sent_at timestamptz,
  sent_by uuid references staff_users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists chat_notices_pending on chat_notices (created_at) where status = 'pending';
create index if not exists chat_notices_client on chat_notices (client_id);

drop trigger if exists chat_notices_touch on chat_notices;
create trigger chat_notices_touch before update on chat_notices for each row execute function app.touch_updated_at();

-- Owner, admin and quoter read and write (a quoter sending a quote creates its notice);
-- the app lets only owner and admin (inbox.reply) send or dismiss them.
select app.define_policies('chat_notices', $p$app.has_role('owner','admin','quoter')$p$, $p$app.has_role('owner','admin','quoter')$p$);

-- Short code that ties a client's Instagram chat to the WhatsApp chat she opens from the
-- "Pasar a WhatsApp" link (the code travels in the pre-filled WhatsApp text).
alter table clients add column if not exists handoff_code text unique;
