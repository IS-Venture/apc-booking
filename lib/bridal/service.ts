/** Bridal availability (DB side), the artists of each bride, and quote generation. Pure rules live in lib/availability and lib/pricing. */
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import type { Executor } from "../db";
import {
  appointments, artistBridal, artists, bridalBookingArtists, bridalBookings, bridalInquiries, bridalInquiryArtists, clients, destinations, hotelRules, packages,
  quoteExtras, quoteLines, quotes, seasons, travelRates,
} from "@/db/schema";
import {
  assignmentIssues, bridalDay, bridalWindow, hairPlan, hairRuleFor, hairGuests, onSiteMinutes, socialArtistsNeeded, splitEvenly, suggestHairHelpers, type AssignmentIssue, type BridalArtist, type BridalAssignment, type BridalDay,
  type HairFor, type HairPlan, type HairRule, pickHairArtist,
} from "../availability/bridal";
import { bridalPrices, buildQuoteDraftBoth, hotelNights, locationOf, quoteTotals, sortLines, tierFor, type BridalLocation, type PricingArtist, type PricingSettings } from "../pricing/quote";
import { busyByArtist } from "../calendar";
import { getSettings, type Settings } from "../settings";
import { addDays, todayLocal } from "../time";
import { asLocale } from "../i18n";

export const OPEN_STAGES = ["new_inquiry", "quote_drafted", "quote_sent", "accepted"] as const;

export type ArtistRow = typeof artists.$inferSelect & { bridal: typeof artistBridal.$inferSelect | null };

/** All artists with their bridal prices, in display order. */
export async function loadBridalArtists(ex: Executor): Promise<ArtistRow[]> {
  const rows = await ex.select().from(artists).leftJoin(artistBridal, eq(artistBridal.artistId, artists.id)).orderBy(asc(artists.sort), asc(artists.name));
  return rows.map((r) => ({ ...r.artists, bridal: r.artist_bridal }));
}

export const asBridalArtist = (a: ArtistRow): BridalArtist => ({ id: a.id, level: a.level, skills: a.skills, active: a.active, offered: !!a.bridal?.offered });
export const asPricingArtist = (a: ArtistRow): PricingArtist => ({
  id: a.id, name: a.name, priceCents: a.bridal?.priceCents ?? null, socialPriceCents: a.bridal?.socialPriceCents ?? null, includedSocials: a.bridal?.includedSocials ?? null,
  studioPriceCents: a.bridal?.studioPriceCents ?? null, travelPriceCents: a.bridal?.travelPriceCents ?? null,
  includesEs: a.bridal?.includesEs ?? null, includesEn: a.bridal?.includesEn ?? null,
});

export const socialRule = (s: Settings) => ({ min: s["bridal.social_artist_min"], max: s["bridal.social_artist_max"] });
/** Hair at a wedding: the package's included socials, the bride's hairstylist's maximum, the additional hairstylists' range. */
export const hairRuleOf = (s: Settings, pkg: { hairIncludedSocials: number } | null | undefined): HairRule => ({
  included: pkg?.hairIncludedSocials ?? 0, leadMax: s["bridal.hair_lead_max_socials"], helper: { min: s["bridal.hair_helper_min"], max: s["bridal.hair_helper_max"] },
});
export const pricingSettings = (s: Settings): PricingSettings => ({
  extraSocialMarkupPct: s["bridal.extra_social_markup_pct"],
  hairRule: { leadMax: s["bridal.hair_lead_max_socials"], helper: { min: s["bridal.hair_helper_min"], max: s["bridal.hair_helper_max"] } },
  studioIncludesEs: s["bridal.studio_includes_es"], studioIncludesEn: s["bridal.studio_includes_en"],
});

export type DayQuery = {
  date: string; destinationId?: string | null; destinationOther?: string | null; readyBy?: string | null; extraSocials?: number;
  /** guests who want hair besides the bride (for the number of additional hairstylists) */
  hairSocials?: number;
  /** whose hair: bride and guests (default), only the bride, only the guests */
  hairFor?: HairFor;
  /** the bride's artist, for her durations and included socials (none = team package) */
  leadArtistId?: string | null;
  excludeBookingId?: string | null; excludeInquiryId?: string | null; settings?: Settings;
};

