-- Several services in one online booking (makeup + hair), and suggestions before it ends.
--
-- Each service stays its own appointment, on its own artist's calendar, with its own price, deposit
-- and commission. Appointments booked together share booking_group_id: the client pays their deposits
-- in one payment, gets one confirmation, and changes or cancels them from one link.

alter table appointments add column if not exists booking_group_id uuid;
create index if not exists appointments_booking_group on appointments (booking_group_id) where booking_group_id is not null;

-- one card payment can now cover the deposits of several appointments: one payments row per
-- installment, so a PaymentIntent is unique per installment instead of overall
alter table payments drop constraint if exists payments_stripe_payment_intent_id_key;
create unique index if not exists payments_intent_installment on payments
  (stripe_payment_intent_id, coalesce(installment_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- services offered before the end of an online booking of this one ("Sugerir también")
alter table services add column if not exists suggested_service_ids uuid[] not null default '{}';

-- joint services: the client picks one service of each part; part 3 is optional
create table if not exists service_combos (
  id uuid primary key default gen_random_uuid(),
  name_es text not null,
  name_en text,
  description_es text,
  description_en text,
  part1_service_ids uuid[] not null default '{}',
  part2_service_ids uuid[] not null default '{}',
  part3_service_ids uuid[] not null default '{}',
  active boolean not null default true,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists service_combos_touch on service_combos;
create trigger service_combos_touch before update on service_combos for each row execute function app.touch_updated_at();
-- like services: every staff member reads, "settings" writes
select app.define_policies('service_combos', 'app.is_staff()', $p$app.can('settings')$p$);

-- "Maquillaje y peinado" from the studio's own online catalogue, when it has both. Editable in Ajustes.
insert into service_combos (name_es, name_en, part1_service_ids, part2_service_ids)
select 'Maquillaje y peinado', 'Makeup and hair', m.ids, h.ids
from (select array_agg(id order by sort) ids from services where active and bookable_online and category = 'social') m,
     (select array_agg(id order by sort) ids from services where active and bookable_online and category = 'hair') h
where m.ids is not null and h.ids is not null and not exists (select 1 from service_combos);
