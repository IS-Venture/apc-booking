import "server-only";
import type Stripe from "stripe";
import { inArray } from "drizzle-orm";
import type { Executor } from "../db";
import { paymentInstallments } from "@/db/schema";
import { recordPaymentTogether } from "./service";
import { alertStaff } from "../notifications/email";
import { addTask } from "../tasks";
import { money } from "../format";
import { stripe } from "./stripe";

/** The installments a payment covers: several when appointments booked together were paid in one go (see createCheckout). */
const idsOf = (metadata: Stripe.Metadata | null | undefined, fallback?: string | null): string[] =>
  metadata?.installment_ids?.split(",").filter(Boolean) ?? [metadata?.installment_id ?? fallback].filter((x): x is string => !!x);

/** Applies one Stripe event. Safe to repeat: payments are keyed by PaymentIntent. */
export async function handleStripeEvent(ex: Executor, event: Stripe.Event) {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object as Stripe.Checkout.Session;
      const ids = idsOf(session.metadata, session.client_reference_id);
      const piId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
      if (!ids.length || !piId) return "ignored";
      await ex.update(paymentInstallments).set({ stripePaymentIntentId: piId }).where(inArray(paymentInstallments.id, ids));
      if (session.payment_status !== "paid") return "awaiting_transfer"; // SPEI: wait for async_payment_succeeded
      return applyPaymentIntent(ex, piId, ids, session.amount_total ?? 0);
    }
    case "payment_intent.succeeded": {
      // Backup path (e.g. a transfer reconciled later). Only for our installments.
      const pi = event.data.object as Stripe.PaymentIntent;
      const ids = idsOf(pi.metadata);
      if (!ids.length) return "ignored";
      return applyPaymentIntent(ex, pi.id, ids, pi.amount_received);
    }
    case "checkout.session.async_payment_failed": {
      const session = event.data.object as Stripe.Checkout.Session;
      await alertStaff("Transferencia SPEI fallida", `La transferencia del pago ${session.metadata?.installment_id ?? ""} no se completó. Revisa en Stripe.`);
      return "alerted";
    }
    case "payment_intent.partially_funded": {
      const pi = event.data.object as Stripe.PaymentIntent;
      const remaining = pi.next_action?.display_bank_transfer_instructions?.amount_remaining ?? null;
      const id = pi.metadata?.installment_id;
      await addTask(ex, { kind: "partial_transfer", title: `Transferencia incompleta: faltan ${remaining !== null ? money(remaining) : "fondos"}. Contacta a la clienta.`, link: "/payments", ownerType: "installment", ownerId: id ?? null, dedupeKey: `partial:${pi.id}:${remaining}` });
      return "task";
    }
    case "charge.refunded": {
      const ch = event.data.object as Stripe.Charge;
      await alertStaff("Reembolso en Stripe", `Se reembolsaron ${money(ch.amount_refunded)} del cargo ${ch.id}. Ajusta el registro en Pagos si aplica.`);
      return "alerted";
    }
    default:
      return "ignored";
  }
}

async function applyPaymentIntent(ex: Executor, piId: string, installmentIds: string[], fallbackAmount: number) {
  const s = stripe();
  let amount = fallbackAmount; // used when the API is not reachable (tests); normally re-read from Stripe
  let method: "card" | "spei" = "card";
  let chargeId: string | null = null;
  let note: string | null = null;
  if (s) {
    const pi = await s.paymentIntents.retrieve(piId, { expand: ["latest_charge"] });
    if (pi.status !== "succeeded") return "not_succeeded";
    amount = pi.amount_received;
    const ch = typeof pi.latest_charge === "object" ? pi.latest_charge : null;
    chargeId = ch?.id ?? null;
    if (ch?.payment_method_details?.type === "customer_balance") method = "spei";
    const plan = ch?.payment_method_details?.card?.installments?.plan;
    if (plan?.count) note = `Meses sin intereses: ${plan.count}`;
  }
  if (amount <= 0) return "no_amount";
  const r = await recordPaymentTogether(ex, installmentIds, { method, amountCents: amount, stripePaymentIntentId: piId, stripeChargeId: chargeId, notes: note });
  return r.changed ? "recorded" : "duplicate";
}
