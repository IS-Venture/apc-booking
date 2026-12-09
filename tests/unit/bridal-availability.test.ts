import { describe, it, expect } from "vitest";
import { artistsNeeded, bridalAvailability, bridalWindow, onSiteMinutes, pickBridalArtists, type BridalArtist, type BridalAvailabilityInput } from "@/lib/availability/bridal";
import { zonedDateTime } from "@/lib/time";

const TZ = "America/Mexico_City";
const date = "2027-05-15";
const rules = [
  { socialsFrom: 0, socialsTo: 3, makeupArtistsNeeded: 1 },
  { socialsFrom: 4, socialsTo: 8, makeupArtistsNeeded: 2 },
  { socialsFrom: 9, socialsTo: null, makeupArtistsNeeded: 3 },
];
const artists: BridalArtist[] = [
  { id: "ap", level: "ana_paula", skills: ["makeup"], active: true },
  { id: "t1", level: "senior", skills: ["makeup"], active: true },
  { id: "t2", level: "team", skills: ["makeup"], active: true },
  { id: "t3", level: "team", skills: ["makeup"], active: true },
  { id: "h1", level: "team", skills: ["hair"], active: true },
  { id: "h2", level: "team", skills: ["hair"], active: true },
];
const window = { start: zonedDateTime(date, "06:00", TZ), end: zonedDateTime(date, "14:00", TZ) };
const base: BridalAvailabilityInput = {
  window, artists, bookingsOnDate: [], busyByArtist: {}, anaPaulaDailyLimit: 1,
  oneWeddingPerArtistPerDay: true, staffingRules: rules, extraSocials: 0, fewSpotsThreshold: 1,
};

describe("staffing rule", () => {
  it("picks artists needed per number of socials", () => {
    expect(artistsNeeded(rules, 0)).toBe(1);
    expect(artistsNeeded(rules, 5)).toBe(2);
    expect(artistsNeeded(rules, 30)).toBe(3);
    expect(artistsNeeded([], 10)).toBe(1);
  });
});

describe("bridal window", () => {
  it("ready-by minus service and travel, plus travel back", () => {
    const w = bridalWindow({ weddingDate: date, readyBy: "13:00", serviceMin: 180, travelMin: 60, needsFlight: false, defaultWindow: { start: "06:00", end: "16:00" }, tz: TZ });
    expect(w.start.toISOString()).toBe(zonedDateTime(date, "09:00", TZ).toISOString());
    expect(w.end.toISOString()).toBe(zonedDateTime(date, "14:00", TZ).toISOString());
  });
  it("flights block the whole day, hotel nights extend it", () => {
    const w = bridalWindow({ weddingDate: date, readyBy: "13:00", serviceMin: 180, travelMin: 0, needsFlight: true, nightBefore: true, nightAfter: true, defaultWindow: { start: "06:00", end: "16:00" }, tz: TZ });
    expect(w.start.toISOString()).toBe(zonedDateTime("2027-05-14", "14:00", TZ).toISOString());
    expect(w.end.toISOString()).toBe(zonedDateTime("2027-05-16", "12:00", TZ).toISOString());
  });
  it("uses the default window when ready-by is unknown", () => {
    const w = bridalWindow({ weddingDate: date, readyBy: null, serviceMin: 0, travelMin: 0, needsFlight: false, defaultWindow: { start: "06:00", end: "16:00" }, tz: TZ });
    expect(w.start.toISOString()).toBe(zonedDateTime(date, "06:00", TZ).toISOString());
  });
  it("on-site minutes split socials across artists", () => {
    expect(onSiteMinutes({ brideMin: 120, socialMin: 45, extraSocials: 5, artists: 2 })).toBe(120 + 3 * 45);
  });
});

describe("bridal availability", () => {
  it("everything free on an empty day", () => {
    const a = bridalAvailability(base);
    expect(a.ana_paula.available).toBe(true);
    expect(a.team).toMatchObject({ available: true, needed: 1, freeArtistIds: ["t1", "t2", "t3"] });
    expect(a.hair.available).toBe(true);
  });

  it("Ana Paula unavailable once her daily limit of bookings is reached", () => {
    const a = bridalAvailability({ ...base, bookingsOnDate: [{ id: "b1", option: "ana_paula", artistIds: ["ap"] }] });
    expect(a.ana_paula).toMatchObject({ available: false, reason: "daily_limit" });
    expect(a.team.available).toBe(true);
  });

  it("Ana Paula with a limit of 2 is still available after one booking", () => {
    const a = bridalAvailability({ ...base, anaPaulaDailyLimit: 2, bookingsOnDate: [{ id: "b1", option: "ana_paula", artistIds: ["ap"] }] });
    expect(a.ana_paula.available).toBe(true);
    expect(a.ana_paula.fewSpots).toBe(true);
  });

  it("time off blocks Ana Paula", () => {
    const a = bridalAvailability({ ...base, busyByArtist: { ap: [{ start: zonedDateTime(date, "00:00", TZ), end: zonedDateTime("2027-05-16", "00:00", TZ) }] } });
    expect(a.ana_paula).toMatchObject({ available: false, reason: "busy" });
  });

  it("team needs enough free makeup artists for the socials", () => {
    const busy = { t1: [window], t2: [window] };
    expect(bridalAvailability({ ...base, busyByArtist: busy, extraSocials: 0 }).team.available).toBe(true);
    expect(bridalAvailability({ ...base, busyByArtist: busy, extraSocials: 5 }).team).toMatchObject({ available: false, needed: 2 });
  });

  it("artists already on another wedding that day are not free", () => {
    const a = bridalAvailability({ ...base, bookingsOnDate: [{ id: "b1", option: "team", artistIds: ["t1", "t2", "h1"] }] });
    expect(a.team.freeArtistIds).toEqual(["t3"]);
    expect(a.team.fewSpots).toBe(true);
    expect(a.hair.freeArtistIds).toEqual(["h2"]);
  });

  it("hair only offered when a hair artist is free", () => {
    const a = bridalAvailability({ ...base, busyByArtist: { h1: [window], h2: [window] } });
    expect(a.hair.available).toBe(false);
  });

  it("appointments outside the window do not block", () => {
    const evening = { start: zonedDateTime(date, "18:00", TZ), end: zonedDateTime(date, "19:00", TZ) };
    expect(bridalAvailability({ ...base, busyByArtist: { ap: [evening] } }).ana_paula.available).toBe(true);
  });

  it("picks concrete artists for a booking", () => {
    const a = bridalAvailability({ ...base, extraSocials: 5 });
    expect(pickBridalArtists(a, "team", true)).toEqual([
      { artistId: "t1", role: "lead" },
      { artistId: "t2", role: "makeup" },
      { artistId: "h1", role: "hair" },
    ]);
    expect(pickBridalArtists(a, "ana_paula", false)).toEqual([
      { artistId: "ap", role: "lead" },
      { artistId: "t1", role: "makeup" },
    ]);
  });
});
