/**
 * When an artist leaves: list her upcoming appointments, move them to another artist, then
 * deactivate her profile together with her login. Runs inside asStaff (owner).
 */
import { and, asc, eq, gt, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { Executor } from "../db";
import { isOverlapViolation } from "../db";
import { recordAppointmentChange } from "../calendar";
import { sendRescheduleNotice } from "../payments/service";
import { audit } from "../audit";
import { appointments, artists, bridalBookingArtists, clients, services, staffUsers, timeOff } from "@/db/schema";

/** Held (not expired) or confirmed appointments that have not ended yet. */
function upcomingWhere(artistId: string, now: Date) {
  return and(
    eq(appointments.artistId, artistId), gt(appointments.endsAt, now),
    or(eq(appointments.status, "confirmed"), and(eq(appointments.status, "held"), or(isNull(appointments.holdExpiresAt), gt(appointments.holdExpiresAt, now)))),
  );
}

export async function upcomingForArtist(ex: Executor, artistId: string, now = new Date()) {
  return ex.select({
    id: appointments.id, startsAt: appointments.startsAt, endsAt: appointments.endsAt, status: appointments.status,
    bridal: sql<boolean>`${appointments.bridalBookingId} is not null`, clientName: clients.fullName,
    serviceName: services.nameEs, serviceNameEn: services.nameEn,
  }).from(appointments)
    .leftJoin(clients, eq(clients.id, appointments.clientId))
    .leftJoin(services, eq(services.id, appointments.serviceId))
    .where(upcomingWhere(artistId, now))
    .orderBy(asc(appointments.startsAt));
}

export async function countUpcoming(ex: Executor, artistId: string, now = new Date()): Promise<number> {
  const [r] = await ex.select({ n: sql<number>`count(*)::int` }).from(appointments).where(upcomingWhere(artistId, now));
  return r?.n ?? 0;
}

export type SkipReason = "busy" | "time_off" | "skill" | "same_wedding";
export type ReassignResult = { moved: string[]; skipped: { id: string; reason: SkipReason }[] };

/**
 * Moves every upcoming appointment of `fromId` to `toId`, same time, same price. Each one is moved
 * on its own (savepoint): those that clash with the other artist's appointments or time off, need a
 * skill she does not have, or are a wedding she already works on, stay with `fromId` and are reported.
 */
export async function reassignUpcoming(ex: Executor, fromId: string, toId: string, by: { staffId: string; reason?: string | null; notify?: boolean }, now = new Date()): Promise<ReassignResult> {
  if (fromId === toId) throw new Error("Elige otra artista.");
  const [to] = await ex.select().from(artists).where(eq(artists.id, toId));
  if (!to?.active) throw new Error("Esa artista está inactiva; elige otra.");
  const list = await ex.select({ a: appointments, skill: services.skillRequired }).from(appointments)
    .leftJoin(services, eq(services.id, appointments.serviceId))
    .where(upcomingWhere(fromId, now)).orderBy(asc(appointments.startsAt));
  const out: ReassignResult = { moved: [], skipped: [] };
  for (const { a, skill } of list) {
    if (skill && !to.skills.includes(skill)) { out.skipped.push({ id: a.id, reason: "skill" }); continue; }
    const [off] = await ex.select({ id: timeOff.id }).from(timeOff)
      .where(and(eq(timeOff.artistId, toId), lt(timeOff.startsAt, a.blockedUntil), gt(timeOff.endsAt, a.startsAt))).limit(1);
    if (off) { out.skipped.push({ id: a.id, reason: "time_off" }); continue; }
    if (a.bridalBookingId) {
      const [already] = await ex.select({ id: bridalBookingArtists.id }).from(bridalBookingArtists)
        .where(and(eq(bridalBookingArtists.bridalBookingId, a.bridalBookingId), eq(bridalBookingArtists.artistId, toId))).limit(1);
      if (already) { out.skipped.push({ id: a.id, reason: "same_wedding" }); continue; }
    }
    try {
      await ex.transaction(async (sp) => {
        await sp.update(appointments).set({ artistId: toId }).where(eq(appointments.id, a.id));
        if (a.bridalBookingId) {
          await sp.update(bridalBookingArtists).set({ artistId: toId })
            .where(and(eq(bridalBookingArtists.bridalBookingId, a.bridalBookingId), eq(bridalBookingArtists.artistId, fromId)));
        }
        await recordAppointmentChange(sp, a.id, a, { startsAt: a.startsAt, endsAt: a.endsAt, artistId: toId }, { staffId: by.staffId, source: "reassign", reason: by.reason });
      });
    } catch (e) {
      if (isOverlapViolation(e)) { out.skipped.push({ id: a.id, reason: "busy" }); continue; }
      throw e;
    }
    out.moved.push(a.id);
    if (by.notify && a.clientId && !a.bridalBookingId) await sendRescheduleNotice(ex, a.id, a.startsAt);
  }
  return out;
}

/**
 * Switches the artist off: no longer offered for bookings, brides or new appointments. Refused
 * while she still has upcoming appointments. Her artist logins are switched off too (their
 * sessions end); staff with another role linked to her profile, such as the owner, keep theirs.
 */
export async function deactivateArtist(ex: Executor, artistId: string, staffId: string, now = new Date()) {
  const n = await countUpcoming(ex, artistId, now);
  if (n > 0) throw new Error(n === 1 ? "Todavía tiene 1 cita próxima. Muévela o cancélala antes de desactivarla." : `Todavía tiene ${n} citas próximas. Muévelas o cancélalas antes de desactivarla.`);
  const [before] = await ex.select().from(artists).where(eq(artists.id, artistId));
  if (!before) throw new Error("Artista no encontrada");
  await ex.update(artists).set({ active: false }).where(eq(artists.id, artistId));
  await audit(ex, staffId, "update", "artists", artistId, { active: before.active }, { active: false });
  return deactivateArtistLogins(ex, artistId, staffId);
}

export async function deactivateArtistLogins(ex: Executor, artistId: string, staffId: string) {
  const users = await ex.update(staffUsers).set({ active: false, sessionVersion: sql`${staffUsers.sessionVersion} + 1` })
    .where(and(eq(staffUsers.artistId, artistId), eq(staffUsers.role, "artist"), eq(staffUsers.active, true), ne(staffUsers.id, staffId)))
    .returning({ id: staffUsers.id });
  for (const u of users) await audit(ex, staffId, "update", "staff_users", u.id, { active: true }, { active: false });
  return users.length;
}
