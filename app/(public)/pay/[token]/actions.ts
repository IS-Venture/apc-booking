"use server";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { paymentInstallments } from "@/db/schema";
import { createCheckout, stripeConfigured } from "@/lib/payments/stripe";
import { recordPayment } from "@/lib/payments/service";
import { asLocale, withLang } from "@/lib/i18n";

export async function startCheckout(fd: FormData) {
  const token = String(fd.get("token") ?? "");
  if (!/^[a-f0-9]{32,}$/.test(token)) redirect("/");
  const lang = asLocale(fd.get("lang"));
  let url = "";
  try {
    url = await db.transaction((tx) => createCheckout(tx, token, lang));
  } catch (e) {
    console.error("checkout failed", (e as Error).message);
    redirect(withLang(`/pay/${token}?status=error`, lang));
  }
  redirect(url);
}

/** Test mode only (no Stripe key): pretend the client paid by card or SPEI. */
export async function simulatePayment(fd: FormData) {
  const token = String(fd.get("token") ?? "");
  if (stripeConfigured() || process.env.NODE_ENV === "production") redirect(`/pay/${token}`);
  const lang = asLocale(fd.get("lang"));
  const method = fd.get("method") === "spei" ? "spei" : "card";
  await db.transaction(async (tx) => {
    const [i] = await tx.select().from(paymentInstallments).where(eq(paymentInstallments.publicToken, token));
    if (!i) return;
    const amount = Math.max(0, i.amountCents - i.paidCents);
    if (amount > 0) await recordPayment(tx, { installmentId: i.id, method, amountCents: amount, stripePaymentIntentId: `pi_mock_${i.id.slice(0, 8)}_${i.paidCents}` });
  });
  redirect(withLang(`/pay/${token}?status=success`, lang));
}
