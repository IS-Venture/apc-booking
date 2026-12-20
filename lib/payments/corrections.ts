import { eq } from "drizzle-orm";
import type { Executor } from "../db";
import { paymentChanges, payments, type PaymentSnapshot } from "@/db/schema";
import { audit } from "../audit";
import { recomputeInstallment, refreshBookingPaymentState } from "./service";
import { isStripePayment, MANUAL_METHODS, type ManualMethod } from "./origin";

export { isStripePayment, MANUAL_METHODS, type ManualMethod };

type PaymentRow = typeof payments.$inferSelect;

export function snapshotOf(p: PaymentRow): PaymentSnapshot {
  return { amountCents: p.amountCents, currency: p.currency, method: p.method, receivedAt: p.receivedAt.toISOString(), reference: p.reference, notes: p.notes };
}

export type PaymentEdit = { amountCents: number; method: ManualMethod; receivedAt: Date; reference: string | null; notes: string | null };

async function loadEditable(ex: Executor, id: string) {
  const [p] = await ex.select().from(payments).where(eq(payments.id, id));
  if (!p) throw new Error("Pago no encontrado");
  if (isStripePayment(p)) throw new Error("Este pago llegó por Stripe: corrígelo o reembólsalo en Stripe.");
  return p;
}

/** Money paid changed: the installment's paid amount and status follow, and a wedding's stage with them. Nothing is sent to the client. */
async function afterCorrection(ex: Executor, installmentId: string | null) {
  if (!installmentId) return;
  const r = await recomputeInstallment(ex, installmentId);
  if (r?.after.ownerType === "bridal_booking") await refreshBookingPaymentState(ex, r.after.ownerId);
}

/** Corrects a payment recorded by hand. Keeps the old and new values in payment_changes (shown in the history) and the audit log. */
export async function editPayment(ex: Executor, id: string, patch: PaymentEdit, by: { staffId: string; reason?: string | null }) {
  if (!Number.isInteger(patch.amountCents) || patch.amountCents <= 0) throw new Error("Escribe un monto válido");
  if (!(MANUAL_METHODS as readonly string[]).includes(patch.method)) throw new Error("Elige un método de pago");
  const p = await loadEditable(ex, id);
  const before = snapshotOf(p);
  const [u] = await ex.update(payments).set({
    amountCents: patch.amountCents, method: patch.method, receivedAt: patch.receivedAt,
    reference: patch.reference || null, notes: patch.notes || null,
  }).where(eq(payments.id, id)).returning();
  const after = snapshotOf(u);
  if (JSON.stringify(before) === JSON.stringify(after)) throw new Error("No cambiaste nada.");
  const reason = by.reason?.trim() || null;
  await ex.insert(paymentChanges).values({ paymentId: id, installmentId: p.installmentId, changedBy: by.staffId, action: "edited", before, after, reason });
  await audit(ex, by.staffId, "payment.edit", "payments", id, before, { ...after, reason });
  await afterCorrection(ex, p.installmentId);
  return u;
}

/** Deletes a payment recorded by hand (for one entered by mistake). A reason is required; the payment stays readable in the history. */
export async function deletePayment(ex: Executor, id: string, by: { staffId: string; reason: string }) {
  const reason = by.reason.trim();
  if (!reason) throw new Error("Escribe por qué borras el pago.");
  const p = await loadEditable(ex, id);
  const before = snapshotOf(p);
  await ex.insert(paymentChanges).values({ paymentId: id, installmentId: p.installmentId, changedBy: by.staffId, action: "deleted", before, after: null, reason });
  await ex.delete(payments).where(eq(payments.id, id));
  await audit(ex, by.staffId, "payment.delete", "payments", id, before, { reason });
  await afterCorrection(ex, p.installmentId);
}
