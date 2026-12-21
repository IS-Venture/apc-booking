/** Installments and payments: creation, recording, status, side effects. */
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import type { Executor } from "../db";
import { appointments, artists, bridalBookings, bridalInquiries, clients, paymentInstallments, payments, quotes, services, type PaymentMethod } from "@/db/schema";
import { installmentStatus, serviceDeposit, type PlannedInstallment } from "./schedule";
import { appointmentBalance } from "./balance";
import { todayLocal } from "../time";
import { appUrl } from "../actions-shared";
import { money, fmtFor } from "../format";
import { alertStaff } from "../notifications/email";
import { noticeLocale, notifyClient } from "../notifications/notify";
import { getSettings } from "../settings";
import { asLocale, pick, withLang, type Locale } from "../i18n";
import { installmentLabel } from "./labels";
import { messages, fmt } from "@/messages/public";

export const payUrl = (token: string, locale: Locale = "es") => withLang(appUrl(`/pay/${token}`), locale);
export const manageUrl = (token: string, locale: Locale = "es") => withLang(appUrl(`/manage/${token}`), locale);
export const bookingUrl = (locale: Locale = "es") => withLang(appUrl("/reservar"), locale);

export async function createInstallments(ex: Executor, owner: { type: "bridal_booking" | "appointment" | "quote"; id: string; clientId: string | null; currency?: string }, planned: PlannedInstallment[]) {
  if (!planned.length) return [];
  return ex.insert(paymentInstallments).values(planned.map((p) => ({
    ownerType: owner.type, ownerId: owner.id, clientId: owner.clientId, kind: p.kind, labelEs: p.labelEs,
    amountCents: p.amountCents, dueDate: p.dueDate, currency: owner.currency ?? "MXN",
  }))).returning();
}

export async function installmentsFor(ex: Executor, ownerType: string, ownerId: string) {
  return ex.select().from(paymentInstallments)
    .where(and(eq(paymentInstallments.ownerType, ownerType as "quote"), eq(paymentInstallments.ownerId, ownerId)))
    .orderBy(asc(paymentInstallments.dueDate), asc(paymentInstallments.createdAt));
}

export async function sendPaymentLink(ex: Executor, installmentId: string) {
  const [i] = await ex.select().from(paymentInstallments).where(eq(paymentInstallments.id, installmentId));
  if (!i?.clientId) return;
  const [c] = await ex.select().from(clients).where(eq(clients.id, i.clientId));
  const lang = await noticeLocale(ex, "payment_link", asLocale(c?.language));
  await notifyClient(ex, "payment_link", c, {
    name: c?.fullName, label: installmentLabel(i, lang), amount: money(i.amountCents - i.paidCents, i.currency), pay_url: payUrl(i.publicToken, lang), due_date: fmtFor(i.dueDate, "short", lang),
  }, lang);
}

/** Deposit installment for a social appointment, from the service's deposit rule (or a given amount). */
export async function requestAppointmentDeposit(ex: Executor, appointmentId: string, opts: { send?: boolean; amountCents?: number } = {}) {
  const [a] = await ex.select().from(appointments).where(eq(appointments.id, appointmentId));
  if (!a) throw new Error("Cita no encontrada");
  const existing = (await installmentsFor(ex, "appointment", a.id)).find((i) => i.kind === "deposit" && i.status !== "void");
  if (existing) {
    if (opts.send) await sendPaymentLink(ex, existing.id);
    return existing;
  }
  let amount = opts.amountCents ?? 0;
  if (!amount && a.serviceId) {
    const [svc] = await ex.select().from(services).where(eq(services.id, a.serviceId));
    amount = serviceDeposit(a.priceCents ?? svc.priceCents, svc.depositType, svc.depositType === "fixed" ? svc.depositValue * 100 : svc.depositValue);
  }
  if (!amount || amount <= 0) throw new Error("Este servicio no tiene anticipo configurado; escribe un monto.");
  const [inst] = await createInstallments(ex, { type: "appointment", id: a.id, clientId: a.clientId, currency: a.currency }, [
    { kind: "deposit", labelEs: "Anticipo de cita", amountCents: amount, dueDate: todayLocal() },
  ]);
  if (opts.send) await sendPaymentLink(ex, inst.id);
  return inst;
}