export type DayResult = {
  day: BridalDay; window: { start: Date; end: Date }; nights: { before: boolean; after: boolean };
  artists: ArtistRow[]; socialArtists: number;
  /** additional hairstylists the hair socials need (when the bride wants hair) */
  hairHelpers: number;
  /** the guests each hairstylist does: the main one's beyond those included (included = 0 for guests only), then each additional one's */
  hairPlan: HairPlan; hairIncluded: number;
  /** studio, home city or another city */
  location: BridalLocation;
  /** open inquiries that day (for the "quote pending" notes): id → client name */
  pendingNames: Record<string, string>;
};

/** Who is free for a wedding on this date, and the time it blocks. */
export async function bridalDayFor(ex: Executor, q: DayQuery): Promise<DayResult> {
  const s = q.settings ?? (await getSettings(ex));
  const extraSocials = q.extraSocials ?? 0;
  const all = await loadBridalArtists(ex);
  const lead = all.find((a) => a.id === q.leadArtistId) ?? null;
  const [dest] = q.destinationId ? await ex.select().from(destinations).where(eq(destinations.id, q.destinationId)) : [];
  const [rule] = q.destinationId ? await ex.select().from(hotelRules).where(eq(hotelRules.destinationId, q.destinationId)) : [];
  const pkgs = await ex.select().from(packages).where(eq(packages.active, true));
  const tier = tierFor(lead?.level);
  const pkg = pkgs.find((p) => p.option === tier) ?? pkgs.find((p) => p.option === "team") ?? pkgs[0];
  const socialArtists = socialArtistsNeeded(extraSocials, socialRule(s));
  const hairFor = q.hairFor ?? "both";
  const hairRule = hairRuleFor(hairRuleOf(s, pkg), hairFor);
  const hp = hairPlan(hairGuests(hairFor, q.hairSocials ?? 0), hairRule);
  const hairHelpers = hp.helpers.length;
  const location = locationOf(dest ?? null, q.destinationOther);
  const nights = hotelNights(rule ?? null, q.readyBy ?? null);
  const included = pkg ? bridalPrices(pkg, lead ? asPricingArtist(lead) : null, location).includedSocials : 0;
  const window = bridalWindow({
    weddingDate: q.date, readyBy: q.readyBy ?? null,
    serviceMin: onSiteMinutes({ brideMin: pkg?.brideDurationMin ?? 120, socialMin: pkg?.socialDurationMin ?? 45, includedSocials: included, extraSocials, socialArtists }),
    travelMin: dest?.travelMin ?? 0, needsFlight: !!dest?.needsFlight, nightBefore: nights.before, nightAfter: nights.after,
    defaultWindow: { start: s["bridal.default_window_start"], end: s["bridal.default_window_end"] },
  });

  const bookings = (await ex.select().from(bridalBookings).where(and(eq(bridalBookings.weddingDate, q.date), ne(bridalBookings.status, "cancelled"))))
    .filter((b) => b.id !== q.excludeBookingId);
  const links = bookings.length ? await ex.select().from(bridalBookingArtists).where(inArray(bridalBookingArtists.bridalBookingId, bookings.map((b) => b.id))) : [];

  // open inquiries that day: their artists show "quote pending" (an inquiry never blocks the date)
  const open = (await ex.select({ id: bridalInquiries.id, artistId: bridalInquiries.artistId, name: clients.fullName }).from(bridalInquiries)
    .leftJoin(clients, eq(clients.id, bridalInquiries.clientId))
    .where(and(eq(bridalInquiries.weddingDate, q.date), inArray(bridalInquiries.stage, [...OPEN_STAGES]))))
    .filter((i) => i.id !== q.excludeInquiryId);
  const helpers = open.length ? await ex.select().from(bridalInquiryArtists).where(inArray(bridalInquiryArtists.inquiryId, open.map((i) => i.id))) : [];

  // yearly cap for Ana Paula (0 = no cap)
  const cap = s["bridal.ana_paula_yearly_limit"];
  let yearFull = false;
  if (cap > 0) {
    const year = q.date.slice(0, 4);
    const yearCount = (await ex.select({ id: bridalBookings.id, d: bridalBookings.weddingDate }).from(bridalBookings)
      .where(and(eq(bridalBookings.option, "ana_paula"), ne(bridalBookings.status, "cancelled"))))
      .filter((b) => b.d.startsWith(year) && b.id !== q.excludeBookingId).length;
    yearFull = yearCount >= cap;
  }

  const busy = await busyByArtist(ex, all.map((a) => a.id), window.start, window.end);
  // appointments of the excluded booking are its own: they do not make its artists busy
  if (q.excludeBookingId) {
    const own = await ex.select().from(appointments).where(eq(appointments.bridalBookingId, q.excludeBookingId));
    for (const o of own) busy[o.artistId] = (busy[o.artistId] ?? []).filter((b) => !(+b.start === +o.startsAt && +b.end === +o.blockedUntil));
  }
  const day = bridalDay({
    window, artists: all.map(asBridalArtist),
    bookingsOnDate: bookings.map((b) => ({ id: b.id, artistIds: links.filter((l) => l.bridalBookingId === b.id).map((l) => l.artistId) })),
    busyByArtist: busy,
    pending: open.map((i) => ({ inquiryId: i.id, artistIds: [i.artistId, ...helpers.filter((h) => h.inquiryId === i.id).map((h) => h.artistId)].filter((x): x is string => !!x) })),
    anaPaulaDailyLimit: s["bridal.ana_paula_daily_limit"], anaPaulaYearFull: yearFull,
    oneWeddingPerArtistPerDay: s["bridal.one_wedding_per_artist"], fewSpotsThreshold: s["bridal.few_spots_threshold"],
  });
  return { day, window, nights, artists: all, socialArtists, hairHelpers, hairPlan: hp, hairIncluded: hairRule.included, location, pendingNames: Object.fromEntries(open.map((i) => [i.id, i.name ?? ""])) };
}

