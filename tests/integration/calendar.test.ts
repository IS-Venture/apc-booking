import { describe, expect, it } from "vitest";
import { desc, eq } from "drizzle-orm";
import { asStaff, db, isOverlapViolation } from "@/lib/db";
import { appointmentChanges, appointments, clients, emailLog } from "@/db/schema";
import { sendRescheduleNotice } from "@/lib/payments/service";
import { appointmentHistory, calendarVersion, createAppointment, loadCalendar, moveAppointment, releaseExpiredHolds, busyByArtist, searchAppointments } from "@/lib/calendar";
import { zonedDateTime } from "@/lib/time";
import { artistId, serviceId, staffId, nextWeekday, uniq } from "./helpers";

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

describe("reschedule history", () => {
  it("records who moved an appointment, from when to when, and why", async () => {
    const carla = await artistId("Carla");
    const daniela = await artistId("Daniela");
    const svc = await serviceId("Maquillaje social");
    const owner = await staffId("ines@example.com");
    const day = nextWeekday(2, 40);
    const a = await createAppointment(db, { artistId: carla, serviceId: svc, clientId: null, startsAt: zonedDateTime(day, "10:00") });
    const to = zonedDateTime(day, "13:00");
    await asStaff(owner, (tx) => moveAppointment(tx, a.id, daniela, to, { staffId: owner, reason: "  La clienta llega tarde  " }));
    const [h] = await appointmentHistory(db, a.id);
    expect(h).toMatchObject({ source: "calendar", changedBy: owner, reason: "La clienta llega tarde", oldArtist: "Carla", newArtist: "Daniela" });
    expect(+h.oldStartsAt).toBe(+a.startsAt);
    expect(+h.newStartsAt).toBe(+to);
    expect(+h.newEndsAt - +h.newStartsAt).toBe(+a.endsAt - +a.startsAt);
  });

  it("does not record a move to the same time and artist; an empty reason is stored as null", async () => {
    const fer = await artistId("Fernanda");
    const svc = await serviceId("Maquillaje social");
    const day = nextWeekday(2, 47);
    const a = await createAppointment(db, { artistId: fer, serviceId: svc, clientId: null, startsAt: zonedDateTime(day, "10:00") });
    await moveAppointment(db, a.id, fer, a.startsAt, { staffId: null });
    expect(await appointmentHistory(db, a.id)).toHaveLength(0);
    await moveAppointment(db, a.id, fer, zonedDateTime(day, "11:00"), { staffId: null, reason: "   " });
    const rows = await appointmentHistory(db, a.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].reason).toBeNull();
  });

  it("only owner and admin can write the history; it cannot be edited", async () => {
    const carla = await artistId("Carla");
    const svc = await serviceId("Maquillaje social");
    const day = nextWeekday(2, 54);
    const a = await createAppointment(db, { artistId: carla, serviceId: svc, clientId: null, startsAt: zonedDateTime(day, "10:00") });
    const quoter = await staffId("camila@example.com");
    const admin = await staffId("asistente@example.com");
    const denied = await asStaff(quoter, (tx) => moveAppointment(tx, a.id, carla, zonedDateTime(day, "12:00"), { staffId: quoter })).catch((e) => e);
    expect(denied).toBeInstanceOf(Error);
    await asStaff(admin, (tx) => moveAppointment(tx, a.id, carla, zonedDateTime(day, "12:00"), { staffId: admin }));
    const [h] = await appointmentHistory(db, a.id);
    const edited = await asStaff(admin, (tx) => tx.update(appointmentChanges).set({ reason: "x" }).where(eq(appointmentChanges.id, h.id)).returning());
    expect(edited).toHaveLength(0);
    const seen = await asStaff(quoter, (tx) => appointmentHistory(tx, a.id));
    expect(seen).toHaveLength(1);
  });
});

describe("after a reschedule", () => {
  it("clears the reminder flag when the time changes, keeps it when only the artist changes", async () => {
    const gab = await artistId("Gabriela");
    const fer = await artistId("Fernanda");
    const svc = await serviceId("Maquillaje social");
    const day = nextWeekday(1, 40);
    const a = await createAppointment(db, { artistId: gab, serviceId: svc, clientId: null, startsAt: zonedDateTime(day, "10:00") });
    const sent = new Date();
    await db.update(appointments).set({ reminderSentAt: sent }).where(eq(appointments.id, a.id));
    const sameTime = await moveAppointment(db, a.id, fer, a.startsAt);
    expect(+sameTime.reminderSentAt!).toBe(+sent);
    const later = await moveAppointment(db, a.id, fer, zonedDateTime(day, "12:00"));
    expect(later.reminderSentAt).toBeNull();
  });

  it("sends the client the new date and the old one when staff choose to notify her", async () => {
    const carla = await artistId("Carla");
    const svc = await serviceId("Maquillaje social");
    const email = `${uniq("m")}@example.com`;
    const [c] = await db.insert(clients).values({ fullName: "Movida Prueba", email }).returning();
    const day = nextWeekday(1, 47);
    const a = await createAppointment(db, { artistId: carla, serviceId: svc, clientId: c.id, startsAt: zonedDateTime(day, "10:00") });
    await moveAppointment(db, a.id, carla, zonedDateTime(day, "13:00"));
    const r = await sendRescheduleNotice(db, a.id, a.startsAt);
    expect(r).toMatchObject({ ok: true, via: "email" });
    const [mail] = await db.select().from(emailLog).where(eq(emailLog.toEmail, email)).orderBy(desc(emailLog.createdAt)).limit(1);
    expect(mail.templateKey).toBe("appointment_rescheduled");
    expect(mail.bodyText).toContain("10:00");
    expect(mail.bodyText).toContain("13:00");
  });
});