/** How the rest of a social appointment was paid at the end of the service. */
export const BALANCE_COLLECTION = ["cash", "terminal", "link", "later"] as const;
export type BalanceCollection = (typeof BALANCE_COLLECTION)[number];

/**
 * End of a social appointment: what is left of its price is recorded as paid in cash or on the
 * studio's card terminal, or put in a payment link; "later" leaves it owed, so the calendar keeps
 * the appointment flagged ("due") until someone collects it.
 * The installments still open are closed first (unpaid ones voided, part-paid ones closed at what
 * was paid), so the whole remainder sits in one balance installment and no older link stays payable.
 * `amountCents` defaults to what is due; for an appointment without a price it becomes the price
 * (on top of anything already paid).
 */
export async function collectAppointmentBalance(ex: Executor, appointmentId: string, opts: {
  how: BalanceCollection; amountCents?: number | null; reference?: string | null; recordedBy?: string | null; send?: boolean;
}) {
  const [a] = await ex.select().from(appointments).where(eq(appointments.id, appointmentId));
  if (!a) throw new Error("Cita no encontrada");
  if (a.bridalBookingId) throw new Error("Las citas de boda se cobran con los pagos de la boda.");
  const inst = await installmentsFor(ex, "appointment", a.id);
  const { paidCents, dueCents } = appointmentBalance(a.priceCents, inst);
  if (opts.amountCents != null && opts.amountCents < 0) throw new Error("Escribe un monto válido");
  if (a.priceCents === null && opts.amountCents) {
    await ex.update(appointments).set({ priceCents: paidCents + opts.amountCents }).where(eq(appointments.id, a.id));
  }
  if (opts.how === "later") return { installment: null, amountCents: 0 };
  const amount = opts.amountCents ?? dueCents;
  if (!amount) throw new Error("No hay saldo por cobrar; escribe un monto.");

  for (const i of inst) {
    if (i.status === "void" || i.status === "paid") continue;
    await ex.update(paymentInstallments)
      .set(i.paidCents > 0 ? { amountCents: i.paidCents, status: "paid" } : { status: "void" })
      .where(eq(paymentInstallments.id, i.id));
  }
  const [balance] = await createInstallments(ex, { type: "appointment", id: a.id, clientId: a.clientId, currency: a.currency }, [
    { kind: "balance", labelEs: messages("es").pay.kindBalance, amountCents: amount, dueDate: todayLocal() },
  ]);
  if (opts.how === "link") {
    if (opts.send) await sendPaymentLink(ex, balance.id);
    return { installment: balance, amountCents: amount };
  }
  await recordPayment(ex, {
    installmentId: balance.id, method: opts.how, amountCents: amount, currency: a.currency,
    reference: opts.reference ?? null, recordedBy: opts.recordedBy ?? null,
  });
  return { installment: balance, amountCents: amount };
}

export type RecordPaymentInput = {
  installmentId: string | null; clientId?: string | null; method: PaymentMethod;
  amountCents: number; currency?: string; receivedAt?: Date; stripePaymentIntentId?: string | null; stripeChargeId?: string | null;
  reference?: string | null; receiptFile?: string | null; notes?: string | null; recordedBy?: string | null;
};

/**
 * Records money received. Stripe payments are keyed by PaymentIntent, so a
 * repeated or partial-then-full notification updates one row (idempotent).
 */
