/**
 * Bridal-date availability: pure functions.
 * A date is never blocked by an inquiry or a quote, only by paid deposits
 * (confirmed bridal bookings), time off and existing appointments.
 */
import { overlaps, type Interval } from "./slots";
import { addDays, timeToMinutes, zonedDateTime, TZ } from "../time";
import type { ArtistLevel } from "@/db/schema";

export type StaffingRule = { socialsFrom: number; socialsTo: number | null; makeupArtistsNeeded: number };

export function artistsNeeded(rules: StaffingRule[], extraSocials: number): number {
  const sorted = [...rules].sort((a, b) => a.socialsFrom - b.socialsFrom);
  const match = sorted.find((r) => extraSocials >= r.socialsFrom && (r.socialsTo === null || extraSocials <= r.socialsTo));
  if (match) return Math.max(1, match.makeupArtistsNeeded);
  // beyond the last rule: use the highest one defined
  return Math.max(1, sorted.at(-1)?.makeupArtistsNeeded ?? 1);
}

export type BridalWindowInput = {
  weddingDate: string;
  readyBy: string | null;           // 'HH:MM' in the studio zone
  serviceMin: number;               // total time the team works on site
  travelMin: number;                // one-way
  needsFlight: boolean;
  nightBefore?: boolean;
  nightAfter?: boolean;
  defaultWindow: { start: string; end: string }; // used when ready-by is unknown
  tz?: string;
};

/**
 * Bridal window = ready-by − service − travel … ready-by + travel back.
 * Flights block the whole day; hotel nights extend into the previous/next day.
 */
export function bridalWindow(i: BridalWindowInput): Interval {
  const tz = i.tz ?? TZ;
  let start: Date;
  let end: Date;
  if (i.needsFlight) {
    start = zonedDateTime(i.weddingDate, "00:00", tz);
    end = zonedDateTime(addDays(i.weddingDate, 1), "00:00", tz);
  } else if (i.readyBy) {
    const ready = zonedDateTime(i.weddingDate, i.readyBy, tz);
    start = new Date(+ready - (i.serviceMin + i.travelMin) * 60_000);
    end = new Date(+ready + i.travelMin * 60_000);
  } else {
    start = zonedDateTime(i.weddingDate, i.defaultWindow.start, tz);
    end = zonedDateTime(i.weddingDate, i.defaultWindow.end, tz);
  }
  if (i.nightBefore) start = new Date(Math.min(+start, +zonedDateTime(addDays(i.weddingDate, -1), "14:00", tz)));
  if (i.nightAfter) end = new Date(Math.max(+end, +zonedDateTime(addDays(i.weddingDate, 1), "12:00", tz)));
  return { start, end };
}

/** Minutes the team spends on site: bride + socials split across the makeup artists (hair runs in parallel). */
export function onSiteMinutes(p: { brideMin: number; socialMin: number; extraSocials: number; artists: number }): number {
  const rounds = Math.ceil(p.extraSocials / Math.max(1, p.artists));
  return p.brideMin + rounds * p.socialMin;
}

export type BridalArtist = { id: string; level: ArtistLevel; skills: string[]; active: boolean };
export type BridalBookingOnDate = { id: string; option: "ana_paula" | "team"; artistIds: string[] };

export type BridalAvailabilityInput = {
  window: Interval;
  artists: BridalArtist[];
  bookingsOnDate: BridalBookingOnDate[];
  busyByArtist: Record<string, Interval[]>; // time off + held/confirmed appointments
  anaPaulaDailyLimit: number;
  oneWeddingPerArtistPerDay: boolean;
  staffingRules: StaffingRule[];
  extraSocials: number;
  fewSpotsThreshold: number; // show "few spots left" when spare team artists < this
};

export type OptionAvailability = { available: boolean; fewSpots: boolean; reason?: string };
export type BridalAvailability = {
  ana_paula: OptionAvailability & { artistId?: string };
  team: OptionAvailability & { freeArtistIds: string[]; needed: number };
  hair: { available: boolean; freeArtistIds: string[] };
};

function isFree(a: BridalArtist, i: BridalAvailabilityInput, allowBookedToday: boolean): boolean {
  if (!a.active) return false;
  if (!allowBookedToday && i.oneWeddingPerArtistPerDay && i.bookingsOnDate.some((b) => b.artistIds.includes(a.id))) return false;
  return !(i.busyByArtist[a.id] ?? []).some((b) => overlaps(b, i.window));
}

export function bridalAvailability(i: BridalAvailabilityInput): BridalAvailability {
  const ap = i.artists.find((a) => a.level === "ana_paula" && a.active);
  let anaPaula: BridalAvailability["ana_paula"];
  if (!ap) {
    anaPaula = { available: false, fewSpots: false, reason: "no_artist" };
  } else {
    const count = i.bookingsOnDate.filter((b) => b.option === "ana_paula" || b.artistIds.includes(ap.id)).length;
    if (count >= i.anaPaulaDailyLimit) anaPaula = { available: false, fewSpots: false, reason: "daily_limit", artistId: ap.id };
    else if (!isFree(ap, i, true)) anaPaula = { available: false, fewSpots: false, reason: "busy", artistId: ap.id };
    else anaPaula = { available: true, fewSpots: i.anaPaulaDailyLimit - count === 1 && i.anaPaulaDailyLimit > 1, artistId: ap.id };
  }

  const needed = artistsNeeded(i.staffingRules, i.extraSocials);
  const pool = i.artists.filter((a) => a.level !== "ana_paula" && a.skills.includes("makeup"));
  const freeTeam = pool.filter((a) => isFree(a, i, false)).map((a) => a.id);
  const teamOk = freeTeam.length >= needed;
  const team: BridalAvailability["team"] = {
    available: teamOk,
    fewSpots: teamOk && freeTeam.length - needed < i.fewSpotsThreshold,
    reason: teamOk ? undefined : "not_enough_artists",
    freeArtistIds: freeTeam,
    needed,
  };

  const hairFree = i.artists.filter((a) => a.skills.includes("hair") && isFree(a, i, false)).map((a) => a.id);
  return { ana_paula: anaPaula, team, hair: { available: hairFree.length > 0, freeArtistIds: hairFree } };
}

/** Pick concrete artists for a confirmed bridal booking. */
export function pickBridalArtists(
  avail: BridalAvailability,
  option: "ana_paula" | "team",
  wantsHair: boolean,
): { artistId: string; role: "lead" | "makeup" | "hair" }[] | null {
  const out: { artistId: string; role: "lead" | "makeup" | "hair" }[] = [];
  if (option === "ana_paula") {
    if (!avail.ana_paula.available || !avail.ana_paula.artistId) return null;
    out.push({ artistId: avail.ana_paula.artistId, role: "lead" });
    // extra socials with Ana Paula are covered by team artists beyond her
    const helpers = Math.max(0, avail.team.needed - 1);
    const pool = avail.team.freeArtistIds.slice(0, helpers);
    pool.forEach((id) => out.push({ artistId: id, role: "makeup" }));
  } else {
    if (!avail.team.available) return null;
    avail.team.freeArtistIds.slice(0, avail.team.needed).forEach((id, n) => out.push({ artistId: id, role: n === 0 ? "lead" : "makeup" }));
  }
  if (wantsHair) {
    const hair = avail.hair.freeArtistIds.find((id) => !out.some((o) => o.artistId === id));
    if (hair) out.push({ artistId: hair, role: "hair" });
  }
  return out;
}

export function readyTimeBefore(ready: string | null, threshold: string | null): boolean {
  if (!ready || !threshold) return false;
  return timeToMinutes(ready) < timeToMinutes(threshold);
}