type Inquiry = typeof bridalInquiries.$inferSelect;

/** The artists picked for a bride: her artist, the additional socials (with how many each does) and hair. */
export async function assignmentOf(ex: Executor, inq: Pick<Inquiry, "id" | "artistId">): Promise<BridalAssignment> {
  const rows = await ex.select().from(bridalInquiryArtists).where(eq(bridalInquiryArtists.inquiryId, inq.id)).orderBy(asc(bridalInquiryArtists.sort), asc(bridalInquiryArtists.createdAt));
  const makeup = rows.filter((r) => r.role === "makeup");
  const hair = rows.filter((r) => r.role === "hair");
  return {
    leadId: inq.artistId, socialIds: makeup.map((r) => r.artistId), socialCounts: makeup.map((r) => r.socials),
    hairId: hair[0]?.artistId ?? null, hairHelperIds: hair.slice(1).map((r) => r.artistId),
  };
}

export async function activeBookingOf(ex: Executor, inquiryId: string) {
  const [b] = await ex.select().from(bridalBookings).where(and(eq(bridalBookings.inquiryId, inquiryId), ne(bridalBookings.status, "cancelled")));
  return b ?? null;
}

/** Availability for one inquiry, its artists and what still stops its quote or booking. */
export async function inquiryDay(ex: Executor, inq: Inquiry, settings?: Settings) {
  const booking = await activeBookingOf(ex, inq.id);
  const r = await bridalDayFor(ex, {
    date: inq.weddingDate, destinationId: inq.destinationId, destinationOther: inq.destinationOther, readyBy: inq.readyByTime?.slice(0, 5) ?? null, extraSocials: inq.extraSocials,
    hairSocials: inq.hairSocials, hairFor: inq.hairFor, leadArtistId: inq.artistId, excludeBookingId: booking?.id, excludeInquiryId: inq.id, settings,
  });
  const assignment = await assignmentOf(ex, inq);
  return { ...r, booking, assignment, issues: assignmentIssues(assignment, r.day, r.socialArtists, { hairWanted: inq.hairInterest !== "no", extraSocials: inq.extraSocials, hairHelpers: r.hairHelpers }) };
}

