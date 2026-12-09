/** Bridal availability (DB side) and quote generation. Pure rules live in lib/availability and lib/pricing. */
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import type { Executor } from "../db";
import {
  artists, bridalBookingArtists, bridalBookings, bridalInquiries, clients, destinations, hotelRules, packages, quoteExtras, quoteLines, quotes,
  seasons, staffingRules, travelRates, type Option,
} from "@/db/schema";
import { bridalAvailability, bridalWindow, onSiteMinutes, artistsNeeded, type BridalAvailability } from "../availability/bridal";
import { buildQuoteDraft, hotelNights, quoteTotals, sortLines } from "../pricing/quote";
import { busyByArtist } from "../calendar";
import { getSettings, type Settings } from "../settings";
import { addDays, todayLocal } from "../time";
import { asLocale, pick } from "../i18n";

export type AvailabilityQuery = {
  date: string; option?: Option | null; destinationId?: string | null; readyBy?: string | null;
  extraSocials?: number; excludeBookingId?: string | null; settings?: Settings;
};

export async function bridalAvailabilityFor(ex: Executor, q: AvailabilityQuery): Promise<{ avail: BridalAvailability; window: { start: Date; end: Date }; nights: { before: boolean; after: boolean } }> {
  const s = q.settings ?? (await getSettings(ex));
  const extraSocials = q.extraSocials ?? 0;
  const [dest] = q.destinationId ? await ex.select().from(destinations).where(eq(destinations.id, q.destinationId)) : [];
  const [rule] = q.destinationId ? await ex.select().from(hotelRules).where(eq(hotelRules.destinationId, q.destinationId)) : [];
  const pkgs = await ex.select().from(packages).where(eq(packages.active, true));
  const pkg = pkgs.find((p) => p.option === (q.option ?? "team")) ?? pkgs[0];
  const rules = await ex.select().from(staffingRules);
  const needed = artistsNeeded(rules, extraSocials);
  const nights = hotelNights(rule ?? null, q.readyBy ?? null);
  const window = bridalWindow({
    weddingDate: q.date, readyBy: q.readyBy ?? null,
    serviceMin: onSiteMinutes({ brideMin: pkg?.brideDurationMin ?? 120, socialMin: pkg?.socialDurationMin ?? 45, extraSocials, artists: needed }),
    travelMin: dest?.travelMin ?? 0, needsFlight: !!dest?.needsFlight, nightBefore: nights.before, nightAfter: nights.after,
    defaultWindow: { start: s["bridal.default_window_start"], end: s["bridal.default_window_end"] },
  });
  const artistRows = await ex.select().from(artists).orderBy(asc(artists.sort));
  const bookings = await ex.select().from(bridalBookings).where(and(eq(bridalBookings.weddingDate, q.date), ne(bridalBookings.status, "cancelled")));
  const others = bookings.filter((b) => b.id !== q.excludeBookingId);
  const links = others.length ? await ex.select().from(bridalBookingArtists).where(inArray(bridalBookingArtists.bridalBookingId, others.map((b) => b.id))) : [];
  const busy = await busyByArtist(ex, artistRows.map((a) => a.id), window.start, window.end);
  const avail = bridalAvailability({
    window, artists: artistRows,
    bookingsOnDate: others.map((b) => ({ id: b.id, option: b.option, artistIds: links.filter((l) => l.bridalBookingId === b.id).map((l) => l.artistId) })),
    busyByArtist: busy, anaPaulaDailyLimit: s["bridal.ana_paula_daily_limit"], oneWeddingPerArtistPerDay: s["bridal.one_wedding_per_artist"],
    staffingRules: rules, extraSocials, fewSpotsThreshold: s["bridal.few_spots_threshold"],
  });
  // yearly cap for Ana Paula (0 = no cap)
  const cap = s["bridal.ana_paula_yearly_limit"];
  if (cap > 0 && avail.ana_paula.available) {
    const year = q.date.slice(0, 4);
    const yearCount = (await ex.select({ id: bridalBookings.id, d: bridalBookings.weddingDate }).from(bridalBookings)
      .where(and(eq(bridalBookings.option, "ana_paula"), ne(bridalBookings.status, "cancelled"))))
      .filter((b) => b.d.startsWith(year) && b.id !== q.excludeBookingId).length;
    if (yearCount >= cap) avail.ana_paula = { ...avail.ana_paula, available: false, reason: "yearly_limit" };
  }
  return { avail, window, nights };
}

