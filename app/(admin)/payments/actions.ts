"use server";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { back, friendlyError, isRedirect, str } from "@/lib/actions";
import { parseMoneyToCents } from "@/lib/format";
import { matchPayment, recordPayment, sendPaymentLink } from "@/lib/payments/service";
import { saveReceipt } from "@/lib/storage";
import { zonedDateTime } from "@/lib/time";
import { audit } from "@/lib/audit";
import { deletePayment, editPayment, MANUAL_METHODS, type ManualMethod } from "@/lib/payments/corrections";

export async function recordManualPayment(fd: FormData) {
  const staff = await requireStaff("payments.record");
  const ret = str(fd, "_return") || "/payments";
  try {
    const amountCents = parseMoneyToCents(str(fd, "amount"));
    if (!amountCents || amountCents <= 0) throw new Error("Escribe un monto válido");
    const f = fd.get("receipt");
    const receiptFile = f instanceof File && f.size > 0 ? await saveReceipt(f) : null;
    const method = (["cash", "terminal", "external_transfer", "other"].includes(str(fd, "method")) ? str(fd, "method") : "other") as "cash" | "terminal" | "external_transfer" | "other";
    await asStaff(staff.id, async (tx) => {
      const { payment } = await recordPayment(tx, {
        installmentId: str(fd, "installmentId") || null, method, amountCents,
        receivedAt: str(fd, "receivedOn") ? zonedDateTime(str(fd, "receivedOn"), "12:00") : new Date(),
        reference: str(fd, "reference") || null, receiptFile, recordedBy: staff.id,
      });
      await audit(tx, staff.id, "payment.manual", "payments", payment.id, null, { amountCents, method });
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret, { error: friendlyError(e) });
  }
  revalidatePath("/payments");
  back(ret, { ok: "Pago registrado" });
}

export async function resendPaymentLink(fd: FormData) {
  const staff = await requireStaff("payments.record");
  const ret = str(fd, "_return") || "/payments";
  try {
    await asStaff(staff.id, (tx) => sendPaymentLink(tx, str(fd, "installmentId")));
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret, { error: friendlyError(e) });
  }
  back(ret, { ok: "Enlace de pago reenviado" });
}

export async function matchUnmatched(fd: FormData) {
  const staff = await requireStaff("payments.record");
  try {
    await asStaff(staff.id, (tx) => matchPayment(tx, str(fd, "paymentId"), str(fd, "installmentId")));
  } catch (e) {
    if (isRedirect(e)) throw e;
    back("/payments?tab=unmatched", { error: friendlyError(e) });
  }
  back("/payments?tab=unmatched", { ok: "Pago asignado" });
}

/** Only paths inside the app (the forms send the page they are on). */
const returnTo = (fd: FormData) => { const r = str(fd, "_return"); return r.startsWith("/") && !r.startsWith("//") ? r : "/payments"; };

/** Corrects a payment recorded by hand; the old and new values go to the appointment's history. */
export async function editPaymentAction(fd: FormData) {
  const staff = await requireStaff("payments.record");
  const ret = returnTo(fd);
  try {
    const amountCents = parseMoneyToCents(str(fd, "amount"));
    if (!amountCents || amountCents <= 0) throw new Error("Escribe un monto válido");
    const method = str(fd, "method") as ManualMethod;
    if (!(MANUAL_METHODS as readonly string[]).includes(method)) throw new Error("Elige un método de pago");
    const on = str(fd, "receivedOn");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) throw new Error("Elige la fecha");
    await asStaff(staff.id, (tx) => editPayment(tx, str(fd, "paymentId"), {
      amountCents, method, receivedAt: zonedDateTime(on, "12:00"), reference: str(fd, "reference") || null, notes: str(fd, "notes") || null,
    }, { staffId: staff.id, reason: str(fd, "reason") || null }));
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret, { error: friendlyError(e) });
  }
  revalidatePath("/payments");
  back(ret, { ok: "Pago corregido" });
}

/** Deletes a payment recorded by hand (entered by mistake). Asks for a reason; it stays in the history. */
export async function deletePaymentAction(fd: FormData) {
  const staff = await requireStaff("payments.record");
  const ret = returnTo(fd);
  try {
    await asStaff(staff.id, (tx) => deletePayment(tx, str(fd, "paymentId"), { staffId: staff.id, reason: str(fd, "reason") }));
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret, { error: friendlyError(e) });
  }
  revalidatePath("/payments");
  back(ret, { ok: "Pago borrado" });
}
