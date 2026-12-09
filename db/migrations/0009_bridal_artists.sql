-- Brides book a specific artist (no more "APC team" package).
--
-- The bride chooses one artist on /novias (each with her own price), or "any artist of the team";
-- then staff pick the artist before the quote is made. Socials beyond what her package includes are
-- done by additional artists who only do socials: staff pick those people too. The calendar is
-- blocked for all of them when the deposit is paid (first deposit wins, as before); until then an
-- open quote only shows up as "quote pending" for that artist and date.
--
-- packages keeps two price tiers: 'ana_paula' (artists of level ana_paula) and 'team' (every other
-- artist, and the "any artist" choice). Travel rates, hotel nights, quote extras and the deposit
-- rule still follow the tier. bridal_inquiries.option is now the tier of the assigned artist.

-- Bridal price per artist. Empty (null) = the price of her tier's package.
create table if not exists artist_bridal (
  id uuid primary key default gen_random_uuid(),
  artist_id uuid not null unique references artists(id) on delete cascade,
  offered boolean not null default true,                         -- shown to brides on /novias
  price_cents integer check (price_cents is null or price_cents >= 0),
  social_price_cents integer check (social_price_cents is null or social_price_cents >= 0),
  included_socials integer check (included_socials is null or included_socials >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists artist_bridal_touch on artist_bridal;
create trigger artist_bridal_touch before update on artist_bridal for each row execute function app.touch_updated_at();
-- a pricing table: owner and quoter edit, all staff read (like packages)
select app.define_policies('artist_bridal', 'app.is_staff()', $p$app.has_role('owner','quoter')$p$);

-- socials included in the package of each tier (artists without their own number use this)
alter table packages add column if not exists included_socials integer not null default 0 check (included_socials >= 0);

-- the bride's artist (artist_id): the one she chose, or the one staff assigned when she chose "any artist".
-- requested_artist_id keeps who she asked for (null = any artist), so the quote check can flag a change.
alter table bridal_inquiries add column if not exists artist_id uuid references artists(id);
alter table bridal_inquiries add column if not exists requested_artist_id uuid references artists(id);
create index if not exists bridal_inquiries_artist_date on bridal_inquiries (artist_id, wedding_date);

-- the other people on the wedding, picked by staff: artists for the additional socials, and hair
create table if not exists bridal_inquiry_artists (
  id uuid primary key default gen_random_uuid(),
  inquiry_id uuid not null references bridal_inquiries(id) on delete cascade,
  artist_id uuid not null references artists(id),
  role text not null check (role in ('makeup', 'hair')),
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (inquiry_id, artist_id)
);
create index if not exists bridal_inquiry_artists_artist on bridal_inquiry_artists (artist_id);
drop trigger if exists bridal_inquiry_artists_touch on bridal_inquiry_artists;
create trigger bridal_inquiry_artists_touch before update on bridal_inquiry_artists for each row execute function app.touch_updated_at();
select app.define_policies('bridal_inquiry_artists', $p$app.has_role('owner','admin','quoter')$p$, $p$app.has_role('owner','admin','quoter')$p$);

-- ── existing data ──
-- every active makeup artist is offered to brides at her tier's price; the owner can turn any off
insert into artist_bridal (artist_id, offered)
select id, true from artists where active and 'makeup' = any(skills)
on conflict (artist_id) do nothing;

-- weddings already booked: the inquiry takes the artists of its booking
update bridal_inquiries i set artist_id = ba.artist_id, requested_artist_id = case when i.option = 'ana_paula' then ba.artist_id end
from bridal_bookings b join bridal_booking_artists ba on ba.bridal_booking_id = b.id and ba.role = 'lead'
where b.inquiry_id = i.id and b.status <> 'cancelled' and i.artist_id is null;
insert into bridal_inquiry_artists (inquiry_id, artist_id, role)
select b.inquiry_id, ba.artist_id, case when ba.role = 'hair' then 'hair' else 'makeup' end
from bridal_bookings b join bridal_booking_artists ba on ba.bridal_booking_id = b.id and ba.role <> 'lead'
where b.status <> 'cancelled'
on conflict (inquiry_id, artist_id) do nothing;
-- open inquiries for Ana Paula: she is the artist the bride asked for
update bridal_inquiries set artist_id = (select id from artists where level = 'ana_paula' and active order by sort limit 1)
where option = 'ana_paula' and artist_id is null;
update bridal_inquiries set requested_artist_id = artist_id where option = 'ana_paula' and requested_artist_id is null;

-- package names no longer say who does the makeup: the quote line adds the artist ("… con Carla")
update packages set name_es = 'Maquillaje de novia', name_en = 'Bridal makeup'
where name_es in ('Novia con Ana Paula', 'Novia con el equipo APC');

-- the staffing rule (artists per number of socials) is replaced by the settings
-- bridal.social_artist_min / bridal.social_artist_max (socials per additional artist)
drop table if exists staffing_rules;
