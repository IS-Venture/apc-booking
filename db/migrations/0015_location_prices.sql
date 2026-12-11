-- Bridal prices by where the bride gets ready, additional artists chosen with their own number of
-- socials, hair packages with included socials, and commission per quote line.
--
-- Where: a destination marked at_studio is the studio (no socials included, socials there are booked
-- separately as appointments); a destination that requires travel is "another city"; anything else
-- (Guadalajara) is local. Prices per place: the artist's own (artist_bridal), else her tier's package.
-- An empty studio or travel price means the same price as local (price_cents / base_price_cents).
--
-- Extra socials: each additional makeup artist does her own number of socials (min…max per artist,
-- settings bridal.social_artist_*), priced at her price per social (artist_bridal.social_price_cents,
-- else the package's) plus the wedding surcharge (setting bridal.extra_social_markup_pct).
--
-- Hair: the bride's hairstylist does the bride and the socials the package includes
-- (packages.hair_included_socials), and a few more up to setting bridal.hair_lead_max_socials; beyond
-- that, additional hairstylists take all the extra hair socials (min…max each).
--
-- Commission: each quote line can name the artist who does it (quote_lines.artist_id). A wedding pays
-- each artist her commission percent of her own lines on the accepted quote; travel, hotel and extras
-- carry no artist. artist_commissions.wedding_fee_cents is no longer used (kept for old payouts).

alter table destinations add column if not exists at_studio boolean not null default false;

alter table packages add column if not exists studio_price_cents integer check (studio_price_cents is null or studio_price_cents >= 0);
alter table packages add column if not exists travel_price_cents integer check (travel_price_cents is null or travel_price_cents >= 0);
alter table packages add column if not exists hair_included_socials integer not null default 0 check (hair_included_socials >= 0);
alter table packages add column if not exists hair_includes_es text;
alter table packages add column if not exists hair_includes_en text;

alter table artist_bridal add column if not exists studio_price_cents integer check (studio_price_cents is null or studio_price_cents >= 0);
alter table artist_bridal add column if not exists travel_price_cents integer check (travel_price_cents is null or travel_price_cents >= 0);

-- guests who want hair besides the bride
alter table bridal_inquiries add column if not exists hair_socials integer not null default 0 check (hair_socials >= 0);

-- socials each additional makeup artist does (role 'makeup'); 0 for hair rows
alter table bridal_inquiry_artists add column if not exists socials integer not null default 0 check (socials >= 0);

-- the artist who does the line (package, socials, hair); null = no commission (travel, extras, discounts)
alter table quote_lines add column if not exists artist_id uuid references artists(id) on delete set null;
create index if not exists quote_lines_artist on quote_lines (artist_id) where artist_id is not null;

-- ── existing data ──
-- additional makeup artists already picked: split the inquiry's socials evenly, first artists first
update bridal_inquiry_artists a set socials = s.n
from (
  select x.id, i.extra_socials / x.cnt + case when x.rn <= i.extra_socials % x.cnt then 1 else 0 end as n
  from (
    select id, inquiry_id,
      row_number() over (partition by inquiry_id order by sort, created_at) as rn,
      count(*) over (partition by inquiry_id) as cnt
    from bridal_inquiry_artists where role = 'makeup'
  ) x
  join bridal_inquiries i on i.id = x.inquiry_id
) s
where a.id = s.id and a.socials = 0;

-- quote lines already made: the package line is the bride's artist's
update quote_lines l set artist_id = i.artist_id
from quotes q join bridal_inquiries i on i.id = q.inquiry_id
where l.quote_id = q.id and l.kind = 'package' and l.artist_id is null and i.artist_id is not null;