/** Spanish text of an assignment issue (staff errors; English in messages/staff-en.ts). */
export function issueText(i: AssignmentIssue, names: Record<string, string>): string {
  switch (i.code) {
    case "no_lead": return "Primero asigna la artista de la novia.";
    case "socials_missing": return `Faltan artistas para los sociales adicionales: se necesitan ${i.needed}, hay ${i.have}.`;
    case "too_many_socials": return `Sobran artistas para los sociales adicionales: se necesitan ${i.needed}, hay ${i.have}.`;
    case "socials_unassigned": return `Faltan sociales adicionales por asignar: la novia pidió ${i.needed}, las artistas suman ${i.have}.`;
    case "socials_overassigned": return `Los sociales de las artistas adicionales no cuadran: la novia pidió ${i.needed}, las artistas suman ${i.have} (cada una debe tener al menos 1).`;
    case "hair_missing": return "Falta la artista de peinado (o cambia Peinado a “No”).";
    case "hair_helpers_missing": return `Faltan peinadoras adicionales para los peinados de sociales: se necesitan ${i.needed}, hay ${i.have}.`;
    case "duplicate": return `${names[i.artistId] ?? "Una artista"} ya tiene otra función en esta boda: cada artista hace una sola cosa (novia, sociales o peinado).`;
    case "not_free": return `${names[i.artistId] ?? "Una artista"} no está libre ese día.`;
  }
}

export class AssignmentError extends Error {}

/**
 * Saves the artists of a bride. Staff may save part of the team (the quote waits until it is complete),
 * but never an artist who is not free or the same artist twice. socialCounts, when given, is how many
 * socials each additional artist does (and becomes the bride's number of additional socials); without it
 * her socials are split evenly. If the wedding is already booked, its calendar follows
 * (syncBookingArtists) and so do the artists on its quote lines (their commission). Returns open quotes
 * of other brides with the same artists.
 */
