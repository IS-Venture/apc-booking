/** Scheduled jobs. Each is idempotent: safe to run every hour or to repeat. */
import { and, eq, gte, inArray, isNull, lt, lte, ne, sql } from "drizzle-orm";
import type { Executor } from "../db";
import { appointments, bridalBookings, bridalInquiries, clients, paymentInstallments, quotes } from "@/db/schema";
import { brideNameSql } from "../bridal/bride-name";
import { releaseExpiredHolds } from "../calendar";
import { recomputeInstallment, payUrl, manageUrl } from "../payments/service";
import { installmentLabel } from "../payments/labels";
import { asLocale } from "../i18n";
import { dueReminders } from "../payments/schedule";
import { getSettings, type Settings } from "../settings";
import { alertStaff } from "../notifications/email";
import { noticeLocale, notifyClient } from "../notifications/notify";
import { addTask } from "../tasks";
import { diffDays, localDate, todayLocal } from "../time";
import { depositDeadline } from "../bridal/interest";
import { lockWeddingDate } from "../bridal/booking";
import { bookedParts, liveBooking, partsText } from "../booking/group";
import { fmtDate, fmtFor, money } from "../format";

export async function jobHolds(ex: Executor) {
  const released = await releaseExpiredHolds(ex);
  if (released.length) {
    await ex.update(paymentInstallments).set({ status: "void" })
      .where(and(eq(paymentInstallments.ownerType, "appointment"), inArray(paymentInstallments.ownerId, released.map((r) => r.id)), eq(paymentInstallments.paidCents, 0)));
  }
  return { released: released.length };
}

export async function jobPayments(ex: Executor, today = todayLocal()) {
  const s = await getSettings(ex);
  const open = await ex.select().from(paymentInstallments).where(inArray(paymentInstallments.status, ["open", "partially_paid", "overdue"]));
  let overdue = 0, reminders = 0;
  for (const i of open) {
    // deposits of appointments/quotes are not chased: an unpaid hold just expires
    if (i.kind === "deposit" && i.ownerType !== "bridal_booking") continue;
    const r = await recomputeInstallment(ex, i.id, today);
    if (r && r.after.status === "overdue" && r.before.status !== "overdue") {
      overdue++;
      await addTask(ex, { kind: "payment_overdue", title: `Pago vencido: ${i.labelEs ?? "pago"} ${money(i.amountCents - i.paidCents)}`, link: "/payments?tab=overdue", ownerType: "installment", ownerId: i.id, dedupeKey: `overdue:${i.id}` });
    }
    const due = dueReminders({ dueDate: i.dueDate, today, offsets: s["payments.reminder_offsets"], sent: i.remindersSent });
    if (!due.length || !i.clientId) continue;
    const [c] = await ex.select().from(clients).where(eq(clients.id, i.clientId));
    const lang = await noticeLocale(ex, "balance_reminder", asLocale(c?.language));
    const res = await notifyClient(ex, "balance_reminder", c, {
      name: c?.fullName?.split(" ")[0], label: installmentLabel(i, lang), amount: money(i.amountCents - i.paidCents, i.currency), due_date: fmtFor(i.dueDate, "dayMonth", lang),
      remaining: money(i.amountCents - i.paidCents, i.currency), pay_url: payUrl(i.publicToken, lang),
    }, lang);
    await ex.update(paymentInstallments).set({ remindersSent: [...i.remindersSent, ...due.map(String)] }).where(eq(paymentInstallments.id, i.id));
    if (!res.ok) await addTask(ex, { kind: "reminder_manual", title: `Recordar pago por WhatsApp a ${c?.fullName ?? "clienta"} (${i.labelEs}, vence ${fmtDate(i.dueDate)})`, link: "/payments", ownerType: "installment", ownerId: i.id, dedupeKey: `remind:${i.id}:${due.join(",")}` });
    reminders++;
  }
  return { overdue, reminders };
}

export async function jobQuotes(ex: Executor, today = todayLocal()) {
  const s = await getSettings(ex);
  let followups = 0, expired = 0;
  const sent = await ex.select({ q: quotes, i: bridalInquiries, name: brideNameSql }).from(quotes)
    .innerJoin(bridalInquiries, eq(bridalInquiries.id, quotes.inquiryId)).innerJoin(clients, eq(clients.id, bridalInquiries.clientId))
    .where(eq(quotes.status, "sent"));
  for (const { q, i, name } of sent) {
    if (q.validUntil && q.validUntil < today) {
      await ex.update(quotes).set({ status: "expired" }).where(eq(quotes.id, q.id));
      if (s["quotes.expire_to_lost"] && i.stage === "quote_sent") await ex.update(bridalInquiries).set({ stage: "lost", lostReason: "Cotización vencida sin respuesta" }).where(eq(bridalInquiries.id, i.id));
      expired++;
      continue;
    }
    if (!q.sentAt) continue;
    const days = diffDays(q.sentAt.toISOString().slice(0, 10), today);
    for (const d of s["quotes.followup_days"]) {
      if (days >= d && i.stage === "quote_sent") {
        const t = await addTask(ex, { kind: "quote_followup", title: `Seguimiento (${d} días) a ${name}: cotización del ${fmtDate(i.weddingDate)}`, link: `/brides/${i.id}`, ownerType: "inquiry", ownerId: i.id, dedupeKey: `followup:${q.id}:${d}` });
        if (t) followups++;
      }
    }
  }
  const unpaid = await expireUnpaidDeposits(ex, today, s);
  return { followups, expired: expired + unpaid };
}

/**
 * Accepted quotes whose deposit never came: they stop counting as an interested bride and their payment
 * link closes. Staff get a task, since she had already said yes. Any money at all keeps the quote.
 */
