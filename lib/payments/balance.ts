/** What is owed on a social appointment, and the payment badge the calendar shows. Pure. */

export type PaymentBadge = "none" | "unpaid" | "deposit" | "paid" | "due";

type Inst = { status: string; paidCents: number };

/** Paid = money on the appointment's installments (void ones do not count); due = price minus paid. */
export function appointmentBalance(priceCents: number | null | undefined, installments: Inst[]) {
  const paidCents = installments.filter((i) => i.status !== "void").reduce((s, i) => s + i.paidCents, 0);
  const dueCents = priceCents && priceCents > 0 ? Math.max(0, priceCents - paidCents) : 0;
  return { paidCents, dueCents };
}

/**
 * "due": the service was completed but part of its price was never collected (flagged on the
 * calendar until it is). Bridal-day appointments are paid through the wedding's own schedule.
 * Otherwise: no installments → none; then paid / deposit (something paid) / unpaid.
 */
export function paymentBadge(a: { status: string; priceCents: number | null; bridal?: boolean }, installments: Inst[]): PaymentBadge {
  const { paidCents, dueCents } = appointmentBalance(a.priceCents, installments);
  if (a.status === "completed" && !a.bridal && dueCents > 0) return "due";
  if (!installments.some((i) => i.status !== "void")) return "none";
  return a.priceCents && paidCents >= a.priceCents ? "paid" : paidCents > 0 ? "deposit" : "unpaid";
}
