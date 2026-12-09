/**
 * Price of a service (appointment) for one artist. Pure; tests in tests/unit/service-price.test.ts.
 * Order: the artist's own price (Ajustes → the artist → Precios), else her level's price,
 * else the service base price. All prices live in the database (services, service_prices).
 */
import type { ArtistLevel } from "@/db/schema";

export type PriceRow = { serviceId: string; artistId: string | null; artistLevel: ArtistLevel | null; priceCents: number };
export type PricedService = { id: string; priceCents: number };
export type PricedArtist = { id: string; level: ArtistLevel };

export function servicePrice(service: PricedService, artist: PricedArtist | null, rows: PriceRow[]): number {
  if (!artist) return service.priceCents;
  const own = rows.find((r) => r.serviceId === service.id && r.artistId === artist.id);
  if (own) return own.priceCents;
  const level = rows.find((r) => r.serviceId === service.id && !r.artistId && r.artistLevel === artist.level);
  return level ? level.priceCents : service.priceCents;
}

/** The "from" price on the booking page: the cheapest artist who can do the service. */
export function lowestPrice(service: PricedService, artists: PricedArtist[], rows: PriceRow[]): number {
  if (!artists.length) return service.priceCents;
  return Math.min(...artists.map((a) => servicePrice(service, a, rows)));
}
