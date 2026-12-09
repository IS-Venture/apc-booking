import { describe, expect, it } from "vitest";
import { lowestPrice, servicePrice } from "@/lib/pricing/service-price";

const svc = { id: "s1", priceCents: 180_000 };
const rows = [
  { serviceId: "s1", artistId: null, artistLevel: "senior" as const, priceCents: 220_000 },
  { serviceId: "s1", artistId: "carla", artistLevel: null, priceCents: 250_000 },
  { serviceId: "s2", artistId: "dani", artistLevel: null, priceCents: 999_000 }, // other service
];
const carla = { id: "carla", level: "senior" as const };
const dani = { id: "dani", level: "senior" as const };
const fer = { id: "fer", level: "team" as const };

describe("service price per artist", () => {
  it("uses the artist's own price first", () => {
    expect(servicePrice(svc, carla, rows)).toBe(250_000);
  });
  it("then her level's price", () => {
    expect(servicePrice(svc, dani, rows)).toBe(220_000);
  });
  it("then the service base price", () => {
    expect(servicePrice(svc, fer, rows)).toBe(180_000);
    expect(servicePrice(svc, null, rows)).toBe(180_000);
  });
  it("ignores prices of other services", () => {
    expect(servicePrice({ id: "s3", priceCents: 50_000 }, dani, rows)).toBe(50_000);
  });
  it("a price of 0 for an artist is a real price (free), not 'unset'", () => {
    expect(servicePrice(svc, fer, [{ serviceId: "s1", artistId: "fer", artistLevel: null, priceCents: 0 }])).toBe(0);
  });
  it("'from' price is the lowest among the artists who can do it", () => {
    expect(lowestPrice(svc, [carla, dani, fer], rows)).toBe(180_000);
    expect(lowestPrice(svc, [carla, dani], rows)).toBe(220_000);
    expect(lowestPrice(svc, [], rows)).toBe(180_000); // nobody yet: base price
  });
});