export async function recordPayment(ex: Executor, p: RecordPaymentInput) {
  let clientId = p.clientId ?? null;
  if (p.installmentId && !clientId) {
    const [i] = await ex.select({ clientId: paymentInstallments.clientId }).from(paymentInstallments).where(eq(paymentInstallments.id, p.installmentId));
    clientId = i?.clientId ?? null;
  }
  const values = {
    installmentId: p.installmentId, clientId, method: p.method, amountCents: p.amountCents, currency: p.currency ?? "MXN",
    receivedAt: p.receivedAt ?? new Date(), stripePaymentIntentId: p.stripePaymentIntentId ?? null, stripeChargeId: p.stripeChargeId ?? null,
    reference: p.reference ?? null, receiptFile: p.receiptFile ?? null, notes: p.notes ?? null, recordedBy: p.recordedBy ?? null,
  };
  let row;
  if (p.stripePaymentIntentId) {
    const [existing] = await ex.select().from(payments).where(eq(payments.stripePaymentIntentId, p.stripePaymentIntentId));
    if (existing) {
      if (existing.amountCents >= p.amountCents) return { payment: existing, changed: false };
      [row] = await ex.update(payments).set({ amountCents: p.amountCents, method: p.method, stripeChargeId: p.stripeChargeId ?? existing.stripeChargeId }).where(eq(payments.id, existing.id)).returning();
    } else [row] = await ex.insert(payments).values(values).returning();
  } else [row] = await ex.insert(payments).values(values).returning();
  if (p.installmentId) await afterInstallmentChange(ex, p.installmentId, row.amountCents);
  return { payment: row, changed: true };
}

export async function recomputeInstallment(ex: Executor, id: string, today = todayLocal()) {
  const [i] = await ex.select().from(paymentInstallments).where(eq(paymentInstallments.id, id));
  if (!i) return null;
  const [{ paid }] = await ex.select({ paid: sql<number>`coalesce(sum(${payments.amountCents}), 0)::int` }).from(payments).where(eq(payments.installmentId, id));
  const status = installmentStatus({ amountCents: i.amountCents, paidCents: paid, dueDate: i.dueDate, today, void: i.status === "void" });
  const [u] = await ex.update(paymentInstallments).set({ paidCents: paid, status }).where(eq(paymentInstallments.id, id)).returning();
  return { before: i, after: u };
}

async function afterInstallmentChange(ex: Executor, installmentId: string, lastAmount: number) {
  const r = await recomputeInstallment(ex, installmentId);
  if (!r) return;
  const { before, after } = r;
  const [c] = after.clientId ? await ex.select().from(clients).where(eq(clients.id, after.clientId)) : [];
  const lang = await noticeLocale(ex, "payment_received", asLocale(c?.language));
  const pm = messages(lang).pay;
  let extra = after.status === "paid" ? "" : fmt(pm.remainingOfThis, { amount: money(after.amountCents - after.paidCents, after.currency) });

  if (after.ownerType === "appointment" && after.kind === "deposit" && after.paidCents > 0 && before.paidCents === 0) {
    const [a] = await ex.update(appointments).set({ status: "confirmed", holdExpiresAt: null })
      .where(and(eq(appointments.id, after.ownerId), inArray(appointments.status, ["held", "confirmed"]))).returning();
    if (a) await sendAppointmentConfirmation(ex, a.id);
    else extra = `${extra} ${pm.holdExpiredPaid}`.trim();
    if (!a) await alertStaff("Pago recibido para una cita vencida", `${c?.fullName ?? "Clienta"} pagó ${money(lastAmount)} pero su apartado ya había vencido. Revisa Pagos.`);
  }
  if (after.ownerType === "quote" && after.kind === "deposit" && after.paidCents > 0 && before.paidCents === 0) {
    const { confirmBridalDeposit } = await import("../bridal/booking");
    await confirmBridalDeposit(ex, after.ownerId);
  }
  if (after.ownerType === "bridal_booking") await refreshBookingPaymentState(ex, after.ownerId);

  if (after.paidCents > before.paidCents) {
    await notifyClient(ex, "payment_received", c, { name: c?.fullName, amount: money(after.paidCents - before.paidCents, after.currency), label: installmentLabel(after, lang), extra }, lang);
    await alertStaff("Pago recibido", `${c?.fullName ?? "Clienta"}: ${money(after.paidCents - before.paidCents, after.currency)} (${after.labelEs ?? after.kind}).`);
  }
}

