/** Appointments booked online together (makeup + hair): one payment, one confirmation, one link. */
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Executor } from "../db";
import { appointments, artists, services } from "@/db/schema";
import { localDate, localTime } from "../time";
import { clock } from "../clock";
import { pick, type Locale } from "../i18n";
import { listNames } from "../pricing/quote";
import { messages } from "@/messages/public";

export type Appointment = typeof appointments.$inferSelect;

/**
 * The live appointments of a booking, in time order: the given one and those booked with it that
 * are still held or confirmed on the same day (one the studio moved to another day goes its own way).
 * Empty when none is live any more.
 */
export async function liveBooking(ex: Executor, a: Appointment): Promise<Appointment[]> {
  const live = (x: Appointment) => x.status === "held" || x.status === "confirmed";
  if (!a.bookingGroupId) return live(a) ? [a] : [];
  const all = await ex.select().from(appointments)
    .where(and(eq(appointments.bookingGroupId, a.bookingGroupId), inArray(appointments.status, ["held", "confirmed"])))
    .orderBy(asc(appointments.startsAt), asc(appointments.id));
  return all.filter((x) => localDate(x.startsAt) === localDate(a.startsAt));
}

export type BookedPart = { appointment: Appointment; service: string; artist: string };

/** Service and artist names of appointments, in the client's language and the order given. */
export async function bookedParts(ex: Executor, list: Appointment[], locale: Locale): Promise<BookedPart[]> {
  if (!list.length) return [];
  const rows = await ex.select({ id: appointments.id, nameEs: services.nameEs, nameEn: services.nameEn, artist: artists.name }).from(appointments)
    .leftJoin(services, eq(services.id, appointments.serviceId)).leftJoin(artists, eq(artists.id, appointments.artistId))
    .where(inArray(appointments.id, list.map((a) => a.id)));
  return list.map((a) => {
    const r = rows.find((x) => x.id === a.id);
    return { appointment: a, service: pick(locale, r?.nameEs, r?.nameEn) ?? messages(locale).pay.appointment, artist: r?.artist ?? "" };
  });
}

/** {{service}} and {{artist}} for a notice: "Maquillaje social y Peinado", "Carla (Maquillaje social, 10:00) y Héctor (Peinado, 11:15)". */
export function partsText(parts: BookedPart[], locale: Locale): { service: string; artist: string } {
  if (parts.length === 1) return { service: parts[0].service, artist: parts[0].artist };
  return {
    service: listNames(parts.map((p) => p.service), locale),
    artist: listNames(parts.map((p) => `${p.artist} (${p.service}, ${clock(localTime(p.appointment.startsAt), locale)})`), locale),
  };
}