export async function setAssignment(ex: Executor, inquiryId: string, a: BridalAssignment) {
  const [inq] = await ex.select().from(bridalInquiries).where(eq(bridalInquiries.id, inquiryId));
  if (!inq) throw new AssignmentError("Solicitud no encontrada");
  const picks = a.socialIds.map((id, i) => ({ id, n: a.socialCounts?.[i] })).filter((p) => !!p.id);
  const typed = !!a.socialCounts && picks.every((p) => p.n != null && Number.isFinite(p.n));
  const socialIds = picks.map((p) => p.id);
  const socialCounts = typed ? picks.map((p) => Math.max(0, Math.floor(p.n!))) : splitEvenly(inq.extraSocials, socialIds.length);
  const extraSocials = typed ? socialCounts.reduce((x, y) => x + y, 0) : inq.extraSocials;
  const next: BridalAssignment = { leadId: a.leadId || null, socialIds, socialCounts, hairId: a.hairId || null, hairHelperIds: (a.hairHelperIds ?? []).filter(Boolean) };
  const d = await bridalDayFor(ex, {
    date: inq.weddingDate, destinationId: inq.destinationId, destinationOther: inq.destinationOther, readyBy: inq.readyByTime?.slice(0, 5) ?? null, extraSocials,
    hairSocials: inq.hairSocials, hairFor: inq.hairFor, leadArtistId: next.leadId, excludeBookingId: (await activeBookingOf(ex, inq.id))?.id, excludeInquiryId: inq.id,
  });
  const names = Object.fromEntries(d.artists.map((x) => [x.id, x.name]));
  const lead = d.artists.find((x) => x.id === next.leadId);
  const does = (id: string, skill: string) => !!d.artists.find((x) => x.id === id)?.skills.includes(skill);
  if (next.leadId && (!lead || !lead.skills.includes("makeup"))) throw new AssignmentError("La artista de la novia debe hacer maquillaje.");
  for (const id of socialIds) if (!does(id, "makeup")) throw new AssignmentError(`${names[id] ?? "Una artista"} no hace maquillaje.`);
  for (const id of [next.hairId, ...next.hairHelperIds!]) if (id && !does(id, "hair")) throw new AssignmentError(`${names[id] ?? "Una artista"} no hace peinado.`);
  const blocking = assignmentIssues(next, d.day, d.socialArtists).filter((i) => i.code === "not_free" || i.code === "duplicate");
  if (blocking.length) throw new AssignmentError(issueText(blocking[0], names));

  const before = await assignmentOf(ex, inq);
  await ex.update(bridalInquiries).set({ artistId: next.leadId, option: tierFor(lead?.level), extraSocials }).where(eq(bridalInquiries.id, inq.id));
  await ex.delete(bridalInquiryArtists).where(eq(bridalInquiryArtists.inquiryId, inq.id));
  const rows = [
    ...socialIds.map((artistId, sort) => ({ inquiryId: inq.id, artistId, role: "makeup" as const, sort, socials: socialCounts[sort] })),
    ...[next.hairId, ...next.hairHelperIds!].map((artistId, sort) => ({ inquiryId: inq.id, artistId, role: "hair" as const, sort })).filter((r): r is typeof r & { artistId: string } => !!r.artistId),
  ];
  if (rows.length) await ex.insert(bridalInquiryArtists).values(rows);
  await remapQuoteArtists(ex, inq.id, before, next);
  const booking = await activeBookingOf(ex, inq.id);
  if (booking) await syncBookingArtists(ex, booking.id);
  const ids = [next.leadId, ...socialIds, next.hairId, ...next.hairHelperIds!].filter((x): x is string => !!x);
  const clashes = ids.flatMap((id) => d.day.status[id]?.pending.map((p) => ({ artist: names[id], bride: d.pendingNames[p] ?? "" })) ?? []);
  return { clashes };
}

/**
 * An artist replaced by another in the same place on the wedding (the bride's artist, the n-th additional
 * artist, the hairstylist…) hands over her lines on this bride's quotes, so the commission follows who
 * does the work. Line labels and prices stay as quoted.
 */
async function remapQuoteArtists(ex: Executor, inquiryId: string, before: BridalAssignment, after: BridalAssignment) {
  const map = new Map<string, string>();
  const zip = (from: (string | null)[], to: (string | null)[]) => from.forEach((o, i) => { const n = to[i]; if (o && n && o !== n) map.set(o, n); });
  zip([before.leadId], [after.leadId]);
  zip(before.socialIds, after.socialIds);
  zip([before.hairId], [after.hairId]);
  zip(before.hairHelperIds ?? [], after.hairHelperIds ?? []);
  if (!map.size) return;
  const qs = await ex.select({ id: quotes.id }).from(quotes).where(and(eq(quotes.inquiryId, inquiryId), ne(quotes.status, "superseded")));
  if (!qs.length) return;
  const lines = await ex.select({ id: quoteLines.id, artistId: quoteLines.artistId }).from(quoteLines).where(inArray(quoteLines.quoteId, qs.map((q) => q.id)));
  // line by line, so two artists who swap places do not end up with each other's lines twice
  for (const l of lines) {
    const to = l.artistId ? map.get(l.artistId) : undefined;
    if (to) await ex.update(quoteLines).set({ artistId: to }).where(eq(quoteLines.id, l.id));
  }
}

/**
 * Keeps the assigned team in line with the bride's answers: when the additional socials no longer add up
 * (staff changed the number), as many artists as needed share them evenly; no hair → no hairstylists;
 * hair wanted → the first free hairstylist with no other role here, plus the additional hairstylists the
 * hair socials need (staff can change them). Run after the inquiry changes.
 */
