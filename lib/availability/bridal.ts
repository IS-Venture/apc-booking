/**
 * Bridal-date availability: pure functions.
 * Every wedding has a specific artist (the bride's artist) plus, when she wants more socials than her
 * package includes, additional artists who only do socials, and optionally a hair artist.
 * A date is never blocked by an inquiry or a quote, only by paid deposits (confirmed bridal bookings),
 * time off and existing appointments. Open quotes are reported per artist ("quote pending") so staff
 * can see a likely clash before it happens.
 */
import { overlaps, type Interval } from "./slots";
import { addDays, timeToMinutes, zonedDateTime, TZ } from "../time";
import type { ArtistLevel } from "@/db/schema";

// ── socials beyond the package: additional artists ──

/** Each additional artist does at least `min` and at most `max` socials (settings bridal.social_artist_*). */
export type SocialArtistRule = { min: number; max: number };

function normalRule(r: SocialArtistRule): SocialArtistRule {
  const min = Math.max(1, Math.floor(r.min) || 1);
  return { min, max: Math.max(min, Math.floor(r.max) || min) };
}

/** Additional artists needed for this many additional socials. */
export function socialArtistsNeeded(extraSocials: number, rule: SocialArtistRule): number {
  if (extraSocials <= 0) return 0;
  return Math.ceil(extraSocials / normalRule(rule).max);
}

/** True when the number of additional socials can be split into artists of min…max socials each. */
export function extraSocialsAllowed(extraSocials: number, rule: SocialArtistRule): boolean {
  if (extraSocials === 0) return true;
  if (extraSocials < 0 || !Number.isInteger(extraSocials)) return false;
  return socialArtistsNeeded(extraSocials, rule) * normalRule(rule).min <= extraSocials;
}

/** A number of socials one additional artist can take: none, or min…max. */
export function socialCountAllowed(n: number, rule: SocialArtistRule): boolean {
  const r = normalRule(rule);
  return n === 0 || (Number.isInteger(n) && n >= r.min && n <= r.max);
}

/** n split over k people as evenly as possible, the first ones taking one more: 11 over 2 → [6, 5]. */
export function splitEvenly(n: number, k: number): number[] {
  if (k <= 0) return [];
  return Array.from({ length: k }, (_, i) => Math.floor(n / k) + (i < n % k ? 1 : 0));
}

// ── hair ──

/**
 * Bridal hair: the bride's hairstylist does the bride and the socials the package includes, and more up
 * to `leadMax` socials in all. Beyond that, additional hairstylists take all the extra hair socials
 * (helper.min…helper.max each) while the bride's hairstylist does only the included ones.
 */
export type HairRule = {
  included: number; leadMax: number; helper: SocialArtistRule;
  /** guests only (no bride): the main hairstylist is one of the hairstylists sharing the guests */
  guestsOnly?: boolean;
};
export type HairPlan = { leadExtra: number; helpers: number[] };

/** Who does the hair of `hairSocials` guests (besides the bride): extra socials of the bride's hairstylist, and each additional one's. */
export function hairPlan(hairSocials: number, r: HairRule): HairPlan {
  if (r.guestsOnly) {
    const n = Math.max(0, Math.floor(hairSocials));
    if (n <= Math.max(0, r.leadMax)) return { leadExtra: n, helpers: [] };
    const [lead, ...helpers] = splitEvenly(n, Math.ceil(n / normalRule(r.helper).max));
    return { leadExtra: lead, helpers };
  }
  const included = Math.max(0, r.included);
  const extra = Math.max(0, Math.floor(hairSocials) - included);
  if (extra <= Math.max(0, r.leadMax - included)) return { leadExtra: extra, helpers: [] };
  return { leadExtra: 0, helpers: splitEvenly(extra, Math.ceil(extra / normalRule(r.helper).max)) };
}