async function expireUnpaidDeposits(ex: Executor, today: string, s: Settings): Promise<number> {
  const accepted = await ex.select({ q: quotes, i: bridalInquiries, name: brideNameSql }).from(quotes)
    .innerJoin(bridalInquiries, eq(bridalInquiries.id, quotes.inquiryId)).innerJoin(clients, eq(clients.id, bridalInquiries.clientId))
    .where(and(eq(quotes.status, "accepted"), eq(bridalInquiries.stage, "accepted")));
  let expired = 0;
  for (const { q, i, name } of accepted) {
    if (today <= depositDeadline({ validUntil: q.validUntil, acceptedOn: localDate(q.acceptedAt ?? q.updatedAt) }, s["quotes.deposit_days"])) continue;
    // a deposit may be arriving right now: wait for it, then look again
    await lockWeddingDate(ex, i.weddingDate);
    const [now] = await ex.select({ stage: bridalInquiries.stage }).from(bridalInquiries).where(eq(bridalInquiries.id, i.id));
    const schedule = await ex.select().from(paymentInstallments).where(and(eq(paymentInstallments.ownerType, "quote"), eq(paymentInstallments.ownerId, q.id)));
    if (now?.stage !== "accepted" || !schedule.some((x) => x.kind === "deposit") || schedule.some((x) => x.paidCents > 0)) continue;
    await ex.update(quotes).set({ status: "expired" }).where(eq(quotes.id, q.id));
    await ex.update(paymentInstallments).set({ status: "void" }).where(inArray(paymentInstallments.id, schedule.map((x) => x.id)));
    if (s["quotes.expire_to_lost"]) await ex.update(bridalInquiries).set({ stage: "lost", lostReason: "No pagó el anticipo" }).where(eq(bridalInquiries.id, i.id));
    await addTask(ex, { kind: "deposit_expired", title: `${name} aceptó la cotización del ${fmtDate(i.weddingDate)} pero no pagó el anticipo: escríbele o envíale una nueva versión.`, link: `/brides/${i.id}`, ownerType: "inquiry", ownerId: i.id, dedupeKey: `deposit_expired:${q.id}` });
    expired++;
  }
  return expired;
}

export async function jobAppointmentReminders(ex: Executor, now = new Date()) {
  const s = await getSettings(ex);
  const until = new Date(+now + s["booking.reminder_hours_before"] * 3_600_000);
  const rows = await ex.select({ a: appointments, c: clients }).from(appointments).innerJoin(clients, eq(clients.id, appointments.clientId))
    .where(and(eq(appointments.status, "confirmed"), isNull(appointments.reminderSentAt), isNull(appointments.bridalBookingId), gte(appointments.startsAt, now), lte(appointments.startsAt, until)))
    .orderBy(appointments.startsAt);
  const done = new Set<string>();
  let reminders = 0;
  for (const { a, c } of rows) {
    if (done.has(a.id)) continue;
    const lang = await noticeLocale(ex, "appointment_reminder", asLocale(c.language));
    // services booked together get one reminder, for when the visit starts
    const together = (await liveBooking(ex, a)).filter((x) => x.status === "confirmed" && !x.reminderSentAt && x.startsAt >= now);
    const parts = await bookedParts(ex, together, lang);
    const startsAt = parts[0].appointment.startsAt;
    await notifyClient(ex, "appointment_reminder", c, { name: c.fullName.split(" ")[0], ...partsText(parts, lang), date: fmtFor(startsAt, "dayMonth", lang), time: fmtFor(startsAt, "time", lang), manage_url: manageUrl(a.manageToken, lang) }, lang);
    for (const x of together) done.add(x.id);
    await ex.update(appointments).set({ reminderSentAt: now }).where(inArray(appointments.id, together.map((x) => x.id)));
    reminders++;
  }
  return { reminders };
}

/** After the wedding day: close the booking, mark the bride done, complete the appointments. */
export async function jobWeddingsDone(ex: Executor, today = todayLocal()) {
  const done = await ex.update(bridalBookings).set({ status: "completed" })
    .where(and(lt(bridalBookings.weddingDate, today), inArray(bridalBookings.status, ["confirmed", "paid_in_full"]))).returning();
  for (const b of done) {
    await ex.update(bridalInquiries).set({ stage: "wedding_done", nextAction: null }).where(eq(bridalInquiries.id, b.inquiryId));
    await ex.update(appointments).set({ status: "completed" }).where(and(eq(appointments.bridalBookingId, b.id), eq(appointments.status, "confirmed")));
    const owed = await ex.select({ n: sql<number>`coalesce(sum(${paymentInstallments.amountCents} - ${paymentInstallments.paidCents}),0)::int` }).from(paymentInstallments)
      .where(and(eq(paymentInstallments.ownerId, b.id), ne(paymentInstallments.status, "void")));
    if (owed[0].n > 0) await alertStaff("Boda realizada con saldo pendiente", `La boda del ${fmtDate(b.weddingDate)} terminó con ${money(owed[0].n)} sin cobrar.`);
  }
  // past social appointments still "confirmed" → completed (staff can switch to no-show)
  await ex.update(appointments).set({ status: "completed" }).where(and(eq(appointments.status, "confirmed"), isNull(appointments.bridalBookingId), lt(appointments.endsAt, new Date(Date.now() - 12 * 3_600_000))));
  return { weddings: done.length };
}

export const JOBS = {
  holds: jobHolds,
  payments: (ex: Executor) => jobPayments(ex),
  quotes: (ex: Executor) => jobQuotes(ex),
  reminders: (ex: Executor) => jobAppointmentReminders(ex),
  weddings: (ex: Executor) => jobWeddingsDone(ex),
} as const;
export type JobName = keyof typeof JOBS;