export async function fitAssignment(ex: Executor, inq: Inquiry, s: Settings) {
  const rows = await ex.select().from(bridalInquiryArtists).where(eq(bridalInquiryArtists.inquiryId, inq.id)).orderBy(asc(bridalInquiryArtists.sort), asc(bridalInquiryArtists.createdAt));
  const makeup = rows.filter((r) => r.role === "makeup");
  const hair = rows.filter((r) => r.role === "hair");
  const drop: string[] = [];
  if (makeup.reduce((x, r) => x + r.socials, 0) !== inq.extraSocials) {
    const keep = makeup.slice(0, socialArtistsNeeded(inq.extraSocials, socialRule(s)));
    drop.push(...makeup.slice(keep.length).map((r) => r.id));
    const counts = splitEvenly(inq.extraSocials, keep.length);
    for (const [i, r] of keep.entries()) if (r.socials !== counts[i]) await ex.update(bridalInquiryArtists).set({ socials: counts[i] }).where(eq(bridalInquiryArtists.id, r.id));
  }
  if (inq.hairInterest === "no") drop.push(...hair.map((r) => r.id));
  if (drop.length) await ex.delete(bridalInquiryArtists).where(inArray(bridalInquiryArtists.id, drop));
  if (inq.hairInterest === "no") return;

  const d = await inquiryDay(ex, inq, s);
  const a = d.assignment;
  const taken = [a.leadId, ...a.socialIds, a.hairId, ...(a.hairHelperIds ?? [])].filter((x): x is string => !!x);
  if (!a.hairId) {
    const lead = pickHairArtist(d.day, taken);
    if (!lead) return;
    taken.push(lead);
    await ex.insert(bridalInquiryArtists).values({ inquiryId: inq.id, artistId: lead, role: "hair", sort: 0 });
  }
  const helpers = hair.filter((r) => !drop.includes(r.id)).slice(a.hairId ? 1 : 0);
  if (helpers.length > d.hairHelpers) {
    await ex.delete(bridalInquiryArtists).where(inArray(bridalInquiryArtists.id, helpers.slice(d.hairHelpers).map((r) => r.id)));
  } else if (helpers.length < d.hairHelpers) {
    const more = suggestHairHelpers(d.day, d.hairHelpers - helpers.length, taken);
    if (more.length) await ex.insert(bridalInquiryArtists).values(more.map((artistId, i) => ({ inquiryId: inq.id, artistId, role: "hair" as const, sort: helpers.length + 1 + i })));
  }
}

const ROLE_NOTE = { lead: "principal", makeup: "sociales adicionales", hair: "peinado" } as const;

/**
 * Makes a booked wedding's artists and calendar match the bride's assignment: new artists get the
 * wedding appointment (the exclusion constraint stops double booking), removed ones lose it.
 */
