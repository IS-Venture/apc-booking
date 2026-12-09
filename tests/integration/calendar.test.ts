import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, isOverlapViolation } from "@/lib/db";
import { appointments } from "@/db/schema";
import { createAppointment, releaseExpiredHolds, busyByArtist } from "@/lib/calendar";
import { zonedDateTime } from "@/lib/time";
import { artistId, serviceId, nextWeekday } from "./helpers";

describe("appointments: no double booking", () => {
  it("rejects an overlapping appointment for the same artist", async () => {
    const carla = await artistId("Carla");
    const svc = await serviceId("Maquillaje social");
    const day = nextWeekday(3, 20);
    await createAppointment(db, { artistId: carla, serviceId: svc, clientId: null, startsAt: zonedDateTime(day, "10:00") });
    const err = await createAppointment(db, { artistId: carla, serviceId: svc, clientId: null, startsAt: zonedDateTime(day, "10:30") }).catch((e) => e);
    expect(isOverlapViolation(err)).toBe(true);
  });

  it("respects the service buffer (75 min + 15 min buffer)", async () => {
    const carla = await artistId("Carla");
    const svc = await serviceId("Maquillaje social");
    const day = nextWeekday(3, 27);
    await createAppointment(db, { artistId: carla, serviceId: svc, clientId: null, startsAt: zonedDateTime(day, "10:00") });
    const tooSoon = await createAppointment(db, { artistId: carla, serviceId: svc, clientId: null, startsAt: zonedDateTime(day, "11:15") }).catch((e) => e);
    expect(isOverlapViolation(tooSoon)).toBe(true);
    const ok = await createAppointment(db, { artistId: carla, serviceId: svc, clientId: null, startsAt: zonedDateTime(day, "11:30") });
    expect(ok.id).toBeTruthy();
  });

  it("lets only one of two concurrent bookings for the same slot through", async () => {
    const daniela = await artistId("Daniela");
    const svc = await serviceId("Maquillaje social");
    const start = zonedDateTime(nextWeekday(4, 20), "12:00");
    const results = await Promise.allSettled([1, 2].map(() => db.transaction((tx) => createAppointment(tx, { artistId: daniela, serviceId: svc, clientId: null, startsAt: start }))));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(isOverlapViolation(rejected.reason)).toBe(true);
  });

  it("does not let cancelled appointments block the slot", async () => {
    const fer = await artistId("Fernanda");
    const svc = await serviceId("Maquillaje social");
    const start = zonedDateTime(nextWeekday(5, 20), "09:00");
    const a = await createAppointment(db, { artistId: fer, serviceId: svc, clientId: null, startsAt: start });
    await db.update(appointments).set({ status: "cancelled" }).where(eq(appointments.id, a.id));
    const b = await createAppointment(db, { artistId: fer, serviceId: svc, clientId: null, startsAt: start });
    expect(b.id).not.toBe(a.id);
  });
});

describe("holds", () => {
  it("expired holds are released and stop counting as busy", async () => {
    const gab = await artistId("Gabriela");
    const svc = await serviceId("Maquillaje social");
    const start = zonedDateTime(nextWeekday(6, 20), "10:00");
    const held = await createAppointment(db, { artistId: gab, serviceId: svc, clientId: null, startsAt: start, status: "held", holdExpiresAt: new Date(Date.now() - 60_000) });
    const busy = await busyByArtist(db, [gab], new Date(+start - 3_600_000), new Date(+start + 3_600_000));
    expect(busy[gab]).toHaveLength(0); // expired hold already ignored
    const released = await releaseExpiredHolds(db);
    expect(released.map((r) => r.id)).toContain(held.id);
    const [row] = await db.select().from(appointments).where(eq(appointments.id, held.id));
    expect(row.status).toBe("cancelled");
    expect(row.cancelledReason).toBe("hold_expired");
  });
});