export async function refreshBookingPaymentState(ex: Executor, bookingId: string) {
  const list = (await installmentsFor(ex, "bridal_booking", bookingId)).filter((i) => i.status !== "void");
  if (!list.length) return;
  const allPaid = list.every((i) => i.status === "paid");
  const [b] = await ex.select().from(bridalBookings).where(eq(bridalBookings.id, bookingId));
  if (!b) return;
  if (allPaid) {
    await ex.update(bridalBookings).set({ status: "paid_in_full" }).where(and(eq(bridalBookings.id, bookingId), eq(bridalBookings.status, "confirmed")));
    await ex.update(bridalInquiries).set({ stage: "paid_in_full" }).where(and(eq(bridalInquiries.id, b.inquiryId), ne(bridalInquiries.stage, "wedding_done")));
  } else {
    await ex.update(bridalInquiries).set({ stage: "balance_due" }).where(and(eq(bridalInquiries.id, b.inquiryId), inArray(bridalInquiries.stage, ["deposit_paid", "accepted"])));
  }
}

export async function sendAppointmentConfirmation(ex: Executor, appointmentId: string, template = "appointment_confirmation", extra: (lang: Locale) => Record<string, string> = () => ({})) {
  const [row] = await ex.select({ a: appointments, c: clients, s: services, artist: artists.name })
    .from(appointments).leftJoin(clients, eq(clients.id, appointments.clientId)).leftJoin(services, eq(services.id, appointments.serviceId)).leftJoin(artists, eq(artists.id, appointments.artistId))
    .where(eq(appointments.id, appointmentId));
  if (!row) return null;
  const s = await getSettings(ex);
  const lang = await noticeLocale(ex, template, asLocale(row.c?.language));
  return notifyClient(ex, template, row.c, {
    name: row.c?.fullName, service: row.s ? pick(lang, row.s.nameEs, row.s.nameEn) : messages(lang).pay.appointment, artist: row.artist,
    date: fmtFor(row.a.startsAt, "dayMonth", lang), time: fmtFor(row.a.startsAt, "time", lang),
    address: row.a.address ?? s["studio.address"], manage_url: manageUrl(row.a.manageToken, lang),
    policy: pick(lang, s["booking.cancellation_policy_es"], s["booking.cancellation_policy_en"]), booking_url: bookingUrl(lang),
    ...extra(lang),
  }, lang);
}

/** Tells the client her appointment moved (only when staff tick "Avisar a la clienta"). */
export async function sendRescheduleNotice(ex: Executor, appointmentId: string, oldStartsAt: Date) {
  return sendAppointmentConfirmation(ex, appointmentId, "appointment_rescheduled", (lang) => ({
    old_date: fmtFor(oldStartsAt, "dayMonth", lang), old_time: fmtFor(oldStartsAt, "time", lang),
  }));
}

/** Unmatched payment (transfer to the studio's own account) assigned to an installment later. */
export async function matchPayment(ex: Executor, paymentId: string, installmentId: string) {
  const [p] = await ex.update(payments).set({ installmentId }).where(eq(payments.id, paymentId)).returning();
  if (!p) throw new Error("Pago no encontrado");
  await afterInstallmentChange(ex, installmentId, p.amountCents);
}

export async function quoteOfInstallment(ex: Executor, installmentId: string) {
  const [i] = await ex.select().from(paymentInstallments).where(eq(paymentInstallments.id, installmentId));
  if (!i || i.ownerType !== "quote") return null;
  const [q] = await ex.select().from(quotes).where(eq(quotes.id, i.ownerId));
  return q ?? null;
}
