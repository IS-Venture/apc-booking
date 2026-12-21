import type { PaymentMethod } from "@/db/schema";

/** Methods staff record by hand; only these payments can be corrected in the app. */
export const MANUAL_METHODS = ["cash", "terminal", "external_transfer", "other"] as const;
export type ManualMethod = (typeof MANUAL_METHODS)[number];

/** Card and SPEI payments arrive through Stripe: changing them here would no longer match Stripe (refunds are done there). */
export function isStripePayment(p: { method: PaymentMethod; stripePaymentIntentId: string | null; stripeChargeId: string | null }): boolean {
  return !!p.stripePaymentIntentId || !!p.stripeChargeId || p.method === "card" || p.method === "spei";
}
