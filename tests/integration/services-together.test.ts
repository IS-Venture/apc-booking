import { afterEach, describe, expect, it } from "vitest";
import type Stripe from "stripe";
import { eq, inArray } from "drizzle-orm";
import { asStaff, db } from "@/lib/db";
import { appointments, clients, emailLog, paymentInstallments, payments, serviceCombos, services, timeOff } from "@/db/schema";
import { BookingError, bookVisit, cancelByToken, loadByManageToken, rescheduleByToken, rescheduleOptions, visitOptions, visitSuggestions } from "@/lib/booking";
import { recordPayment, paidTogether } from "@/lib/payments/service";
import { handleStripeEvent } from "@/lib/payments/stripe-webhook";
import { jobAppointmentReminders, jobHolds } from "@/lib/cron/jobs";
import { writeSetting } from "@/lib/settings";
import { zonedDateTime } from "@/lib/time";
import { artistId, nextWeekday, serviceId, staffId, uniq } from "./helpers";

const person = () => ({ fullName: "Clienta Juntas", phone: `33${Math.floor(10_000_000 + Math.random() * 89_999_999)}`, email: `${uniq("j")}@example.com` });
const ev = (type: string, object: Record<string, unknown>) => ({ id: uniq("evt"), type, data: { object } }) as unknown as Stripe.Event;
const ids = async () => ({ makeup: await serviceId("Maquillaje social"), hair: await serviceId("Peinado"), brows: await serviceId("Diseño de cejas"), carla: await artistId("Carla"), hector: await artistId("Héctor"), itzel: await artistId("Itzel") });
const byIds = (list: { id: string }[]) => db.select().from(appointments).where(inArray(appointments.id, list.map((a) => a.id))).orderBy(appointments.startsAt);
const setting = async (key: "booking.together_timing", value: string) => asStaff(await staffId("ines@example.com"), (tx) => writeSetting(tx, key, value));

/** Makeup with Carla at 10:00, hair with Héctor at 11:15, on a free day of its own. */
async function bookBoth(minDays: number, weekday = 3) {
  const x = await ids();
  const date = nextWeekday(weekday, minDays);
  const who = person();
  const r = await bookVisit(db, { date, ...who, items: [{ serviceId: x.makeup, artistId: x.carla, time: "10:00" }, { serviceId: x.hair, artistId: x.hector, time: "11:15" }] });
  return { ...x, date, r, who };
}

