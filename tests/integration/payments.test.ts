import { describe, expect, it } from "vitest";
import type Stripe from "stripe";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { appointments, clients, paymentInstallments, payments, tasks } from "@/db/schema";
import { createAppointment } from "@/lib/calendar";
import { recordPayment, requestAppointmentDeposit, createInstallments, collectAppointmentBalance, installmentsFor } from "@/lib/payments/service";
import { paymentBadges } from "@/lib/calendar";
import { handleStripeEvent } from "@/lib/payments/stripe-webhook";
import { jobPayments } from "@/lib/cron/jobs";
import { artistId, serviceId, nextWeekday, uniq } from "./helpers";
import { zonedDateTime } from "@/lib/time";

async function heldAppointment(dayOffset: number) {
  const [c] = await db.insert(clients).values({ fullName: "Pago Prueba", email: `${uniq("p")}@example.com` }).returning();
  const a = await createAppointment(db, { artistId: await artistId("Daniela"), serviceId: await serviceId("Maquillaje social"), clientId: c.id,
    startsAt: zonedDateTime(nextWeekday(3, dayOffset), "16:00"), source: "online", status: "held", holdExpiresAt: new Date(Date.now() + 3_600_000) });
  const inst = await requestAppointmentDeposit(db, a.id);
  return { a, inst };
}

const ev = (type: string, object: Record<string, unknown>) => ({ id: uniq("evt"), type, data: { object } }) as unknown as Stripe.Event;

describe("payments", () => {
  it("deposit amount follows the service rule (50% of the appointment price, which depends on the artist level)", async () => {
    const { a, inst } = await heldAppointment(20);
    expect(a.priceCents).toBeGreaterThan(0);
    expect(inst.amountCents).toBe(Math.round(a.priceCents! / 2));
  });

  it("card checkout completed → payment recorded once, hold confirmed; a repeated event changes nothing", async () => {
    const { a, inst } = await heldAppointment(27);
    const session = { metadata: { installment_id: inst.id }, payment_intent: `pi_${uniq()}`, payment_status: "paid", amount_total: inst.amountCents };
    expect(await handleStripeEvent(db, ev("checkout.session.completed", session))).toBe("recorded");
    expect(await handleStripeEvent(db, ev("checkout.session.completed", session))).toBe("duplicate");
    expect(await handleStripeEvent(db, ev("payment_intent.succeeded", { id: session.payment_intent, metadata: { installment_id: inst.id }, amount_received: inst.amountCents }))).toBe("duplicate");
    expect(await db.select().from(payments).where(eq(payments.installmentId, inst.id))).toHaveLength(1);
    const [appt] = await db.select().from(appointments).where(eq(appointments.id, a.id));
    expect(appt.status).toBe("confirmed");
    const [i] = await db.select().from(paymentInstallments).where(eq(paymentInstallments.id, inst.id));
    expect(i.status).toBe("paid");
  });

  it("SPEI: session completed unpaid waits; async_payment_succeeded records it", async () => {
    const { inst } = await heldAppointment(34);
    const session = { metadata: { installment_id: inst.id }, payment_intent: `pi_${uniq()}`, payment_status: "unpaid", amount_total: inst.amountCents };
    expect(await handleStripeEvent(db, ev("checkout.session.completed", session))).toBe("awaiting_transfer");
    expect(await db.select().from(payments).where(eq(payments.installmentId, inst.id))).toHaveLength(0);
    expect(await handleStripeEvent(db, ev("checkout.session.async_payment_succeeded", { ...session, payment_status: "paid" }))).toBe("recorded");
    const [i] = await db.select().from(paymentInstallments).where(eq(paymentInstallments.id, inst.id));
    expect(i.paidCents).toBe(inst.amountCents);
  });

  it("partially funded transfer creates one follow-up task", async () => {
    const { inst } = await heldAppointment(41);
    const pi = { id: `pi_${uniq()}`, metadata: { installment_id: inst.id }, next_action: { display_bank_transfer_instructions: { amount_remaining: 10_000 } } };
    await handleStripeEvent(db, ev("payment_intent.partially_funded", pi));
    await handleStripeEvent(db, ev("payment_intent.partially_funded", pi));
    const t = await db.select().from(tasks).where(and(eq(tasks.ownerId, inst.id), eq(tasks.kind, "partial_transfer")));
    expect(t).toHaveLength(1);
  });

  it("manual payments add up; partial → partially_paid → paid", async () => {
    const { inst } = await heldAppointment(48);
    await recordPayment(db, { installmentId: inst.id, method: "cash", amountCents: 40_000 });
    let [i] = await db.select().from(paymentInstallments).where(eq(paymentInstallments.id, inst.id));
    expect(i.status).toBe("partially_paid");
    await recordPayment(db, { installmentId: inst.id, method: "external_transfer", amountCents: inst.amountCents - 40_000, reference: "SPEI 123" });
    [i] = await db.select().from(paymentInstallments).where(eq(paymentInstallments.id, inst.id));
    expect(i.status).toBe("paid");
  });

  it("cron: a past-due balance becomes overdue once, with one task; reminders are not repeated", async () => {
    const [c] = await db.insert(clients).values({ fullName: "Saldo Vencido", email: `${uniq("s")}@example.com` }).returning();
    const fakeBooking = crypto.randomUUID();
    const [inst] = await createInstallments(db, { type: "bridal_booking", id: fakeBooking, clientId: c.id }, [{ kind: "balance", labelEs: "Saldo", amountCents: 100_000, dueDate: "2026-01-10" }]);
    const r1 = await jobPayments(db, "2026-01-13"); // 3 days after: overdue + the +3 reminder
    expect(r1.overdue).toBeGreaterThanOrEqual(1);
    const r2 = await jobPayments(db, "2026-01-13");
    const [i] = await db.select().from(paymentInstallments).where(eq(paymentInstallments.id, inst.id));
    expect(i.status).toBe("overdue");
    expect(i.remindersSent).toContain("3");
    expect(await db.select().from(tasks).where(and(eq(tasks.ownerId, inst.id), eq(tasks.kind, "payment_overdue")))).toHaveLength(1);
    expect(r2.overdue).toBe(0);
  });
});

