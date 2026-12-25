"use server";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { paymentInstallments } from "@/db/schema";
import { createCheckout, stripeConfigured } from "@/lib/payments/stripe";
import { dueOn, paidTogether, recordPaymentTogether } from "@/lib/payments/service";
import { quoteClosed } from "@/lib/bridal/interest";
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
    if (!i || (i.ownerType === "quote" && (await quoteClosed(tx, i.ownerId)))) return;
    const list = await paidTogether(tx, i);
    const amount = dueOn(list);
    if (amount > 0) await recordPaymentTogether(tx, list.map((x) => x.id), { method, amountCents: amount, stripePaymentIntentId: `pi_mock_${i.id.slice(0, 8)}_${i.paidCents}` });
  });
  redirect(withLang(`/pay/${token}?status=success`, lang));
}