describe("makeup and hair in one booking", () => {
  it("offers only times when an artist is free for each service", async () => {
    const x = await ids();
    const date = nextWeekday(3, 58);
    const all = await visitOptions(db, { serviceIds: [x.makeup, x.hair], date });
    expect(all.parts.map((p) => p.artists.length)).toEqual([4, 2]);
    const pair = (o: typeof all) => o.plans.filter((p) => p.artistIds[0] === x.carla && p.artistIds[1] === x.hector).map((p) => p.starts.join("/"));
    expect(pair(all)[0]).toBe("09:00/10:15"); // makeup 75 min, then hair
    // both hairstylists off: nothing to book together, although makeup alone still is
    const off = await db.insert(timeOff).values([x.hector, x.itzel].map((a) => ({ artistId: a, startsAt: zonedDateTime(date, "00:00"), endsAt: zonedDateTime(date, "23:59") }))).returning();
    expect((await visitOptions(db, { serviceIds: [x.makeup, x.hair], date })).plans).toEqual([]);
    expect((await visitOptions(db, { serviceIds: [x.makeup], date })).plans.length).toBeGreaterThan(0);
    await db.delete(timeOff).where(inArray(timeOff.id, off.map((o) => o.id)));
  });

  it("one card payment covers both deposits, confirms both and sends one confirmation", async () => {
    const { r, who } = await bookBoth(65);
    expect(r.appointments).toHaveLength(2);
    expect(new Set(r.appointments.map((a) => a.bookingGroupId)).size).toBe(1);
    expect((await byIds(r.appointments)).map((a) => a.status)).toEqual(["held", "held"]);
    const [i] = await db.select().from(paymentInstallments).where(eq(paymentInstallments.publicToken, r.payToken!));
    const list = await paidTogether(db, i);
    expect(list.map((x) => x.amountCents)).toEqual([125_000, 60_000]); // 50% of 2,500 and of 1,200
    const metadata = { installment_id: list[0].id, installment_ids: list.map((x) => x.id).join(",") };
    const pi = `pi_${uniq()}`;
    const session = { metadata, payment_intent: pi, payment_status: "paid", amount_total: 185_000 };
    expect(await handleStripeEvent(db, ev("checkout.session.completed", session))).toBe("recorded");
    expect(await handleStripeEvent(db, ev("payment_intent.succeeded", { id: pi, metadata, amount_received: 185_000 }))).toBe("duplicate");
    const paid = await db.select().from(payments).where(eq(payments.stripePaymentIntentId, pi));
    expect(paid.map((x) => x.amountCents).sort()).toEqual([125_000, 60_000]);
    expect((await byIds(r.appointments)).map((a) => a.status)).toEqual(["confirmed", "confirmed"]);
    const mails = (await db.select().from(emailLog).where(eq(emailLog.toEmail, who.email))).map((m) => m.templateKey).sort();
    expect(mails).toEqual(["appointment_confirmation", "payment_received"]);
  });

  it("a deposit staff record on one of them confirms the other too", async () => {
    const { r } = await bookBoth(72);
    const [i] = await db.select().from(paymentInstallments).where(eq(paymentInstallments.ownerId, r.appointments[1].id));
    await recordPayment(db, { installmentId: i.id, method: "cash", amountCents: i.amountCents });
    expect((await byIds(r.appointments)).map((a) => a.status)).toEqual(["confirmed", "confirmed"]);
    const [other] = await db.select().from(paymentInstallments).where(eq(paymentInstallments.ownerId, r.appointments[0].id));
    expect(other.status).toBe("open"); // still owed, and payable from the same link
  });

  it("an unpaid booking releases both times", async () => {
    const { r } = await bookBoth(79);
    await db.update(appointments).set({ holdExpiresAt: new Date(Date.now() - 1000) }).where(inArray(appointments.id, r.appointments.map((a) => a.id)));
    await jobHolds(db);
    expect((await byIds(r.appointments)).map((a) => a.status)).toEqual(["cancelled", "cancelled"]);
  });

  it("refuses a taken hairstylist, a gap between services, and leaves nothing booked", async () => {
    const { date, makeup, hair, itzel, hector } = await bookBoth(44);
    const dani = await artistId("Daniela");
    const attempt = (hairWith: string, hairAt: string) => db.transaction((tx) => bookVisit(tx, { date, ...person(), items: [{ serviceId: makeup, artistId: dani, time: "10:00" }, { serviceId: hair, artistId: hairWith, time: hairAt }] })).catch((e) => e);
    const taken = await attempt(hector, "11:15");
    expect(taken).toBeInstanceOf(BookingError);
    expect(taken.code).toBe("slot_taken");
    expect((await attempt(itzel, "14:00")).code).toBe("slot_taken");
    expect(await db.select().from(appointments).where(eq(appointments.artistId, dani)).then((l) => l.filter((a) => +a.startsAt === +zonedDateTime(date, "10:00")))).toHaveLength(0);
    expect((await attempt(itzel, "11:15")).appointments).toHaveLength(2);
  });

  it("the link moves both together, cancels one, then the rest", async () => {
    const { r, date } = await bookBoth(51);
    const { plans } = (await rescheduleOptions(db, r.manageToken, date))!;
    expect(plans.map((p) => p.time)).toContain("10:30"); // overlapping its own old time is fine
    await rescheduleByToken(db, r.manageToken, date, "10:30");
    let rows = await byIds(r.appointments);
    expect(rows.map((a) => +a.startsAt)).toEqual([+zonedDateTime(date, "10:30"), +zonedDateTime(date, "11:45")]);
    expect(rows.map((a) => a.status)).toEqual(["held", "held"]);
    const [makeup, hair] = rows;
    await cancelByToken(db, hair.manageToken, { only: true });
    rows = await byIds(r.appointments);
    expect(rows.map((a) => a.status)).toEqual(["held", "cancelled"]);
    // the cancelled one's link opens what is left, and the deposit due is only that one's
    expect((await loadByManageToken(db, hair.manageToken))!.a.id).toBe(makeup.id);
    const [i] = await db.select().from(paymentInstallments).where(eq(paymentInstallments.ownerId, hair.id));
    expect((await paidTogether(db, i)).map((x) => x.ownerId)).toEqual([makeup.id]);
    await cancelByToken(db, r.manageToken);
    expect((await byIds(r.appointments)).map((a) => a.status)).toEqual(["cancelled", "cancelled"]);
  });

  it("the same artist can do two services, and move them over each other", async () => {
    const { makeup, brows, carla } = await ids();
    const date = nextWeekday(4, 44);
    const r = await bookVisit(db, { date, ...person(), items: [{ serviceId: makeup, artistId: carla, time: "10:00" }, { serviceId: brows, artistId: carla, time: "11:30" }] }); // her 15 min margin first
    await rescheduleByToken(db, r.manageToken, date, "11:30");
    expect((await byIds(r.appointments)).map((a) => +a.startsAt)).toEqual([+zonedDateTime(date, "11:30"), +zonedDateTime(date, "13:00")]);
  });

  it("one reminder for the whole visit", async () => {
    const { r, date, who } = await bookBoth(37);
    await db.update(appointments).set({ status: "confirmed", holdExpiresAt: null }).where(inArray(appointments.id, r.appointments.map((a) => a.id)));
    // 24 h before the first one: the second is still outside the window
    await jobAppointmentReminders(db, new Date(+zonedDateTime(date, "10:05") - 24 * 3_600_000));
    await jobAppointmentReminders(db, new Date(+zonedDateTime(date, "11:30") - 24 * 3_600_000));
    const mails = await db.select().from(emailLog).where(eq(emailLog.toEmail, who.email));
    expect(mails.filter((m) => m.templateKey === "appointment_reminder")).toHaveLength(1);
  });
});