describe("end of service: collecting the balance", () => {
  async function completedWithDeposit(dayOffset: number) {
    const { a, inst } = await heldAppointment(dayOffset);
    await recordPayment(db, { installmentId: inst.id, method: "card", amountCents: inst.amountCents });
    await db.update(appointments).set({ status: "completed" }).where(eq(appointments.id, a.id));
    const [appt] = await db.select().from(appointments).where(eq(appointments.id, a.id));
    return { a: appt, deposit: inst };
  }
  const badge = async (id: string) => {
    const [a] = await db.select().from(appointments).where(eq(appointments.id, id));
    return (await paymentBadges(db, [a]))[id];
  };

  it("cash: the rest is recorded as paid on a balance installment and the appointment is settled", async () => {
    const { a, deposit } = await completedWithDeposit(90);
    expect(await badge(a.id)).toBe("due");
    const r = await collectAppointmentBalance(db, a.id, { how: "cash" });
    expect(r.amountCents).toBe(a.priceCents! - deposit.amountCents);
    const [p] = await db.select().from(payments).where(eq(payments.installmentId, r.installment!.id));
    expect(p).toMatchObject({ method: "cash", amountCents: r.amountCents });
    expect(await badge(a.id)).toBe("paid");
    const [appt] = await db.select().from(appointments).where(eq(appointments.id, a.id));
    expect(appt.status).toBe("completed"); // a payment never moves a completed appointment back
  });

  it("card terminal with a receipt number", async () => {
    const { a } = await completedWithDeposit(97);
    const r = await collectAppointmentBalance(db, a.id, { how: "terminal", reference: "A-123" });
    const [p] = await db.select().from(payments).where(eq(payments.installmentId, r.installment!.id));
    expect(p).toMatchObject({ method: "terminal", reference: "A-123" });
    expect(await badge(a.id)).toBe("paid");
  });

  it("payment link: an open balance installment; still flagged until the client pays", async () => {
    const { a } = await completedWithDeposit(104);
    const r = await collectAppointmentBalance(db, a.id, { how: "link" });
    expect(r.installment).toMatchObject({ kind: "balance", status: "open", amountCents: r.amountCents });
    expect(await badge(a.id)).toBe("due");
    await recordPayment(db, { installmentId: r.installment!.id, method: "card", amountCents: r.amountCents });
    expect(await badge(a.id)).toBe("paid");
  });

  it("not paid yet: nothing recorded, flagged; an unpaid deposit link is closed when the rest is collected", async () => {
    const { a, inst } = await heldAppointment(111);
    await db.update(appointments).set({ status: "completed" }).where(eq(appointments.id, a.id));
    await collectAppointmentBalance(db, a.id, { how: "later" });
    expect(await badge(a.id)).toBe("due");
    const r = await collectAppointmentBalance(db, a.id, { how: "cash" });
    expect(r.amountCents).toBe(a.priceCents);
    const list = await installmentsFor(db, "appointment", a.id);
    expect(list.find((i) => i.id === inst.id)?.status).toBe("void");
    expect(await badge(a.id)).toBe("paid");
  });

  it("an appointment without a price takes the amount collected as its price", async () => {
    const a = await createAppointment(db, { artistId: await artistId("Daniela"), serviceId: null, clientId: null, durationMin: 60,
      startsAt: zonedDateTime(nextWeekday(4, 118), "10:00"), status: "completed" });
    await collectAppointmentBalance(db, a.id, { how: "cash", amountCents: 45_000 });
    const [appt] = await db.select().from(appointments).where(eq(appointments.id, a.id));
    expect(appt.priceCents).toBe(45_000);
    expect(await badge(a.id)).toBe("paid");
  });
});
