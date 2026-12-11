/**
 * Artist payouts: what each artist earns in a week. Pure functions; the page loads the
 * appointments and the rates (lib/payouts/service.ts) and the owner marks weeks paid.
 *
 * Rule: an appointment with a price earns the artist's commission percent of that price. A wedding
 * earns the same percent of her own lines on the accepted quote (her package, her additional socials,
 * her hair), at the price the bride pays; travel, hotel and extras earn nothing.
 * Weeks run Monday to Sunday in studio time.
 */
import { addDays, weekdayOf, zonedDateTime } from "../time";

export type CommissionRate = { percentBp: number; currency: string };

/** priceCents: the appointment's price, or for a wedding the sum of her lines on the accepted quote */
export type PayoutItem = { priceCents: number | null; currency: string; wedding: boolean };

export type PayoutTotals = {
  appointments: number;
  weddings: number;
  /** sum of the prices the percent applies to (appointments and weddings) */
  salesCents: number;
  /** the part of salesCents from weddings */
  weddingSalesCents: number;
  /** commission on appointments */
  commissionCents: number;
  /** commission on weddings */
  weddingCents: number;
  totalCents: number;
  currency: string;
  /** appointments in another currency, left out of the total */
  skipped: number;
  /** appointments with no price, and weddings with none of her lines (earn nothing) */
  unpriced: number;
};

export const NO_RATE: CommissionRate = { percentBp: 0, currency: "MXN" };

/** Commission on one price, rounded to the cent. */
export function commissionOn(priceCents: number, percentBp: number): number {
  return Math.round((priceCents * percentBp) / 10_000);
}

export function computePayout(rate: CommissionRate, items: PayoutItem[]): PayoutTotals {
  const t: PayoutTotals = { appointments: 0, weddings: 0, salesCents: 0, weddingSalesCents: 0, commissionCents: 0, weddingCents: 0, totalCents: 0, currency: rate.currency, skipped: 0, unpriced: 0 };
  for (const i of items) {
    if (i.currency !== rate.currency) { t.skipped++; continue; }
    if (i.wedding) t.weddings++;
    else t.appointments++;
    if (!i.priceCents) { t.unpriced++; continue; }
    t.salesCents += i.priceCents;
    if (i.wedding) t.weddingSalesCents += i.priceCents;
  }
  // percent of the week's sales (one rounding for appointments, one for weddings)
  t.commissionCents = commissionOn(t.salesCents - t.weddingSalesCents, rate.percentBp);
  t.weddingCents = commissionOn(t.weddingSalesCents, rate.percentBp);
  t.totalCents = t.commissionCents + t.weddingCents;
  return t;
}

export type PaidSnapshot = { amountCents: number };
export type PayoutState = "nothing" | "unpaid" | "paid" | "changed";

/** "changed": marked paid, but the week now adds up to a different amount (late edit or rate change). */
export function payoutState(totals: Pick<PayoutTotals, "totalCents">, paid: PaidSnapshot | null | undefined): PayoutState {
  if (paid) return paid.amountCents === totals.totalCents ? "paid" : "changed";
  return totals.totalCents > 0 ? "unpaid" : "nothing";
}

/** Monday of the week that contains a 'YYYY-MM-DD' date. */
export function mondayOf(date: string): string {
  return addDays(date, -((weekdayOf(date) + 6) % 7));
}

/** UTC instants of a week: Monday 00:00 to next Monday 00:00, studio time. */
export function weekBounds(monday: string, tz?: string): { start: Date; end: Date } {
  return { start: zonedDateTime(monday, "00:00", tz), end: zonedDateTime(addDays(monday, 7), "00:00", tz) };
}

/** "40", "12.5", "12,5 %" → basis points. Null when empty or out of 0–100. */
export function parsePercent(input: string): number | null {
  const v = input.replace(/[%\s]/g, "").replace(",", ".");
  if (v === "" || !/^\d+(\.\d{1,2})?$/.test(v)) return null;
  const bp = Math.round(Number(v) * 100);
  return bp >= 0 && bp <= 10_000 ? bp : null;
}

/** 4000 → "40", 1250 → "12.5" (for inputs and labels). */
export function percentText(bp: number): string {
  return String(bp / 100);
}
