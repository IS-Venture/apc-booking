/** Installments and payments: creation, recording, status, side effects. */
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import type { Executor } from "../db";
import { appointments, bridalBookings, bridalInquiries, clients, paymentInstallments, payments, quotes, services, type PaymentMethod } from "@/db/schema";
import { installmentStatus, serviceDeposit, splitPayment, type PlannedInstallment } from "./schedule";
import { appointmentBalance } from "./balance";
import { localDate, todayLocal } from "../time";
import { appUrl } from "../actions-shared";
import { money, fmtFor } from "../format";
import { alertStaff } from "../notifications/email";
import { noticeLocale, notifyClient } from "../notifications/notify";
import { getSettings } from "../settings";
import { asLocale, pick, withLang, type Locale } from "../i18n";
import { installmentLabel } from "./labels";
import { messages, fmt } from "@/messages/public";
import { bookedParts, liveBooking, partsText } from "../booking/group";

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

export type Installment = typeof paymentInstallments.$inferSelect;

/**
 * The installments one payment link covers: the deposits of appointments booked online together
 * (makeup + hair) are paid in one go, in time order; any other installment is paid on its own.
 */
export async function paidTogether(ex: Executor, i: Installment): Promise<Installment[]> {
  if (i.ownerType !== "appointment" || i.kind !== "deposit") return [i];
  const [a] = await ex.select().from(appointments).where(eq(appointments.id, i.ownerId));
  if (!a?.bookingGroupId) return [i];
  const rows = await ex.select({ i: paymentInstallments }).from(paymentInstallments)
    .innerJoin(appointments, eq(appointments.id, paymentInstallments.ownerId))
    .where(and(eq(paymentInstallments.ownerType, "appointment"), eq(paymentInstallments.kind, "deposit"), ne(paymentInstallments.status, "void"),
      eq(appointments.bookingGroupId, a.bookingGroupId), inArray(appointments.status, ["held", "confirmed"])))
    .orderBy(asc(appointments.startsAt), asc(appointments.id));
  return rows.length ? rows.map((r) => r.i) : [i];
}

/** The deposits asked for on these appointments, in the order they were created. */
export async function depositsOf(ex: Executor, appointmentIds: string[]): Promise<Installment[]> {
  return ex.select().from(paymentInstallments)
    .where(and(eq(paymentInstallments.ownerType, "appointment"), inArray(paymentInstallments.ownerId, appointmentIds), eq(paymentInstallments.kind, "deposit"), ne(paymentInstallments.status, "void")))
    .orderBy(asc(paymentInstallments.createdAt));
}

/** What is still owed on installments paid together. */
export const dueOn = (list: Installment[]) => list.reduce((s, i) => s + Math.max(0, i.amountCents - i.paidCents), 0);