/** Whose hair the studio does: the bride and her guests, only the bride, or only the guests. */
export type HairFor = "both" | "bride" | "guests";
export const HAIR_FOR: HairFor[] = ["both", "bride", "guests"];

/** Guests with hair for a choice: none when only the bride. */
export const hairGuests = (hairFor: HairFor, hairSocials: number) => (hairFor === "bride" ? 0 : Math.max(0, hairSocials));

/**
 * The hair rule for a choice. Guests only: there is no bridal hair package, so nothing is
 * included; the main hairstylist does up to her maximum of guests, and with more the guests are
 * shared evenly between her and as many more hairstylists as needed.
 */
export const hairRuleFor = (r: HairRule, hairFor: HairFor): HairRule => (hairFor === "guests" ? { ...r, included: 0, guestsOnly: true } : r);

/** True when every additional hairstylist would get at least her minimum. */
export function hairSocialsAllowed(hairSocials: number, r: HairRule): boolean {
  if (hairSocials < 0 || !Number.isInteger(hairSocials)) return false;
  return hairPlan(hairSocials, r).helpers.every((n) => n >= normalRule(r.helper).min);
}

/** The numbers of hair guests a bride can choose, with as many additional hairstylists as are free. */
export function hairSocialsOptions(r: HairRule, maxHelpers: number, maxSocials: number): { value: number; helpers: number }[] {
  const out: { value: number; helpers: number }[] = [];
  for (let n = 0; n <= maxSocials; n++) {
    const helpers = hairPlan(n, r).helpers.length;
    if (helpers <= maxHelpers && hairSocialsAllowed(n, r)) out.push({ value: n, helpers });
  }
  return out;
}

/** The numbers a bride can choose: 0, then min…max for one artist, 2·min…2·max for two… */
export function extraSocialsOptions(rule: SocialArtistRule, maxExtra: number, maxArtists = Infinity): { value: number; artists: number }[] {
  const out = [{ value: 0, artists: 0 }];
  for (let n = 1; n <= maxExtra; n++) {
    const artists = socialArtistsNeeded(n, rule);
    if (artists <= maxArtists && extraSocialsAllowed(n, rule)) out.push({ value: n, artists });
  }
  return out;
}

// ── time on site ──

