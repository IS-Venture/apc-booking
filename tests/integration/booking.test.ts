import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { appointments, paymentInstallments, services } from "@/db/schema";
import { availableSlots, bookOnline, cancelByToken, rescheduleByToken, canChange, BookingError } from "@/lib/booking";
import { appointmentHistory } from "@/lib/calendar";
import { artistId, serviceId, nextWeekday, uniq } from "./helpers";

const person = () => ({ fullName: "Reserva Prueba", phone: `33${Math.floor(10_000_000 + Math.random() * 89_999_999)}`, email: `${uniq("r")}@example.com` });

describe("online booking", () => {
  it("offers slots only to artists with the skill, never Ana Paula", async () => {
    const svc = await serviceId("Diseño de cejas");
    const { slots, artists: pool } = await availableSlots(db, { serviceId: svc, date: nextWeekday(4, 9) });
    expect(slots.length).toBeGreaterThan(0);
    const names = pool.map((a) => a.name).sort();
    expect(names).toEqual(["Carla", "Gabriela"]);
  });

  it("a service with a deposit creates a hold and a pay link; the slot disappears for the artist", async () => {
    const svc = await serviceId("Diseño de cejas");
    const date = nextWeekday(4, 16);
    const before = await availableSlots(db, { serviceId: svc, date });
    const time = before.slots[0].time;
    const r = await bookOnline(db, { serviceId: svc, date, time, artistId: before.slots[0].artistIds[0], ...person() });
    expect(r.appointment.status).toBe("held");
    expect(r.payToken).toBeTruthy();
    const after = await availableSlots(db, { serviceId: svc, date, artistId: before.slots[0].artistIds[0] });
    expect(after.slots.find((s) => s.time === time)).toBeUndefined();
  });

  it("refuses a time that is no longer free", async () => {
    const svc = await serviceId("Diseño de cejas");
    const date = nextWeekday(4, 23);
    const { slots } = await availableSlots(db, { serviceId: svc, date });
    const s0 = slots[0];
    // book both brow artists at that time
    for (const a of s0.artistIds) await bookOnline(db, { serviceId: svc, date, time: s0.time, artistId: a, ...person() });
    const e = await bookOnline(db, { serviceId: svc, date, time: s0.time, artistId: s0.artistIds[0], ...person() }).catch((x) => x);
    expect(e).toBeInstanceOf(BookingError);
    expect(e.code).toBe("slot_taken");
  });

  it("without a deposit rule the booking is confirmed straight away", async () => {
    const svc = await serviceId("Peinado");
    const { services } = await import("@/db/schema");
    await db.update(services).set({ depositType: "none" }).where(eq(services.id, svc));
    try {
      const date = nextWeekday(5, 16);
      const { slots } = await availableSlots(db, { serviceId: svc, date });
      expect(slots.length).toBeGreaterThan(0); // hair artists exist in the seed
      const r = await bookOnline(db, { serviceId: svc, date, time: slots[0].time, artistId: slots[0].artistIds[0], ...person() });
      expect(r.appointment.status).toBe("confirmed");
      expect(r.payToken).toBeNull();
    } finally {
      await db.update(services).set({ depositType: "percent" }).where(eq(services.id, svc));
    }
  });

  it("manage link: reschedule moves the appointment with the same artist and price, cancel frees it", async () => {
    const svc = await serviceId("Diseño de cejas");
    const date = nextWeekday(2, 16);
    const carla = await artistId("Carla");
    const { artists: options } = await availableSlots(db, { serviceId: svc, date });
    const mine = options.find((o) => o.id === carla)!;
    const r = await bookOnline(db, { serviceId: svc, date, time: mine.slots[0].time, artistId: carla, ...person() });
    expect(r.appointment.priceCents).toBe(70_000); // Carla's own brow price in the seed
    const later = mine.slots[mine.slots.length - 1].time;
    await rescheduleByToken(db, r.manageToken, date, later);
    let [a] = await db.select().from(appointments).where(eq(appointments.id, r.appointment.id));
    expect(a.startsAt.getTime()).not.toBe(r.appointment.startsAt.getTime());
    expect(a.artistId).toBe(carla);
    expect(a.priceCents).toBe(70_000);
    const [h] = await appointmentHistory(db, a.id);
    expect(h).toMatchObject({ source: "client", changedBy: null });
    expect(+h.newStartsAt).toBe(+a.startsAt);
    await cancelByToken(db, r.manageToken);
    [a] = await db.select().from(appointments).where(eq(appointments.id, r.appointment.id));
    expect(a.status).toBe("cancelled");
    await expect(cancelByToken(db, r.manageToken)).rejects.toBeInstanceOf(BookingError);
  });

  it("each artist shows her own price and a deposit worked out from it", async () => {
    const svc = await serviceId("Maquillaje social"); // base 1,800; senior level 2,200; deposit 50%
    const { artists: options } = await availableSlots(db, { serviceId: svc, date: nextWeekday(3, 30) });
    const by = Object.fromEntries(options.map((o) => [o.name, o]));
    expect(by.Carla).toMatchObject({ priceCents: 250_000, depositCents: 125_000 }); // her own price
    expect(by.Daniela).toMatchObject({ priceCents: 220_000, depositCents: 110_000 }); // senior level price
    expect(by.Fernanda).toMatchObject({ priceCents: 150_000, depositCents: 75_000 }); // her own price
    expect(by.Gabriela).toMatchObject({ priceCents: 180_000, depositCents: 90_000 }); // base price
    expect(by["Ana Paula"]).toBeUndefined();
  });

  it("booking with an artist charges her price and asks the deposit from it", async () => {
    const svc = await serviceId("Maquillaje social");
    const date = nextWeekday(3, 37);
    const carla = await artistId("Carla");
    const { artists: options } = await availableSlots(db, { serviceId: svc, date });
    const r = await bookOnline(db, { serviceId: svc, date, time: options.find((o) => o.id === carla)!.slots[0].time, artistId: carla, ...person() });
    expect(r.appointment.artistId).toBe(carla);
    expect(r.appointment.priceCents).toBe(250_000);
    const [inst] = await db.select().from(paymentInstallments).where(eq(paymentInstallments.publicToken, r.payToken!));
    expect(inst.amountCents).toBe(125_000);
  });

  it("there is no 'any artist': booking without one is refused", async () => {
    const svc = await serviceId("Maquillaje social");
    const date = nextWeekday(3, 37);
    const { slots } = await availableSlots(db, { serviceId: svc, date });
    const e = await bookOnline(db, { serviceId: svc, date, time: slots[0].time, ...person() }).catch((x) => x);
    expect(e).toBeInstanceOf(BookingError);
    expect(e.code).toBe("artist_required");
  });

  it("changes are refused inside the cutoff and for bridal appointments", () => {
    const now = new Date("2026-03-01T12:00:00Z");
    expect(canChange({ startsAt: new Date("2026-03-02T12:00:00Z"), status: "confirmed", bridalBookingId: null }, 48, now).ok).toBe(false);
    expect(canChange({ startsAt: new Date("2026-03-05T12:00:00Z"), status: "confirmed", bridalBookingId: null }, 48, now).ok).toBe(true);
    expect(canChange({ startsAt: new Date("2026-03-05T12:00:00Z"), status: "confirmed", bridalBookingId: "x" }, 48, now).ok).toBe(false);
    expect(canChange({ startsAt: new Date("2026-03-05T12:00:00Z"), status: "cancelled", bridalBookingId: null }, 48, now).ok).toBe(false);
  });
});

describe("how far ahead a service can be booked", () => {
  it("a service's own months replace the general 90 days", async () => {
    const svc = await serviceId("Peinado");
    const in4Months = nextWeekday(4, 125); // past the general 90 days
    const in8Months = nextWeekday(4, 245);
    try {
      expect((await availableSlots(db, { serviceId: svc, date: in4Months })).slots).toHaveLength(0);
      await db.update(services).set({ maxMonthsAhead: 6 }).where(eq(services.id, svc));
      expect((await availableSlots(db, { serviceId: svc, date: in4Months })).slots.length).toBeGreaterThan(0);
      expect((await availableSlots(db, { serviceId: svc, date: in8Months })).slots).toHaveLength(0);
    } finally {
      await db.update(services).set({ maxMonthsAhead: null }).where(eq(services.id, svc));
    }
  });
});
