-- Prices per artist and artist photos for online booking.
--
-- service_prices now holds either a price for one artist (artist_id) or, as before, for a level
-- (artist_level). The price used for an appointment is: the artist's own price, else her
-- level's price, else the service base price (lib/pricing/service-price.ts).
-- Online booking has no "any artist" option any more: the client picks the artist, so she
-- sees the price she will pay and the deposit is worked out from it.

alter table service_prices add column if not exists artist_id uuid references artists(id) on delete cascade;
alter table service_prices alter column artist_level drop not null;
alter table service_prices drop constraint if exists service_prices_service_id_artist_level_key;
alter table service_prices drop constraint if exists service_prices_one_target;
alter table service_prices add constraint service_prices_one_target
  check ((artist_id is null) <> (artist_level is null));
create unique index if not exists service_prices_level_unique on service_prices (service_id, artist_level) where artist_id is null;
create unique index if not exists service_prices_artist_unique on service_prices (service_id, artist_id) where artist_id is not null;

-- Photo shown to clients when they choose an artist: a storage key (lib/storage), served by
-- /api/public/artist-photo/<artist id>. RLS for artists is unchanged (owner writes).
alter table artists add column if not exists photo_file text;