describe("calendar: search, cancelled toggle and live version", () => {
  it("finds a client's appointments on any date by name (accents ignored), phone digits or Instagram", async () => {
    const carla = await artistId("Carla");
    const svc = await serviceId("Maquillaje social");
    const tag = uniq("x");
    const [c] = await db.insert(clients).values({ fullName: `Mónica Búsqueda ${tag}`, phoneE164: "+523312349876", instagramHandle: `ig_${tag}` }).returning();
    const near = await createAppointment(db, { artistId: carla, serviceId: svc, clientId: c.id, startsAt: zonedDateTime(nextWeekday(2, 60), "10:00") });
    const far = await createAppointment(db, { artistId: carla, serviceId: svc, clientId: c.id, startsAt: zonedDateTime(nextWeekday(2, 120), "10:00") });
    const ids = (r: { id: string }[]) => r.map((x) => x.id);
    expect(ids(await searchAppointments(db, `monica busqueda ${tag}`))).toEqual([near.id, far.id]);
    expect(ids(await searchAppointments(db, `@ig_${tag}`))).toEqual([near.id, far.id]);
    expect(ids(await searchAppointments(db, "3312349876"))).toContain(near.id);
    expect(await searchAppointments(db, `nadie ${tag}`)).toEqual([]);
    // digits inside a word search are not a phone search (her phone contains 2349)
    expect(await searchAppointments(db, `nadie ${tag} 2349`)).toEqual([]);
    expect(ids(await searchAppointments(db, "33 1234 9876"))).toContain(near.id);
    expect(await searchAppointments(db, `100%_${tag}`)).toEqual([]);
  });

  it("hides cancelled appointments unless asked, and filters the board by client", async () => {
    const fer = await artistId("Fernanda");
    const svc = await serviceId("Maquillaje social");
    const day = nextWeekday(3, 61);
    const tag = uniq("k");
    const [c] = await db.insert(clients).values({ fullName: `Cancelada ${tag}` }).returning();
    const a = await createAppointment(db, { artistId: fer, serviceId: svc, clientId: c.id, startsAt: zonedDateTime(day, "11:00") });
    await db.update(appointments).set({ status: "cancelled" }).where(eq(appointments.id, a.id));
    const range = { from: zonedDateTime(day, "00:00"), to: zonedDateTime(day, "23:59"), artistIds: [fer] };
    expect((await loadCalendar(db, range)).appts.map((x) => x.a.id)).not.toContain(a.id);
    const withCancelled = await loadCalendar(db, { ...range, includeCancelled: true, q: tag });
    expect(withCancelled.appts.map((x) => x.a.id)).toEqual([a.id]);
  });

  it("changes the version when another staff member moves or cancels something in the range", async () => {
    const owner = await staffId("ines@example.com");
    const dani = await artistId("Daniela");
    const svc = await serviceId("Maquillaje social");
    const day = nextWeekday(4, 62);
    const range = { from: zonedDateTime(day, "00:00"), to: zonedDateTime(day, "23:59"), artistIds: [dani] };
    const v = () => asStaff(owner, (tx) => calendarVersion(tx, range));
    const v0 = await v();
    expect(await v()).toBe(v0);
    const a = await createAppointment(db, { artistId: dani, serviceId: svc, clientId: null, startsAt: zonedDateTime(day, "10:00") });
    const v1 = await v();
    expect(v1).not.toBe(v0);
    await moveAppointment(db, a.id, dani, zonedDateTime(day, "12:00"));
    const v2 = await v();
    expect(v2).not.toBe(v1);
    await db.update(appointments).set({ status: "cancelled" }).where(eq(appointments.id, a.id));
    expect(await v()).not.toBe(v2);
    // another day is not part of this range
    const other = await v();
    await createAppointment(db, { artistId: dani, serviceId: svc, clientId: null, startsAt: zonedDateTime(nextWeekday(4, 69), "10:00") });
    expect(await v()).toBe(other);
  });
});
