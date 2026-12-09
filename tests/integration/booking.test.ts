import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { appointments } from "@/db/schema";
import { availableSlots, bookOnline, cancelByToken, rescheduleByToken, canChange, BookingError } from "@/lib/booking";
import { serviceId, nextWeekday, uniq } from "./helpers";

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
    await expect(bookOnline(db, { serviceId: svc, date, time: s0.time, ...person() })).rejects.toBeInstanceOf(BookingError);
  });

  it("without a deposit rule the booking is confirmed straight away", async () => {
    const svc = await serviceId("Peinado");
    const { services } = await import("@/db/schema");
    await db.update(services).set({ depositType: "none" }).where(eq(services.id, svc));
    try {
      const date = nextWeekday(5, 16);
      const { slots } = await availableSlots(db, { serviceId: svc, date });
      expect(slots.length).toBeGreaterThan(0); // hair artists exist in the seed
      const r = await bookOnline(db, { serviceId: svc, date, time: slots[0].time, ...person() });
      expect(r.appointment.status).toBe("confirmed");
      expect(r.payToken).toBeNull();
    } finally {
      await db.update(services).set({ depositType: "percent" }).where(eq(services.id, svc));
    }
  });

  it("manage link: reschedule moves the appointment, cancel frees it", async () => {
    const svc = await serviceId("Diseño de cejas");
    const date = nextWeekday(2, 16);
    const { slots } = await availableSlots(db, { serviceId: svc, date });
    const r = await bookOnline(db, { serviceId: svc, date, time: slots[0].time, ...person() });
    const later = slots[slots.length - 1].time;
    await rescheduleByToken(db, r.manageToken, date, later);
    let [a] = await db.select().from(appointments).where(eq(appointments.id, r.appointment.id));
    expect(a.startsAt.getTime()).not.toBe(r.appointment.startsAt.getTime());
    await cancelByToken(db, r.manageToken);
    [a] = await db.select().from(appointments).where(eq(appointments.id, r.appointment.id));
    expect(a.status).toBe("cancelled");
    await expect(cancelByToken(db, r.manageToken)).rejects.toBeInstanceOf(BookingError);
  });

  it("changes are refused inside the cutoff and for bridal appointments", () => {
    const now = new Date("2026-03-01T12:00:00Z");
    expect(canChange({ startsAt: new Date("2026-03-02T12:00:00Z"), status: "confirmed", bridalBookingId: null }, 48, now).ok).toBe(false);
    expect(canChange({ startsAt: new Date("2026-03-05T12:00:00Z"), status: "confirmed", bridalBookingId: null }, 48, now).ok).toBe(true);
    expect(canChange({ startsAt: new Date("2026-03-05T12:00:00Z"), status: "confirmed", bridalBookingId: "x" }, 48, now).ok).toBe(false);
    expect(canChange({ startsAt: new Date("2026-03-05T12:00:00Z"), status: "cancelled", bridalBookingId: null }, 48, now).ok).toBe(false);
  });
});
