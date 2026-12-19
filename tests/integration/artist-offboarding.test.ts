import { afterAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { asStaff, db } from "@/lib/db";
import { appointmentChanges, appointments, artists, staffUsers, timeOff, workingHours } from "@/db/schema";
import { createAppointment, loadCalendar, moveAppointment } from "@/lib/calendar";
import { countUpcoming, deactivateArtist, reassignUpcoming, upcomingForArtist } from "@/lib/admin/artist-offboarding";
import { zonedDateTime } from "@/lib/time";
import { serviceId, staffId, nextWeekday, uniq } from "./helpers";

const created: string[] = [];
async function newArtist(skills = ["makeup"]) {
  const [a] = await db.insert(artists).values({ name: uniq("Artista "), level: "team", skills, color: "#888888" }).returning();
  created.push(a.id);
  await db.insert(workingHours).values([1, 2, 3, 4, 5, 6, 0].map((weekday) => ({ artistId: a.id, weekday, startTime: "08:00", endTime: "20:00" })));
  return a;
}

describe("an artist leaving", () => {
  // the artists made here must not appear in other files' booking pools or bride forms
  afterAll(async () => {
    if (created.length) await db.update(artists).set({ active: false }).where(inArray(artists.id, created));
  });

  it("cannot be deactivated while she has upcoming appointments", async () => {
    const owner = await staffId("ines@example.com");
    const a = await newArtist();
    await createAppointment(db, { artistId: a.id, serviceId: await serviceId("Maquillaje social"), clientId: null, startsAt: zonedDateTime(nextWeekday(2, 40), "10:00") });
    expect(await countUpcoming(db, a.id)).toBe(1);
    await expect(asStaff(owner, (tx) => deactivateArtist(tx, a.id, owner))).rejects.toThrow(/1 cita próxima/);
  });

  it("moves her upcoming appointments, keeps clashes with her, records the change", async () => {
    const owner = await staffId("ines@example.com");
    const svc = await serviceId("Maquillaje social");
    const from = await newArtist();
    const to = await newArtist();
    const day = nextWeekday(3, 41);
    const free = await createAppointment(db, { artistId: from.id, serviceId: svc, clientId: null, startsAt: zonedDateTime(day, "09:00") });
    const clash = await createAppointment(db, { artistId: from.id, serviceId: svc, clientId: null, startsAt: zonedDateTime(day, "13:00") });
    const offDay = await createAppointment(db, { artistId: from.id, serviceId: svc, clientId: null, startsAt: zonedDateTime(day, "17:00") });
    await createAppointment(db, { artistId: to.id, serviceId: svc, clientId: null, startsAt: zonedDateTime(day, "13:30") });
    await db.insert(timeOff).values({ artistId: to.id, startsAt: zonedDateTime(day, "16:30"), endsAt: zonedDateTime(day, "20:00"), kind: "time_off" });
    // a past appointment stays with her (history)
    const past = await createAppointment(db, { artistId: from.id, serviceId: svc, clientId: null, startsAt: new Date(Date.now() - 3 * 86_400_000) });

    const r = await asStaff(owner, (tx) => reassignUpcoming(tx, from.id, to.id, { staffId: owner, reason: "dejó el estudio" }));
    expect(r.moved).toEqual([free.id]);
    expect(r.skipped).toEqual(expect.arrayContaining([{ id: clash.id, reason: "busy" }, { id: offDay.id, reason: "time_off" }]));
    const [moved] = await db.select().from(appointments).where(eq(appointments.id, free.id));
    expect(moved.artistId).toBe(to.id);
    expect(+moved.startsAt).toBe(+free.startsAt);
    expect(moved.priceCents).toBe(free.priceCents);
    const [ch] = await db.select().from(appointmentChanges).where(eq(appointmentChanges.appointmentId, free.id));
    expect(ch).toMatchObject({ source: "reassign", oldArtistId: from.id, newArtistId: to.id, reason: "dejó el estudio", changedBy: owner });
    const [p] = await db.select().from(appointments).where(eq(appointments.id, past.id));
    expect(p.artistId).toBe(from.id);
    expect((await upcomingForArtist(db, from.id)).map((x) => x.id).sort()).toEqual([clash.id, offDay.id].sort());
  });

  it("does not give a service to an artist without the skill, nor move to an inactive artist", async () => {
    const owner = await staffId("ines@example.com");
    const from = await newArtist(["makeup", "brows"]);
    const to = await newArtist(["makeup"]);
    const brows = await createAppointment(db, { artistId: from.id, serviceId: await serviceId("Diseño de cejas"), clientId: null, startsAt: zonedDateTime(nextWeekday(4, 42), "10:00") });
    const r = await asStaff(owner, (tx) => reassignUpcoming(tx, from.id, to.id, { staffId: owner }));
    expect(r.skipped).toEqual([{ id: brows.id, reason: "skill" }]);
    await db.update(artists).set({ active: false }).where(eq(artists.id, to.id));
    await expect(asStaff(owner, (tx) => reassignUpcoming(tx, from.id, to.id, { staffId: owner }))).rejects.toThrow(/inactiva/);
    await expect(asStaff(owner, (tx) => moveAppointment(tx, brows.id, to.id, brows.startsAt, { staffId: owner }))).rejects.toThrow(/inactiva/);
  });

  it("deactivating her switches off her artist login but not an owner linked to her", async () => {
    const owner = await staffId("ines@example.com");
    const a = await newArtist();
    const [artistUser] = await db.insert(staffUsers).values({ email: `${uniq("a")}@example.com`, name: "Artista", role: "artist", artistId: a.id }).returning();
    const [ownerUser] = await db.insert(staffUsers).values({ email: `${uniq("o")}@example.com`, name: "Dueña", role: "owner", artistId: a.id }).returning();
    try {
      expect(await asStaff(owner, (tx) => deactivateArtist(tx, a.id, owner))).toBe(1);
      const [au] = await db.select().from(staffUsers).where(eq(staffUsers.id, artistUser.id));
      expect(au.active).toBe(false);
      expect(au.sessionVersion).toBe(artistUser.sessionVersion + 1);
      const [ou] = await db.select().from(staffUsers).where(eq(staffUsers.id, ownerUser.id));
      expect(ou.active).toBe(true);
      const [row] = await db.select().from(artists).where(eq(artists.id, a.id));
      expect(row.active).toBe(false);
    } finally {
      // other files count the active owners (e.g. "keeps at least one owner"): leave none behind
      await db.update(staffUsers).set({ active: false }).where(eq(staffUsers.id, ownerUser.id));
    }
  });

  it("the calendar keeps an inactive artist's column while she has appointments in the range", async () => {
    const svc = await serviceId("Maquillaje social");
    const a = await newArtist();
    const day = nextWeekday(5, 43);
    await createAppointment(db, { artistId: a.id, serviceId: svc, clientId: null, startsAt: zonedDateTime(day, "11:00") });
    await db.update(artists).set({ active: false }).where(eq(artists.id, a.id));
    const range = { from: zonedDateTime(day, "00:00"), to: zonedDateTime(day, "23:59") };
    const cal = await loadCalendar(db, range);
    expect(cal.artists.map((x) => x.id)).toContain(a.id);
    expect(cal.appts.filter((x) => x.a.artistId === a.id)).toHaveLength(1);
    const otherDay = await loadCalendar(db, { from: zonedDateTime(nextWeekday(5, 50), "00:00"), to: zonedDateTime(nextWeekday(5, 50), "23:59") });
    expect(otherDay.artists.map((x) => x.id)).not.toContain(a.id);
    const [still] = await db.select().from(appointments).where(and(eq(appointments.artistId, a.id)));
    expect(still).toBeTruthy();
  });
});