/** Builds a new quote version from the inquiry and the pricing tables. */
export async function generateQuote(ex: Executor, inquiryId: string, staffId: string | null) {
  const [inq] = await ex.select().from(bridalInquiries).where(eq(bridalInquiries.id, inquiryId));
  if (!inq) throw new Error("Solicitud no encontrada");
  const s = await getSettings(ex);
  const [pkg] = await ex.select().from(packages).where(and(eq(packages.option, inq.option), eq(packages.active, true))).limit(1);
  // the quote is written in the client's language: line labels, terms and the PDF
  const [cl] = await ex.select({ language: clients.language }).from(clients).where(eq(clients.id, inq.clientId));
  const lang = asLocale(cl?.language);
  const [dest] = inq.destinationId ? await ex.select().from(destinations).where(eq(destinations.id, inq.destinationId)) : [];
  const [rule] = inq.destinationId ? await ex.select().from(hotelRules).where(eq(hotelRules.destinationId, inq.destinationId)) : [];
  const draft = buildQuoteDraft({
    inquiry: { option: inq.option, weddingDate: inq.weddingDate, destinationId: inq.destinationId, destinationOther: inq.destinationOther, readyByTime: inq.readyByTime?.slice(0, 5) ?? null, extraSocials: inq.extraSocials, hairInterest: inq.hairInterest },
    pkg: pkg ?? null, destination: dest ?? null,
    seasons: await ex.select().from(seasons), travelRates: await ex.select().from(travelRates),
    hotelRule: rule ?? null, extras: await ex.select().from(quoteExtras), settings: { hairIncludesSocials: s["bridal.hair_includes_socials"] },
    locale: lang,
  });
  const [last] = await ex.select().from(quotes).where(eq(quotes.inquiryId, inquiryId)).orderBy(desc(quotes.version)).limit(1);
  const totals = quoteTotals(draft.lines);
  const [q] = await ex.insert(quotes).values({
    inquiryId, version: (last?.version ?? 0) + 1, status: "draft", currency: pkg?.currency ?? "MXN",
    validUntil: addDays(todayLocal(), s["quotes.validity_days"]), subtotalCents: totals.subtotalCents, totalCents: totals.totalCents,
    termsEs: pick(lang, s["quotes.terms_es"], s["quotes.terms_en"]), language: lang, flags: draft.flags, createdBy: staffId,
  }).returning();
  const lines = sortLines(draft.lines);
  if (lines.length) await ex.insert(quoteLines).values(lines.map((l, i) => ({ ...l, quoteId: q.id, sort: i })));
  if (inq.stage === "new_inquiry") await ex.update(bridalInquiries).set({ stage: "quote_drafted" }).where(eq(bridalInquiries.id, inquiryId));
  return q;
}

/** Copies a quote into a new editable draft version. */
export async function duplicateQuote(ex: Executor, quoteId: string, staffId: string | null) {
  const [src] = await ex.select().from(quotes).where(eq(quotes.id, quoteId));
  if (!src) throw new Error("Cotización no encontrada");
  const [last] = await ex.select().from(quotes).where(eq(quotes.inquiryId, src.inquiryId)).orderBy(desc(quotes.version)).limit(1);
  const s = await getSettings(ex);
  const [q] = await ex.insert(quotes).values({
    inquiryId: src.inquiryId, version: last.version + 1, status: "draft", currency: src.currency, validUntil: addDays(todayLocal(), s["quotes.validity_days"]),
    subtotalCents: src.subtotalCents, totalCents: src.totalCents, notesEs: src.notesEs, termsEs: src.termsEs, language: src.language, flags: src.flags, createdBy: staffId,
  }).returning();
  const lines = await ex.select().from(quoteLines).where(eq(quoteLines.quoteId, quoteId)).orderBy(asc(quoteLines.sort), asc(quoteLines.createdAt));
  // one insert per line keeps the old→new id map exact (used to apply edits made on a sent version)
  const lineMap: Record<string, string> = {};
  for (const { id, createdAt: _c, updatedAt: _u, ...l } of lines) {
    const [n] = await ex.insert(quoteLines).values({ ...l, quoteId: q.id }).returning({ id: quoteLines.id });
    lineMap[id] = n.id;
  }
  return Object.assign(q, { lineMap });
}

export async function recomputeQuote(ex: Executor, quoteId: string) {
  const lines = await ex.select().from(quoteLines).where(eq(quoteLines.quoteId, quoteId));
  const t = quoteTotals(lines);
  const [q] = await ex.update(quotes).set({ subtotalCents: t.subtotalCents, totalCents: t.totalCents }).where(eq(quotes.id, quoteId)).returning();
  return q;
}

export const OPEN_STAGES = ["new_inquiry", "quote_drafted", "quote_sent", "accepted"] as const;
