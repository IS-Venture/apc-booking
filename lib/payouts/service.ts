import "server-only";
import { and, asc, eq, gte, inArray, lt } from "drizzle-orm";
import type { Executor } from "../db";
import { appointments, artistCommissions, artistPayouts, artists, clients, services } from "@/db/schema";
import { addDays, localDate } from "../time";
import { computePayout, mondayOf, NO_RATE, payoutState, weekBounds, type CommissionRate, type PayoutState, type PayoutTotals } from "./index";

/** Appointments that count for pay: done, or confirmed (the hourly job marks those completed after they end). */
export const PAID_STATUSES = ["completed", "confirmed"] as const;

export type PayoutLine = {
  id: string; startsAt: Date; status: string; priceCents: number | null; currency: string;
  wedding: boolean; serviceName: string | null; clientName: string | null;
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
    ex.select({ a: appointments, serviceName: services.nameEs, clientName: clients.fullName }).from(appointments)
      .leftJoin(services, eq(services.id, appointments.serviceId))
      .leftJoin(clients, eq(clients.id, appointments.clientId))
      .where(and(gte(appointments.startsAt, from), lt(appointments.startsAt, to), inArray(appointments.status, [...PAID_STATUSES]), artistId ? eq(appointments.artistId, artistId) : undefined))
      .orderBy(asc(appointments.startsAt)),
  ]);
  const rateOf = new Map(rates.map((r) => [r.artistId, r]));
  const paidOf = new Map(paid.map((p) => [`${p.artistId}|${p.weekStart}`, p]));
  const linesOf = new Map<string, PayoutLine[]>();
  for (const { a, serviceName, clientName } of appts) {
    const key = `${a.artistId}|${mondayOf(localDate(a.startsAt))}`;
    const list = linesOf.get(key) ?? [];
    list.push({ id: a.id, startsAt: a.startsAt, status: a.status, priceCents: a.priceCents, currency: a.currency, wedding: !!a.bridalBookingId, serviceName, clientName });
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
      const rate: CommissionRate = r ? { percentBp: r.percentBp, weddingFeeCents: r.weddingFeeCents, currency: r.currency } : NO_RATE;
      const totals = computePayout(rate, lines);
      out.push({
        artist: { id: ar.id, name: ar.name, color: ar.color, active: ar.active },
        weekStart: monday, rate, hasRate: !!r && (r.percentBp > 0 || r.weddingFeeCents > 0),
        lines, totals, paid: p, state: payoutState(totals, p),
      });
    }
  }
  return out;
}
