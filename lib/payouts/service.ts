import "server-only";
import { and, asc, eq, gte, inArray, lt } from "drizzle-orm";
import type { Executor } from "../db";
import { appointments, artistCommissions, artistPayouts, artists, bridalBookings, clients, quoteLines, quotes, services } from "@/db/schema";
import { lineCounts } from "../pricing/quote";
import { addDays, localDate } from "../time";
import { computePayout, mondayOf, NO_RATE, payoutState, weekBounds, type CommissionRate, type PayoutState, type PayoutTotals } from "./index";

/** Appointments that count for pay: done, or confirmed (the hourly job marks those completed after they end). */
export const PAID_STATUSES = ["completed", "confirmed"] as const;

export type PayoutLine = {
  id: string; startsAt: Date; status: string; priceCents: number | null; currency: string;
  wedding: boolean; serviceName: string | null; serviceNameEn: string | null; clientName: string | null;
};
export type Payout = typeof artistPayouts.$inferSelect;
export type ArtistWeek = {
  artist: { id: string; name: string; color: string; active: boolean };
  weekStart: string;
  rate: CommissionRate;
  hasRate: boolean;
  lines: PayoutLine[];
  totals: PayoutTotals;
  paid: Payout | null;
  state: PayoutState;
};

/**
 * Every artist's pay for each week from `firstMonday` to `lastMonday` (inclusive). Active artists
 * always appear; inactive ones only in weeks where they worked or were paid. Run as the owner
 * (RLS hides commissions and payouts from every other role).
 */
export async function loadPayoutWeeks(ex: Executor, firstMonday: string, lastMonday: string, artistId?: string): Promise<ArtistWeek[]> {
  const from = weekBounds(firstMonday).start;
  const to = weekBounds(lastMonday).end;
  const onlyArtist = artistId ? eq(artists.id, artistId) : undefined;
  const [team, rates, paid, appts] = await Promise.all([
    ex.select().from(artists).where(onlyArtist).orderBy(asc(artists.sort), asc(artists.name)),
    ex.select().from(artistCommissions).where(artistId ? eq(artistCommissions.artistId, artistId) : undefined),
    ex.select().from(artistPayouts).where(and(gte(artistPayouts.weekStart, firstMonday), lt(artistPayouts.weekStart, addDays(lastMonday, 1)), artistId ? eq(artistPayouts.artistId, artistId) : undefined)),
    ex.select({ a: appointments, serviceName: services.nameEs, serviceNameEn: services.nameEn, clientName: clients.fullName }).from(appointments)
      .leftJoin(services, eq(services.id, appointments.serviceId))
      .leftJoin(clients, eq(clients.id, appointments.clientId))
      .where(and(gte(appointments.startsAt, from), lt(appointments.startsAt, to), inArray(appointments.status, [...PAID_STATUSES]), artistId ? eq(appointments.artistId, artistId) : undefined))
      .orderBy(asc(appointments.startsAt)),
  ]);
  const rateOf = new Map(rates.map((r) => [r.artistId, r]));
  const paidOf = new Map(paid.map((p) => [`${p.artistId}|${p.weekStart}`, p]));
  const weddingPrice = await weddingShares(ex, appts.map((x) => x.a));
  const credited = new Set<string>();
  const linesOf = new Map<string, PayoutLine[]>();
  for (const { a, serviceName, serviceNameEn, clientName } of appts) {
    const key = `${a.artistId}|${mondayOf(localDate(a.startsAt))}`;
    const list = linesOf.get(key) ?? [];
    let priceCents = a.priceCents;
    let currency = a.currency;
    if (a.bridalBookingId) {
      // her lines on the wedding's quote, counted once even if the wedding has two appointments for her
      const share = weddingPrice.get(`${a.bridalBookingId}|${a.artistId}`);
      const once = `${a.bridalBookingId}|${a.artistId}`;
      priceCents = share && !credited.has(once) ? share.cents : null;
      currency = share?.currency ?? a.currency;
      credited.add(once);
    }
    list.push({ id: a.id, startsAt: a.startsAt, status: a.status, priceCents, currency, wedding: !!a.bridalBookingId, serviceName, serviceNameEn, clientName });
    linesOf.set(key, list);
  }

  const out: ArtistWeek[] = [];
  for (let monday = firstMonday; monday <= lastMonday; monday = addDays(monday, 7)) {
    for (const ar of team) {
      const key = `${ar.id}|${monday}`;
      const lines = linesOf.get(key) ?? [];
      const p = paidOf.get(key) ?? null;
      if (!ar.active && !lines.length && !p) continue;
      const r = rateOf.get(ar.id);
      const rate: CommissionRate = r ? { percentBp: r.percentBp, currency: r.currency } : NO_RATE;
      const totals = computePayout(rate, lines);
      out.push({
        artist: { id: ar.id, name: ar.name, color: ar.color, active: ar.active },
        weekStart: monday, rate, hasRate: !!r && r.percentBp > 0,
        lines, totals, paid: p, state: payoutState(totals, p),
      });
    }
  }
  return out;
}

/**
 * What each artist's part of a wedding is worth: the lines with her id on the wedding's quote (the
 * one the bride accepted), counting optional lines only when selected. Key: booking id | artist id.
 */
async function weddingShares(ex: Executor, appts: { bridalBookingId: string | null; artistId: string }[]) {
  const out = new Map<string, { cents: number; currency: string }>();
  const ids = [...new Set(appts.map((a) => a.bridalBookingId).filter((x): x is string => !!x))];
  if (!ids.length) return out;
  const rows = await ex.select({ bookingId: bridalBookings.id, currency: quotes.currency, line: quoteLines }).from(bridalBookings)
    .innerJoin(quotes, eq(quotes.id, bridalBookings.quoteId))
    .innerJoin(quoteLines, eq(quoteLines.quoteId, quotes.id))
    .where(inArray(bridalBookings.id, ids));
  for (const { bookingId, currency, line } of rows) {
    if (!line.artistId || !lineCounts(line)) continue;
    const key = `${bookingId}|${line.artistId}`;
    const prev = out.get(key);
    out.set(key, { cents: (prev?.cents ?? 0) + line.qty * line.unitCents, currency });
  }
  return out;
}
