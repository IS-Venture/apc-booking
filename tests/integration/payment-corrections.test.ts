import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { asStaff, db } from "@/lib/db";
import { auditLog, clients, paymentChanges, paymentInstallments, payments } from "@/db/schema";
import { appointmentTimeline, createAppointment } from "@/lib/calendar";
import { recordPayment, requestAppointmentDeposit } from "@/lib/payments/service";
import { deletePayment, editPayment } from "@/lib/payments/corrections";
import { zonedDateTime } from "@/lib/time";
import { artistId, nextWeekday, serviceId, staffId, uniq } from "./helpers";

/** A confirmed appointment with its deposit paid in cash, recorded by the assistant. */
async function paidDeposit(dayOffset: number) {
  const admin = await staffId("asistente@example.com");
  const [c] = await db.insert(clients).values({ fullName: "Corrección Prueba", email: `${uniq("fix")}@example.com` }).returning();
  const a = await createAppointment(db, { artistId: await artistId("Daniela"), serviceId: await serviceId("Maquillaje social"), clientId: c.id,
    startsAt: zonedDateTime(nextWeekday(6, dayOffset), "11:00"), source: "staff", status: "confirmed", createdBy: admin });
  const inst = await requestAppointmentDeposit(db, a.id);
  const { payment } = await recordPayment(db, { installmentId: inst.id, method: "cash", amountCents: inst.amountCents, recordedBy: admin });
  return { a, inst, payment, admin };
}
const installment = async (id: string) => (await db.select().from(paymentInstallments).where(eq(paymentInstallments.id, id)))[0];

describe("payment corrections", () => {
  it("an admin edits a cash payment: the installment follows and the old and new values are kept", async () => {
    const { a, inst, payment, admin } = await paidDeposit(130);
    const half = Math.round(inst.amountCents / 2);
    await asStaff(admin, (tx) => editPayment(tx, payment.id, { amountCents: half, method: "terminal", receivedAt: payment.receivedAt, reference: "T-1", notes: null }, { staffId: admin, reason: "Era la mitad" }));
    const i = await installment(inst.id);
    expect(i.paidCents).toBe(half);
    expect(i.status).toBe("partially_paid");
    const [ch] = await db.select().from(paymentChanges).where(eq(paymentChanges.paymentId, payment.id));
    expect(ch).toMatchObject({ action: "edited", changedBy: admin, reason: "Era la mitad" });
    expect(ch.before).toMatchObject({ amountCents: inst.amountCents, method: "cash", reference: null });
    expect(ch.after).toMatchObject({ amountCents: half, method: "terminal", reference: "T-1" });
    expect(await db.select().from(auditLog).where(eq(auditLog.entityId, payment.id))).toHaveLength(1);

    const events = await asStaff(admin, (tx) => appointmentTimeline(tx, a, { payments: true }));
    expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(["created", "requested", "payment", "payment_edited"]));
    expect(events.find((e) => e.type === "payment")).toMatchObject({ amountCents: half, edited: true, stripe: false, who: "Asistente" });
  });

  it("deleting needs a reason; the payment is gone, the balance reopens and the history still shows it", async () => {
    const { a, inst, payment, admin } = await paidDeposit(137);
    await expect(asStaff(admin, (tx) => deletePayment(tx, payment.id, { staffId: admin, reason: "  " }))).rejects.toThrow(/por qué/);
    await asStaff(admin, (tx) => deletePayment(tx, payment.id, { staffId: admin, reason: "Se registró dos veces" }));
    expect(await db.select().from(payments).where(eq(payments.id, payment.id))).toHaveLength(0);
    const i = await installment(inst.id);
    expect(i.paidCents).toBe(0);
    expect(["open", "overdue"]).toContain(i.status);
    const events = await asStaff(admin, (tx) => appointmentTimeline(tx, a, { payments: true }));
    expect(events.find((e) => e.type === "payment")).toBeUndefined();
    expect(events.find((e) => e.type === "payment_deleted")).toMatchObject({ reason: "Se registró dos veces", before: { amountCents: inst.amountCents, method: "cash" }, after: null });
  });

  it("payments that came through Stripe cannot be changed here", async () => {
    const { inst, admin } = await paidDeposit(144);
    const { payment } = await recordPayment(db, { installmentId: inst.id, method: "card", amountCents: 100, stripePaymentIntentId: `pi_${uniq()}` });
    await expect(asStaff(admin, (tx) => editPayment(tx, payment.id, { amountCents: 50, method: "cash", receivedAt: new Date(), reference: null, notes: null }, { staffId: admin }))).rejects.toThrow(/Stripe/);
    await expect(asStaff(admin, (tx) => deletePayment(tx, payment.id, { staffId: admin, reason: "x" }))).rejects.toThrow(/Stripe/);
  });

  it("an edit that changes nothing is refused, and the corrections log is append-only", async () => {
    const { payment, admin } = await paidDeposit(151);
    const same = { amountCents: payment.amountCents, method: "cash" as const, receivedAt: payment.receivedAt, reference: null, notes: null };
    await expect(asStaff(admin, (tx) => editPayment(tx, payment.id, same, { staffId: admin }))).rejects.toThrow(/No cambiaste/);
    await asStaff(admin, (tx) => editPayment(tx, payment.id, { ...same, notes: "nota" }, { staffId: admin }));
    // no update or delete policy for staff: the row stays as it was
    await asStaff(admin, (tx) => tx.update(paymentChanges).set({ reason: "cambiado" }).where(eq(paymentChanges.paymentId, payment.id)));
    await asStaff(admin, (tx) => tx.delete(paymentChanges).where(eq(paymentChanges.paymentId, payment.id)));
    const rows = await db.select().from(paymentChanges).where(eq(paymentChanges.paymentId, payment.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].reason).toBeNull();
  });

  it("someone who cannot record payments cannot correct them, and an artist sees no payments in the history", async () => {
    const { a, payment } = await paidDeposit(158);
    const quoter = await staffId("camila@example.com");
    await expect(asStaff(quoter, (tx) => deletePayment(tx, payment.id, { staffId: quoter, reason: "x" }))).rejects.toThrow();
    expect(await db.select().from(payments).where(eq(payments.id, payment.id))).toHaveLength(1);
    const artist = await staffId("carla@example.com");
    const events = await asStaff(artist, (tx) => appointmentTimeline(tx, a, { payments: true }));
    expect(events.filter((e) => e.type !== "created" && e.type !== "rescheduled")).toHaveLength(0);
  });
});
