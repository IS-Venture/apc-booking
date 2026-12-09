import "server-only";
import Stripe from "stripe";
import { eq } from "drizzle-orm";
import type { Executor } from "../db";
import { appointments, bridalBookings, clients, paymentInstallments, quotes, bridalInquiries } from "@/db/schema";
import { getSettings } from "../settings";
import { appUrl } from "../actions-shared";
import { fmtFor } from "../format";
import { withLang, type Locale } from "../i18n";
import { messages, fmt } from "@/messages/public";
import { installmentLabel } from "./labels";

let client: Stripe | null | undefined;
export function stripe(): Stripe | null {
  if (client === undefined) client = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;
  return client;
}
export const stripeConfigured = () => !!process.env.STRIPE_SECRET_KEY;

/** What an installment is for, in words the client recognises. */
export async function installmentContext(ex: Executor, i: typeof paymentInstallments.$inferSelect, locale: Locale = "es") {
  const m = messages(locale).pay;
  if (i.ownerType === "appointment") {
    const [a] = await ex.select().from(appointments).where(eq(appointments.id, i.ownerId));
    const holdGone = !!a && (a.status === "cancelled" || (a.status === "held" && !!a.holdExpiresAt && +a.holdExpiresAt < Date.now()));
    return { title: fmt(m.appointmentOn, { date: a ? `${fmtFor(a.startsAt, "dayMonth", locale)}, ${fmtFor(a.startsAt, "time", locale)}` : "" }), appointment: a ?? null, weddingDate: null as string | null, holdGone };
  }
  let date: string | null = null;
  if (i.ownerType === "bridal_booking") date = (await ex.select({ d: bridalBookings.weddingDate }).from(bridalBookings).where(eq(bridalBookings.id, i.ownerId)))[0]?.d ?? null;
  if (i.ownerType === "quote") date = (await ex.select({ d: bridalInquiries.weddingDate }).from(quotes).innerJoin(bridalInquiries, eq(bridalInquiries.id, quotes.inquiryId)).where(eq(quotes.id, i.ownerId)))[0]?.d ?? null;
  return { title: date ? fmt(m.weddingOn, { date: fmtFor(date, "short", locale) }) : m.wedding, appointment: null, weddingDate: date, holdGone: false };
}

async function ensureCustomer(ex: Executor, s: Stripe, clientId: string | null): Promise<string | undefined> {
  if (!clientId) return undefined;
  const [c] = await ex.select().from(clients).where(eq(clients.id, clientId));
  if (!c) return undefined;
  if (c.stripeCustomerId) return c.stripeCustomerId;
  // Only what Stripe needs to show instructions and receipts.
  const cus = await s.customers.create({ name: c.fullName, email: c.email ?? undefined, phone: c.phoneE164 ?? undefined, metadata: { client_id: c.id } });
  await ex.update(clients).set({ stripeCustomerId: cus.id }).where(eq(clients.id, c.id));
  return cus.id;
}

/** Creates a Stripe Checkout session for what is still due on the installment. */
/** `locale` is the language of the visitor on the pay page; Checkout opens in it. */
export async function createCheckout(ex: Executor, token: string, locale: Locale = "es"): Promise<string> {
  const s = stripe();
  if (!s) throw new Error("Stripe no está configurado");
  const [i] = await ex.select().from(paymentInstallments).where(eq(paymentInstallments.publicToken, token));
  if (!i || i.status === "void") throw new Error("Pago no encontrado");
  const due = i.amountCents - i.paidCents;
  if (due <= 0) throw new Error("Este pago ya está cubierto");
  const settings = await getSettings(ex);
  const ctx = await installmentContext(ex, i, locale);
  const product = `${installmentLabel(i, locale)} · ${ctx.title}`;
  const isHold = ctx.appointment?.status === "held";
  const allowSpei = settings["payments.allow_spei"] && !isHold; // a hold expires in minutes; transfers can take longer
  const customer = await ensureCustomer(ex, s, i.clientId);
  const methods: Stripe.Checkout.SessionCreateParams.AllowedPaymentMethodType[] = ["card"];
  if (allowSpei && customer) methods.push("customer_balance");
  const session = await s.checkout.sessions.create({
    mode: "payment",
    customer,
    client_reference_id: i.id,
    locale: locale === "en" ? "en" : "es-419",
    // Filter on the methods enabled in the Stripe Dashboard (card + bank transfer must be turned on there).
    allowed_payment_method_types: methods,
    line_items: [{ quantity: 1, price_data: { currency: i.currency.toLowerCase(), unit_amount: due, product_data: { name: product } } }],
    payment_method_options: {
      card: settings["payments.allow_msi"] && i.currency === "MXN" && due >= 30_000 ? { installments: { enabled: true } } : undefined,
      customer_balance: methods.includes("customer_balance") ? { funding_type: "bank_transfer", bank_transfer: { type: "mx_bank_transfer" } } : undefined,
    },
    // A hold closes the payment page when it ends (Stripe's minimum is 30 minutes). A payment that still
    // lands after the hold expired is recorded and staff get an alert to rebook (see afterInstallmentChange).
    expires_at: isHold && ctx.appointment?.holdExpiresAt ? Math.floor(Math.max(+ctx.appointment.holdExpiresAt, Date.now() + 31 * 60_000) / 1000) : undefined,
    metadata: { installment_id: i.id },
    payment_intent_data: { metadata: { installment_id: i.id }, description: product },
    success_url: withLang(appUrl(`/pay/${token}?status=success`), locale),
    cancel_url: withLang(appUrl(`/pay/${token}?status=cancel`), locale),
  }, { idempotencyKey: `checkout_${i.id}_${due}_${locale}_${Math.floor(Date.now() / 600_000)}` });
  await ex.update(paymentInstallments).set({ stripeCheckoutId: session.id }).where(eq(paymentInstallments.id, i.id));
  if (!session.url) throw new Error("Stripe no devolvió la página de pago");
  return session.url;
}