export async function syncBookingArtists(ex: Executor, bookingId: string) {
  const [b] = await ex.select().from(bridalBookings).where(eq(bridalBookings.id, bookingId));
  if (!b) return;
  const [inq] = await ex.select().from(bridalInquiries).where(eq(bridalInquiries.id, b.inquiryId));
  const a = await assignmentOf(ex, inq);
  const want = [
    ...(a.leadId ? [{ artistId: a.leadId, role: "lead" as const }] : []),
    ...a.socialIds.map((artistId) => ({ artistId, role: "makeup" as const })),
    ...[a.hairId, ...(a.hairHelperIds ?? [])].filter((x): x is string => !!x).map((artistId) => ({ artistId, role: "hair" as const })),
  ];
  const have = await ex.select().from(bridalBookingArtists).where(eq(bridalBookingArtists.bridalBookingId, b.id));
  for (const h of have) {
    const keep = want.find((w) => w.artistId === h.artistId);
    if (keep && keep.role === h.role) continue;
    if (keep) { await ex.update(bridalBookingArtists).set({ role: keep.role }).where(eq(bridalBookingArtists.id, h.id)); continue; }
    await ex.delete(bridalBookingArtists).where(eq(bridalBookingArtists.id, h.id));
    await ex.update(appointments).set({ status: "cancelled", cancelledReason: "bridal_reassigned" })
      .where(and(eq(appointments.bridalBookingId, b.id), eq(appointments.artistId, h.artistId), inArray(appointments.status, ["held", "confirmed"])));
  }
  const add = want.filter((w) => !have.some((h) => h.artistId === w.artistId));
  if (!add.length) return;
  const ready = inq.readyByTime?.slice(0, 5) ?? null;
  // new artists take the same hours as the others on this wedding (or the computed window)
  const [existing] = await ex.select().from(appointments).where(and(eq(appointments.bridalBookingId, b.id), inArray(appointments.status, ["confirmed", "completed"]))).limit(1);
  const window = existing ? { start: existing.startsAt, end: existing.endsAt } : (await bridalDayFor(ex, {
    date: inq.weddingDate, destinationId: inq.destinationId, readyBy: ready, extraSocials: inq.extraSocials, leadArtistId: inq.artistId, excludeBookingId: b.id,
  })).window;
  const venue = [inq.venue, inq.destinationOther].filter(Boolean).join(" · ") || null;
  for (const w of add) {
    await ex.insert(bridalBookingArtists).values({ bridalBookingId: b.id, artistId: w.artistId, role: w.role });
    await ex.insert(appointments).values({
      clientId: inq.clientId, artistId: w.artistId, startsAt: window.start, endsAt: window.end, blockedUntil: window.end,
      status: "confirmed", location: "on_site", address: venue, source: "bridal", bridalBookingId: b.id,
      notes: `Boda (${ROLE_NOTE[w.role]}) · ${inq.extraSocials} sociales adicionales${ready ? ` · lista a las ${ready}` : " · hora por confirmar"}`,
    });
  }
}

export class QuoteNotReady extends Error {}

/** Builds a new quote version from the inquiry and the pricing tables. The bride's artists must be picked first. */
export async function generateQuote(ex: Executor, inquiryId: string, staffId: string | null) {
  const [inq] = await ex.select().from(bridalInquiries).where(eq(bridalInquiries.id, inquiryId));
  if (!inq) throw new Error("Solicitud no encontrada");
  const s = await getSettings(ex);
  const d = await inquiryDay(ex, inq, s);
  if (d.issues.length) throw new QuoteNotReady(issueText(d.issues[0], Object.fromEntries(d.artists.map((x) => [x.id, x.name]))));
  const lead = d.artists.find((x) => x.id === inq.artistId)!;
  const nameOf = (id: string) => d.artists.find((x) => x.id === id)?.name ?? "";
  const tier = tierFor(lead.level);
  if (inq.option !== tier) await ex.update(bridalInquiries).set({ option: tier }).where(eq(bridalInquiries.id, inq.id));
  const [pkg] = await ex.select().from(packages).where(and(eq(packages.option, tier), eq(packages.active, true))).limit(1);
  // every text is written in Spanish and English; the client's language is the one her links and PDF open in
  const [cl] = await ex.select({ language: clients.language }).from(clients).where(eq(clients.id, inq.clientId));
  const lang = asLocale(cl?.language);
  const [dest] = inq.destinationId ? await ex.select().from(destinations).where(eq(destinations.id, inq.destinationId)) : [];
  const [rule] = inq.destinationId ? await ex.select().from(hotelRules).where(eq(hotelRules.destinationId, inq.destinationId)) : [];
  const draft = buildQuoteDraftBoth({
    inquiry: {
      option: tier, weddingDate: inq.weddingDate, destinationId: inq.destinationId, destinationOther: inq.destinationOther, readyByTime: inq.readyByTime?.slice(0, 5) ?? null,
      extraSocials: inq.extraSocials, hairInterest: inq.hairInterest, hairSocials: inq.hairSocials, hairFor: inq.hairFor,
    },
    pkg: pkg ?? null, artist: asPricingArtist(lead), destination: dest ?? null,
    team: {
      // each additional artist at her own price per social; the bride's hairstylist first
      socials: d.assignment.socialIds.map((id, i) => ({ id, name: nameOf(id), socials: d.assignment.socialCounts?.[i] ?? 0, socialPriceCents: d.artists.find((x) => x.id === id)?.bridal?.socialPriceCents ?? null })),
      hair: [d.assignment.hairId, ...(d.assignment.hairHelperIds ?? [])].filter((x): x is string => !!x).map((id) => ({ id, name: nameOf(id) })),
    },
    seasons: await ex.select().from(seasons), travelRates: await ex.select().from(travelRates),
    hotelRule: rule ?? null, extras: await ex.select().from(quoteExtras), settings: pricingSettings(s),
  });
  const [last] = await ex.select().from(quotes).where(eq(quotes.inquiryId, inquiryId)).orderBy(desc(quotes.version)).limit(1);
  const totals = quoteTotals(draft.lines);
  const [q] = await ex.insert(quotes).values({
    inquiryId, version: (last?.version ?? 0) + 1, status: "draft", currency: pkg?.currency ?? "MXN",
    validUntil: addDays(todayLocal(), s["quotes.validity_days"]), subtotalCents: totals.subtotalCents, totalCents: totals.totalCents,
    termsEs: s["quotes.terms_es"] || null, termsEn: s["quotes.terms_en"] || null, language: lang, flags: draft.flags, createdBy: staffId,
  }).returning();
  const lines = sortLines(draft.lines);
  if (lines.length) await ex.insert(quoteLines).values(lines.map((l, i) => ({ ...l, quoteId: q.id, sort: i })));
  // a quote the form drafted by itself leaves her in "Nueva solicitud": nobody has attended her yet
  if (staffId) await markQuoteDrafted(ex, inquiryId);
  return q;
}