describe("at the same time", () => {
  afterEach(() => setting("booking.together_timing", "after"));
  it("both services start together, with different artists", async () => {
    await setting("booking.together_timing", "same_time");
    const x = await ids();
    const date = nextWeekday(5, 58);
    const { plans } = await visitOptions(db, { serviceIds: [x.makeup, x.hair], date });
    expect(plans.length).toBeGreaterThan(0);
    expect(plans.every((p) => p.starts[0] === p.starts[1])).toBe(true);
    const items = [{ serviceId: x.makeup, artistId: x.carla, time: "10:00" }, { serviceId: x.hair, artistId: x.hector, time: "10:00" }];
    expect((await bookVisit(db, { date, ...person(), items })).appointments).toHaveLength(2);
  });
});

describe("suggestions before the booking ends", () => {
  it("suggests hair with makeup only while a hairstylist is free, and what the studio listed", async () => {
    const x = await ids();
    const date = nextWeekday(4, 51);
    const items = [{ serviceId: x.makeup, artistId: x.carla, time: "12:00" }];
    const list = await visitSuggestions(db, { date, items });
    expect(list.map((s) => s.serviceId)).toEqual([x.hair, x.brows]); // the joint service's hair, then "Sugerir también"
    expect(list[0].artists.map((a) => a.time)).toEqual(["13:15", "13:15"]);
    // what it offers can be booked as is
    const hair = list[0].artists[0];
    const more = [...items, { serviceId: x.hair, artistId: hair.id, time: hair.time }];
    expect((await visitSuggestions(db, { date, items: more })).map((s) => s.serviceId)).toEqual([x.brows]);
    await bookVisit(db, { date, ...person(), items: more });
    // that hairstylist is taken now; the other one off: hair is no longer suggested
    const other = list[0].artists[1].id;
    await db.insert(timeOff).values({ artistId: other, startsAt: zonedDateTime(date, "00:00"), endsAt: zonedDateTime(date, "23:59") });
    const [dani, gaby] = [await artistId("Daniela"), await artistId("Gabriela")];
    expect((await visitSuggestions(db, { date, items: [{ serviceId: x.makeup, artistId: dani, time: "12:00" }] })).find((s) => s.serviceId === x.hair)?.artists.map((a) => a.time)).toEqual(["11:00"]); // only just before
    await db.insert(timeOff).values({ artistId: hair.id, startsAt: zonedDateTime(date, "00:00"), endsAt: zonedDateTime(date, "13:15") });
    expect((await visitSuggestions(db, { date, items: [{ serviceId: x.makeup, artistId: gaby, time: "12:00" }] })).some((s) => s.serviceId === x.hair)).toBe(false);
  });

  it("nothing for a service that is not bookable online", async () => {
    const x = await ids();
    await db.update(services).set({ bookableOnline: false }).where(eq(services.id, x.hair));
    try {
      expect((await visitSuggestions(db, { date: nextWeekday(4, 51), items: [{ serviceId: x.makeup, artistId: x.carla, time: "16:00" }] })).some((s) => s.serviceId === x.hair)).toBe(false);
      const e = await bookVisit(db, { date: nextWeekday(4, 51), ...person(), items: [{ serviceId: x.hair, artistId: x.itzel, time: "16:00" }] }).catch((y) => y);
      expect(e.code).toBe("service_unavailable");
    } finally {
      await db.update(services).set({ bookableOnline: true }).where(eq(services.id, x.hair));
    }
  });
});

describe("joint services table", () => {
  it("staff read it; only settings access writes it", async () => {
    const [camila, ines] = [await staffId("camila@example.com"), await staffId("ines@example.com")];
    expect((await asStaff(camila, (tx) => tx.select().from(serviceCombos))).length).toBeGreaterThan(0);
    await expect(asStaff(camila, (tx) => tx.insert(serviceCombos).values({ nameEs: "No" }))).rejects.toThrow();
    const [row] = await asStaff(ines, (tx) => tx.insert(serviceCombos).values({ nameEs: "Sí" }).returning());
    await db.delete(serviceCombos).where(eq(serviceCombos.id, row.id));
  });
  it("clients are matched once for the whole visit", async () => {
    const { r } = await bookBoth(30);
    expect(new Set(r.appointments.map((a) => a.clientId)).size).toBe(1);
    expect(await db.select().from(clients).where(eq(clients.id, r.appointment.clientId!))).toHaveLength(1);
  });
});