export type BridalWindowInput = {
  weddingDate: string;
  readyBy: string | null;           // 'HH:MM' in the studio zone
  serviceMin: number;               // total time the artists work on site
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

/**
 * Minutes on site: the bride's artist does the bride and the socials her package includes; the
 * additional artists share the additional socials at the same time (hair runs in parallel).
 */
export function onSiteMinutes(p: { brideMin: number; socialMin: number; includedSocials: number; extraSocials: number; socialArtists: number }): number {
  const lead = p.brideMin + Math.max(0, p.includedSocials) * p.socialMin;
  const rounds = p.extraSocials > 0 ? Math.ceil(p.extraSocials / Math.max(1, p.socialArtists)) : 0;
  return Math.max(lead, rounds * p.socialMin);
}

// ── who is free ──

export type BridalArtist = {
  id: string; level: ArtistLevel; skills: string[]; active: boolean;
  /** offered to brides on /novias (artist_bridal.offered) */
  offered: boolean;
};
export type BridalBookingOnDate = { id: string; artistIds: string[] };
/** An open inquiry (quote not paid yet) on the same date and the artists assigned to it. */
export type PendingOnDate = { inquiryId: string; artistIds: string[] };

export type BridalDayInput = {
  window: Interval;
  artists: BridalArtist[];               // in display order
  bookingsOnDate: BridalBookingOnDate[];
  busyByArtist: Record<string, Interval[]>; // time off + held/confirmed appointments
  pending: PendingOnDate[];
  anaPaulaDailyLimit: number;
  /** Ana Paula reached her yearly limit (worked out by the caller) */
  anaPaulaYearFull?: boolean;
  oneWeddingPerArtistPerDay: boolean;
  fewSpotsThreshold: number; // "any artist" shows "few spots left" when fewer free artists than this
};

export type ArtistDayReason = "inactive" | "busy" | "booked" | "daily_limit" | "yearly_limit";
export type ArtistDayStatus = {
  free: boolean;
  reason?: ArtistDayReason;
  fewSpots: boolean;
  /** open inquiries that day with this artist assigned: free, but a quote is pending */
  pending: string[];
};

export type BridalDay = {
  status: Record<string, ArtistDayStatus>;
  /** artists a bride can choose on /novias and that are free */
  leads: string[];
  /** "any artist of the team": offered artists other than Ana Paula who do makeup and are free */
  any: { available: boolean; fewSpots: boolean; freeArtistIds: string[] };
  /** free makeup artists (not Ana Paula) who can do additional socials */
  social: { freeArtistIds: string[] };
  hair: { available: boolean; freeArtistIds: string[] };
};

export const isAnaPaula = (a: { level: ArtistLevel }) => a.level === "ana_paula";

function statusOf(a: BridalArtist, i: BridalDayInput): ArtistDayStatus {
  const pending = i.pending.filter((p) => p.artistIds.includes(a.id)).map((p) => p.inquiryId);
  const out = (reason?: ArtistDayReason, fewSpots = false): ArtistDayStatus => ({ free: !reason, reason, fewSpots, pending });
  if (!a.active) return out("inactive");
  const weddings = i.bookingsOnDate.filter((b) => b.artistIds.includes(a.id)).length;
  if (isAnaPaula(a)) {
    if (i.anaPaulaYearFull) return out("yearly_limit");
    if (weddings >= i.anaPaulaDailyLimit) return out("daily_limit");
  } else if (i.oneWeddingPerArtistPerDay && weddings > 0) return out("booked");
  if ((i.busyByArtist[a.id] ?? []).some((b) => overlaps(b, i.window))) return out("busy");
  return out(undefined, isAnaPaula(a) && i.anaPaulaDailyLimit > 1 && i.anaPaulaDailyLimit - weddings === 1);
}

export function bridalDay(i: BridalDayInput): BridalDay {
  const status = Object.fromEntries(i.artists.map((a) => [a.id, statusOf(a, i)]));
  const free = (a: BridalArtist) => status[a.id].free;
  const makeup = (a: BridalArtist) => a.skills.includes("makeup");
  const anyFree = i.artists.filter((a) => a.offered && makeup(a) && !isAnaPaula(a) && free(a)).map((a) => a.id);
  const hairFree = i.artists.filter((a) => a.skills.includes("hair") && free(a)).map((a) => a.id);
  return {
    status,
    leads: i.artists.filter((a) => a.offered && makeup(a) && free(a)).map((a) => a.id),
    any: { available: anyFree.length > 0, fewSpots: anyFree.length > 0 && anyFree.length < i.fewSpotsThreshold, freeArtistIds: anyFree },
    social: { freeArtistIds: i.artists.filter((a) => makeup(a) && !isAnaPaula(a) && free(a)).map((a) => a.id) },
    hair: { available: hairFree.length > 0, freeArtistIds: hairFree },
  };
}

// ── the artists on one wedding ──

/**
 * socialCounts (same order as socialIds): the socials each additional makeup artist does; without it the
 * check counts artists. hairId is the bride's hairstylist; hairHelperIds the additional hairstylists.
 */
export type BridalAssignment = { leadId: string | null; socialIds: string[]; socialCounts?: number[]; hairId: string | null; hairHelperIds?: string[] };
export type AssignmentIssue =
  | { code: "no_lead" }
  | { code: "socials_missing"; needed: number; have: number }
  | { code: "too_many_socials"; needed: number; have: number }
  | { code: "socials_unassigned"; needed: number; have: number }
  | { code: "socials_overassigned"; needed: number; have: number }
  | { code: "hair_missing" }
  | { code: "hair_helpers_missing"; needed: number; have: number }
  | { code: "duplicate"; artistId: string }
  | { code: "not_free"; artistId: string; role: "lead" | "makeup" | "hair" };

/**
 * What stops this team from being quoted or booked. A pending quote elsewhere is not an issue (only a warning).
 * One artist does one thing per wedding (bride, additional socials or hair). When the bride wants hair
 * (yes or not sure), the hair artist is picked before the quote so the quote can name her.
 */
export function assignmentIssues(
  a: BridalAssignment, day: BridalDay, socialArtists: number,
  opts: { hairWanted?: boolean; extraSocials?: number; hairHelpers?: number } = {},
): AssignmentIssue[] {
  const issues: AssignmentIssue[] = [];
  if (!a.leadId) issues.push({ code: "no_lead" });
  if (a.socialCounts && opts.extraSocials != null) {
    // each artist has her own number: what counts is that they add up to the socials asked for
    const have = a.socialCounts.reduce((x, y) => x + y, 0);
    if (have < opts.extraSocials) issues.push({ code: "socials_unassigned", needed: opts.extraSocials, have });
    if (have > opts.extraSocials || a.socialCounts.some((n) => n <= 0)) issues.push({ code: "socials_overassigned", needed: opts.extraSocials, have });
  } else {
    if (a.socialIds.length < socialArtists) issues.push({ code: "socials_missing", needed: socialArtists, have: a.socialIds.length });
    if (a.socialIds.length > socialArtists) issues.push({ code: "too_many_socials", needed: socialArtists, have: a.socialIds.length });
  }
  const helpers = a.hairHelperIds ?? [];
  if (opts.hairWanted && !a.hairId) issues.push({ code: "hair_missing" });
  if (opts.hairWanted && (opts.hairHelpers ?? 0) > helpers.length) issues.push({ code: "hair_helpers_missing", needed: opts.hairHelpers ?? 0, have: helpers.length });
  const all = [a.leadId, ...a.socialIds, a.hairId, ...helpers].filter((x): x is string => !!x);
  for (const id of new Set(all.filter((x, n) => all.indexOf(x) !== n))) issues.push({ code: "duplicate", artistId: id });
  const check = (id: string | null, role: "lead" | "makeup" | "hair") => {
    if (id && day.status[id] && !day.status[id].free) issues.push({ code: "not_free", artistId: id, role });
    if (id && !day.status[id]) issues.push({ code: "not_free", artistId: id, role });
  };
  check(a.leadId, "lead");
  a.socialIds.forEach((id) => check(id, "makeup"));
  check(a.hairId, "hair");
  helpers.forEach((id) => check(id, "hair"));
  return issues;
}

/** Free artists with no role on this wedding; those without another bride's pending quote that day first. */
function rankFree(day: BridalDay, ids: string[], taken: string[]): string[] {
  const open = ids.filter((id) => !taken.includes(id));
  const pending = (id: string) => (day.status[id]?.pending.length ?? 0) > 0;
  return [...open.filter((id) => !pending(id)), ...open.filter(pending)];
}

/** First free hair artist who has no other role on this wedding. */
export function pickHairArtist(day: BridalDay, taken: string[]): string | null {
  return rankFree(day, day.hair.freeArtistIds, taken)[0] ?? null;
}

/** Suggested free hairstylists for the additional hair socials. */
export function suggestHairHelpers(day: BridalDay, count: number, taken: string[]): string[] {
  return rankFree(day, day.hair.freeArtistIds, taken).slice(0, count);
}

/** Suggested free artists for the additional socials (staff confirm or change them). */
export function suggestSocialArtists(day: BridalDay, count: number, taken: string[]): string[] {
  return rankFree(day, day.social.freeArtistIds, taken).slice(0, count);
}

export function readyTimeBefore(ready: string | null, threshold: string | null): boolean {
  if (!ready || !threshold) return false;
  return timeToMinutes(ready) < timeToMinutes(threshold);
}