/** Staff worked on her quote: she moves from "Nueva solicitud" to "Cotización en borrador" (later stages stay). */
export async function markQuoteDrafted(ex: Executor, inquiryId: string) {
  await ex.update(bridalInquiries).set({ stage: "quote_drafted" }).where(and(eq(bridalInquiries.id, inquiryId), eq(bridalInquiries.stage, "new_inquiry")));
}

/** Copies a quote into a new editable draft version. */
export async function duplicateQuote(ex: Executor, quoteId: string, staffId: string | null) {
  const [src] = await ex.select().from(quotes).where(eq(quotes.id, quoteId));
  if (!src) throw new Error("Cotización no encontrada");
  const [last] = await ex.select().from(quotes).where(eq(quotes.inquiryId, src.inquiryId)).orderBy(desc(quotes.version)).limit(1);
  const s = await getSettings(ex);
  const [q] = await ex.insert(quotes).values({
    inquiryId: src.inquiryId, version: last.version + 1, status: "draft", currency: src.currency, validUntil: addDays(todayLocal(), s["quotes.validity_days"]),
    subtotalCents: src.subtotalCents, totalCents: src.totalCents, notesEs: src.notesEs, termsEs: src.termsEs, notesEn: src.notesEn, termsEn: src.termsEn, language: src.language, flags: src.flags, createdBy: staffId,
  }).returning();
  const lines = await ex.select().from(quoteLines).where(eq(quoteLines.quoteId, quoteId)).orderBy(asc(quoteLines.sort), asc(quoteLines.createdAt));
  // one insert per line keeps the old→new id map exact (used to apply edits made on a sent version)
  const lineMap: Record<string, string> = {};
  for (const { id, createdAt: _c, updatedAt: _u, ...l } of lines) {
    const [n] = await ex.insert(quoteLines).values({ ...l, quoteId: q.id }).returning({ id: quoteLines.id });
    lineMap[id] = n.id;
  }
  if (staffId) await markQuoteDrafted(ex, src.inquiryId);
  return Object.assign(q, { lineMap });
}

export async function recomputeQuote(ex: Executor, quoteId: string) {
  const lines = await ex.select().from(quoteLines).where(eq(quoteLines.quoteId, quoteId));
  const t = quoteTotals(lines);
  const [q] = await ex.update(quotes).set({ subtotalCents: t.subtotalCents, totalCents: t.totalCents }).where(eq(quotes.id, quoteId)).returning();
  return q;
}