export async function sendPaymentLink(ex: Executor, installmentId: string) {
  const [i] = await ex.select().from(paymentInstallments).where(eq(paymentInstallments.id, installmentId));
  if (!i?.clientId) return;
  const [c] = await ex.select().from(clients).where(eq(clients.id, i.clientId));
  const lang = await noticeLocale(ex, "payment_link", asLocale(c?.language));
  await notifyClient(ex, "payment_link", c, {
    name: c?.fullName, label: installmentLabel(i, lang), amount: money(dueOn(await paidTogether(ex, i)), i.currency), pay_url: payUrl(i.publicToken, lang), due_date: fmtFor(i.dueDate, "short", lang),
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

/**
 * A deposit received before the appointment was entered in the app (copied from a paper agenda): the installment
 * is created already paid. Unlike recordPayment it sends nothing: the client paid a while ago.
 */
export async function recordPastDeposit(ex: Executor, appointmentId: string, p: { amountCents: number; method: PaymentMethod; receivedAt: Date; recordedBy: string }) {
  const [a] = await ex.select().from(appointments).where(eq(appointments.id, appointmentId));
  if (!a) throw new Error("Cita no encontrada");
  const [inst] = await createInstallments(ex, { type: "appointment", id: a.id, clientId: a.clientId, currency: a.currency }, [
    { kind: "deposit", labelEs: "Anticipo de cita", amountCents: p.amountCents, dueDate: localDate(p.receivedAt) },
  ]);
  const [payment] = await ex.insert(payments).values({
    installmentId: inst.id, clientId: a.clientId, method: p.method, amountCents: p.amountCents, currency: a.currency, receivedAt: p.receivedAt, recordedBy: p.recordedBy,
  }).returning();
  await recomputeInstallment(ex, inst.id);
  return payment;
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
  if (p.installmentId) await afterPayment(ex, [p.installmentId], row.amountCents);
  return { payment: row, changed: true };
}

/**
 * One payment for several installments (see paidTogether): a payments row on each, so every
 * appointment keeps its own balance, and one receipt. Idempotent like recordPayment.
 */
export async function recordPaymentTogether(ex: Executor, installmentIds: string[], p: Omit<RecordPaymentInput, "installmentId">): Promise<{ changed: boolean }> {
  if (installmentIds.length === 1) return recordPayment(ex, { ...p, installmentId: installmentIds[0] });
  const found = await ex.select().from(paymentInstallments).where(inArray(paymentInstallments.id, installmentIds));
  const list = installmentIds.map((id) => found.find((i) => i.id === id)).filter((i): i is Installment => !!i);
  if (!list.length) throw new Error("Pago no encontrado");
  const pi = p.stripePaymentIntentId ?? null;
  const before = pi ? await ex.select().from(payments).where(eq(payments.stripePaymentIntentId, pi)) : [];
  const amount = p.amountCents - before.reduce((s, x) => s + x.amountCents, 0);
  if (amount <= 0) return { changed: false };
  const parts = splitPayment(amount, list.map((i) => i.amountCents - i.paidCents));
  const touched: string[] = [];
  for (const [n, i] of list.entries()) {
    if (!parts[n]) continue;
    touched.push(i.id);
    const same = before.find((x) => x.installmentId === i.id);
    if (same) await ex.update(payments).set({ amountCents: same.amountCents + parts[n], method: p.method, stripeChargeId: p.stripeChargeId ?? same.stripeChargeId }).where(eq(payments.id, same.id));
    else await ex.insert(payments).values({
      installmentId: i.id, clientId: p.clientId ?? i.clientId, method: p.method, amountCents: parts[n], currency: p.currency ?? i.currency,
      receivedAt: p.receivedAt ?? new Date(), stripePaymentIntentId: pi, stripeChargeId: p.stripeChargeId ?? null,
      reference: p.reference ?? null, receiptFile: p.receiptFile ?? null, notes: p.notes ?? null, recordedBy: p.recordedBy ?? null,
    });
  }
  await afterPayment(ex, touched, amount);
  return { changed: true };
}

export async function recomputeInstallment(ex: Executor, id: string, today = todayLocal()) {
  const [i] = await ex.select().from(paymentInstallments).where(eq(paymentInstallments.id, id));
  if (!i) return null;
  const [{ paid }] = await ex.select({ paid: sql<number>`coalesce(sum(${payments.amountCents}), 0)::int` }).from(payments).where(eq(payments.installmentId, id));
  const status = installmentStatus({ amountCents: i.amountCents, paidCents: paid, dueDate: i.dueDate, today, void: i.status === "void" });
  const [u] = await ex.update(paymentInstallments).set({ paidCents: paid, status }).where(eq(paymentInstallments.id, id)).returning();
  return { before: i, after: u };
}

/** After money reached these installments (several when they were paid together): statuses, what the payment confirms, and one receipt. */
async function afterPayment(ex: Executor, installmentIds: string[], lastAmount: number) {
  const changes: { before: Installment; after: Installment }[] = [];
  for (const id of installmentIds) {
    const r = await recomputeInstallment(ex, id);
    if (r) changes.push(r);
  }
  if (!changes.length) return;
  const { after } = changes[0];
  const [c] = after.clientId ? await ex.select().from(clients).where(eq(clients.id, after.clientId)) : [];
  const lang = await noticeLocale(ex, "payment_received", asLocale(c?.language));
  const pm = messages(lang).pay;
  const remaining = dueOn(changes.map((x) => x.after));
  let extra = remaining <= 0 ? "" : fmt(pm.remainingOfThis, { amount: money(remaining, after.currency) });

  const firstMoney = changes.filter((x) => x.after.kind === "deposit" && x.after.paidCents > 0 && x.before.paidCents === 0).map((x) => x.after);
  const deposits = firstMoney.filter((i) => i.ownerType === "appointment").map((i) => i.ownerId);
  if (deposits.length && !(await confirmPaidAppointments(ex, deposits))) {
    extra = `${extra} ${pm.holdExpiredPaid}`.trim();
    await alertStaff("Pago recibido para una cita vencida", `${c?.fullName ?? "Clienta"} pagó ${money(lastAmount)} pero su apartado ya había vencido. Revisa Pagos.`);
  }
  for (const i of firstMoney.filter((x) => x.ownerType === "quote")) {
    const { confirmBridalDeposit } = await import("../bridal/booking");
    await confirmBridalDeposit(ex, i.ownerId);
  }
  for (const x of changes) if (x.after.ownerType === "bridal_booking") await refreshBookingPaymentState(ex, x.after.ownerId);

  const received = changes.reduce((s, x) => s + x.after.paidCents - x.before.paidCents, 0);
  if (received > 0) {
    await notifyClient(ex, "payment_received", c, { name: c?.fullName, amount: money(received, after.currency), label: installmentLabel(after, lang), extra }, lang);
    await alertStaff("Pago recibido", `${c?.fullName ?? "Clienta"}: ${money(received, after.currency)} (${after.labelEs ?? after.kind}).`);
  }
}

/**
 * The first money on an appointment's deposit confirms it, and with it everything held in the same
 * online booking (staff may record a deposit on only one of them). One confirmation goes out.
 * False when an appointment that was paid for is no longer held or confirmed.
 */
async function confirmPaidAppointments(ex: Executor, ids: string[]): Promise<boolean> {
  const own = await ex.select().from(appointments).where(inArray(appointments.id, ids));
  const groups = [...new Set(own.map((a) => a.bookingGroupId).filter((x): x is string => !!x))];
  const held = groups.length ? await ex.select().from(appointments).where(and(inArray(appointments.bookingGroupId, groups), eq(appointments.status, "held"))) : [];
  const done = await ex.update(appointments).set({ status: "confirmed", holdExpiresAt: null })
    .where(and(inArray(appointments.id, [...ids, ...held.map((a) => a.id)]), inArray(appointments.status, ["held", "confirmed"]))).returning();
  // a later deposit of a booking that is already confirmed does not send the confirmation again
  if (done.length && (!groups.length || held.length)) await sendAppointmentConfirmation(ex, done[0].id);
  return ids.every((id) => done.some((a) => a.id === id));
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
  const [row] = await ex.select({ a: appointments, c: clients }).from(appointments).leftJoin(clients, eq(clients.id, appointments.clientId))
    .where(eq(appointments.id, appointmentId));
  if (!row) return null;
  const s = await getSettings(ex);
  const lang = await noticeLocale(ex, template, asLocale(row.c?.language));
  // the confirmation covers everything booked together; the "moved" notice only the appointment staff moved
  const together = template === "appointment_confirmation" ? await liveBooking(ex, row.a) : [];
  const parts = await bookedParts(ex, together.length ? together : [row.a], lang);
  const startsAt = parts[0].appointment.startsAt;
  return notifyClient(ex, template, row.c, {
    name: row.c?.fullName, ...partsText(parts, lang),
    date: fmtFor(startsAt, "dayMonth", lang), time: fmtFor(startsAt, "time", lang),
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
  await afterPayment(ex, [installmentId], p.amountCents);
}

export async function quoteOfInstallment(ex: Executor, installmentId: string) {
  const [i] = await ex.select().from(paymentInstallments).where(eq(paymentInstallments.id, installmentId));
  if (!i || i.ownerType !== "quote") return null;
  const [q] = await ex.select().from(quotes).where(eq(quotes.id, i.ownerId));
  return q ?? null;
}
