import "server-only";
import Stripe from "stripe";
import { eq, inArray } from "drizzle-orm";
import type { Executor } from "../db";
import { appointments, bridalBookings, clients, paymentInstallments, quotes, bridalInquiries } from "@/db/schema";
import { getSettings } from "../settings";
import { appUrl } from "../actions-shared";
import { fmtFor } from "../format";
import { withLang, type Locale } from "../i18n";
import { messages, fmt } from "@/messages/public";
import { installmentLabel } from "./labels";
import { dueOn, paidTogether } from "./service";
import { quoteClosed, type QuoteClosed } from "../bridal/interest";
import { bookedParts } from "../booking/group";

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
    return { title: fmt(m.appointmentOn, { date: a ? `${fmtFor(a.startsAt, "dayMonth", locale)}, ${fmtFor(a.startsAt, "time", locale)}` : "" }), appointment: a ?? null, weddingDate: null as string | null, holdGone, closed: null as QuoteClosed | null };
  }
  let date: string | null = null;
  if (i.ownerType === "bridal_booking") date = (await ex.select({ d: bridalBookings.weddingDate }).from(bridalBookings).where(eq(bridalBookings.id, i.ownerId)))[0]?.d ?? null;
  if (i.ownerType === "quote") date = (await ex.select({ d: bridalInquiries.weddingDate }).from(quotes).innerJoin(bridalInquiries, eq(bridalInquiries.id, quotes.inquiryId)).where(eq(quotes.id, i.ownerId)))[0]?.d ?? null;
  return { title: date ? fmt(m.weddingOn, { date: fmtFor(date, "short", locale) }) : m.wedding, appointment: null, weddingDate: date, holdGone: false, closed: i.ownerType === "quote" ? await quoteClosed(ex, i.ownerId) : null };
}

export type PayLine = { name: string; artist: string; startsAt: Date; amountCents: number };

/** What each deposit paid together is for, with what is still due on it. */
export async function payLines(ex: Executor, list: (typeof paymentInstallments.$inferSelect)[], locale: Locale): Promise<PayLine[]> {
  const appts = await ex.select().from(appointments).where(inArray(appointments.id, list.map((i) => i.ownerId)));
  const parts = await bookedParts(ex, appts, locale);
  return list.flatMap((i) => {
    const p = parts.find((x) => x.appointment.id === i.ownerId);
    return p ? [{ name: p.service, artist: p.artist, startsAt: p.appointment.startsAt, amountCents: Math.max(0, i.amountCents - i.paidCents) }] : [];
  });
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
  // deposits of appointments booked together are paid in one checkout, one line each
  const list = (await paidTogether(ex, i)).filter((x) => x.amountCents > x.paidCents);
  const due = dueOn(list);
  if (due <= 0) throw new Error("Este pago ya está cubierto");
  const settings = await getSettings(ex);
  const ctx = await installmentContext(ex, list[0], locale);
  // the date went to another bride (or the quote expired) since she got the link: never charge her for it
  if (ctx.closed) throw new Error(`Cotización cerrada: ${ctx.closed}`);
  const product = `${installmentLabel(i, locale)} · ${ctx.title}`;
  const lines = list.length > 1 ? await payLines(ex, list, locale) : [{ name: product, amountCents: due }];
  const metadata: Record<string, string> = { installment_id: list[0].id, ...(list.length > 1 && { installment_ids: list.map((x) => x.id).join(",") }) };
  const isHold = ctx.appointment?.status === "held";
  const allowSpei = settings["payments.allow_spei"] && !isHold; // a hold expires in minutes; transfers can take longer
  const customer = await ensureCustomer(ex, s, i.clientId);
  const methods: Stripe.Checkout.SessionCreateParams.AllowedPaymentMethodType[] = ["card"];
  if (allowSpei && customer) methods.push("customer_balance");
  const window10 = Math.floor(Date.now() / 600_000); // same key and same page within ten minutes
  const session = await s.checkout.sessions.create({
    mode: "payment",
    customer,
    client_reference_id: i.id,
    locale: locale === "en" ? "en" : "es-419",
    // Filter on the methods enabled in the Stripe Dashboard (card + bank transfer must be turned on there).
    allowed_payment_method_types: methods,
    line_items: lines.map((l) => ({ quantity: 1, price_data: { currency: i.currency.toLowerCase(), unit_amount: l.amountCents, product_data: { name: list.length > 1 ? `${product} · ${l.name}` : l.name } } })),
    payment_method_options: {
      card: settings["payments.allow_msi"] && i.currency === "MXN" && due >= 30_000 ? { installments: { enabled: true } } : undefined,
      customer_balance: methods.includes("customer_balance") ? { funding_type: "bank_transfer", bank_transfer: { type: "mx_bank_transfer" } } : undefined,
    },
    // A hold closes the payment page when it ends (Stripe's minimum is 30 minutes). A payment that still
    // lands after the hold expired is recorded and staff get an alert to rebook (see afterInstallmentChange).
    // A bride's deposit does not hold her date, so her page also closes soon: a tab left open for hours
    // could otherwise charge her for a date another bride has booked. Her link opens a new one while it is free.
    expires_at: isHold && ctx.appointment?.holdExpiresAt ? Math.floor(Math.max(+ctx.appointment.holdExpiresAt, Date.now() + 31 * 60_000) / 1000)
      : i.ownerType === "quote" ? (window10 + 1) * 600 + 31 * 60 : undefined,
    metadata,
    payment_intent_data: { metadata, description: product },
    success_url: withLang(appUrl(`/pay/${token}?status=success`), locale),
    cancel_url: withLang(appUrl(`/pay/${token}?status=cancel`), locale),
  }, { idempotencyKey: `checkout_${i.id}_${due}_${locale}_${window10}` });
  await ex.update(paymentInstallments).set({ stripeCheckoutId: session.id }).where(inArray(paymentInstallments.id, list.map((x) => x.id)));
  if (!session.url) throw new Error("Stripe no devolvió la página de pago");
  return session.url;
}
