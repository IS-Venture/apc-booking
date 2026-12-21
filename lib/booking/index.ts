/** Public online booking for social services: slots, holds with deposit, reschedule/cancel by link. */
import { and, asc, eq, gt, inArray, lt, ne, sql } from "drizzle-orm";
import type { Executor } from "../db";
import { appointments, artists, clients, servicePrices, services, workingHours } from "@/db/schema";
import { lowestPrice, servicePrice } from "../pricing/service-price";
import { serviceDeposit } from "../payments/schedule";
import { freeSlots, slotsForAnyArtist, dayWindow } from "../availability/slots";
import { busyByArtist, createAppointment, recordAppointmentChange, releaseExpiredHolds } from "../calendar";
import { bookingUrl, requestAppointmentDeposit, sendAppointmentConfirmation } from "../payments/service";
import { findOrCreateClient } from "../clients/match";
import { getSettings } from "../settings";
import { localDate, localTime, todayLocal, weekdayOf } from "../time";
import { bookingMaxDate } from "./window";
import { alertStaff } from "../notifications/email";
import { noticeLocale, notifyClient } from "../notifications/notify";
import { fmtDate, fmtDateTime, fmtFor } from "../format";
import { CodedError } from "../errors";
import { asLocale, pick, type Locale } from "../i18n";
import { messages } from "@/messages/public";

export async function bookableServices(ex: Executor) {
  return ex.select().from(services).where(and(eq(services.active, true), eq(services.bookableOnline, true))).orderBy(asc(services.sort));
}

/** Artists clients can book online for a service: active, with the skill; never Ana Paula (she is booked by the studio). */
async function onlinePool(ex: Executor, skill: string) {
  return (await ex.select().from(artists).where(eq(artists.active, true)).orderBy(asc(artists.sort), asc(artists.name)))
    .filter((a) => a.skills.includes(skill) && a.level !== "ana_paula");
}

/** Public URL of an artist's photo; the version changes when the photo does, so browsers refetch it. */
export function artistPhotoUrl(a: { id: string; photoFile: string | null }): string | null {
  return a.photoFile ? `/api/public/artist-photo/${a.id}?v=${a.photoFile.replace(/[^a-z0-9]/gi, "").slice(-10)}` : null;
}

const depositOf = (svc: typeof services.$inferSelect, priceCents: number) =>
  serviceDeposit(priceCents, svc.depositType, svc.depositType === "fixed" ? svc.depositValue * 100 : svc.depositValue);

/** Services for the booking page with the price range across the artists who can do them. */
export async function bookingCatalog(ex: Executor) {
  const svcs = await bookableServices(ex);
  const rows = svcs.length ? await ex.select().from(servicePrices).where(inArray(servicePrices.serviceId, svcs.map((x) => x.id))) : [];
  const team = (await ex.select().from(artists).where(eq(artists.active, true))).filter((a) => a.level !== "ana_paula");
  return svcs.map((svc) => {
    const able = team.filter((a) => a.skills.includes(svc.skillRequired));
    const fromCents = lowestPrice(svc, able, rows);
    const toCents = able.length ? Math.max(...able.map((a) => servicePrice(svc, a, rows))) : svc.priceCents;
    return { service: svc, fromCents, toCents };
  });
}

export type ArtistOption = {
  id: string; name: string; color: string; photoUrl: string | null;
  priceCents: number; depositCents: number;
  slots: { time: string; start: string }[];
};

/**
 * Free times on a date. `artists` lists each artist who can do the service with her price,
 * deposit and own times (the booking page); `slots` is the union with the artists free at each
 * time (staff tools and tests).
 */
export async function availableSlots(ex: Executor, p: { serviceId: string; date: string; artistId?: string | null; excludeAppointmentId?: string }) {
  const s = await getSettings(ex);
  const today = todayLocal();
  const none = { service: null, slots: [] as { time: string; start: string; artistIds: string[] }[], artists: [] as ArtistOption[] };
  const [svc] = await ex.select().from(services).where(eq(services.id, p.serviceId));
  if (!svc || !svc.active) return none;
  if (p.date < today || p.date > bookingMaxDate(today, svc.maxMonthsAhead, s["booking.max_days_ahead"])) return none;
  const pool = (await onlinePool(ex, svc.skillRequired)).filter((a) => !p.artistId || a.id === p.artistId);
  const ids = pool.map((a) => a.id);
  const hours = ids.length ? await ex.select().from(workingHours).where(inArray(workingHours.artistId, ids)) : [];
  const rows = ids.length ? await ex.select().from(servicePrices).where(eq(servicePrices.serviceId, svc.id)) : [];
  const w = dayWindow(p.date);
  const busy = await busyByArtist(ex, ids, w.start, w.end, p.excludeAppointmentId);
  const base = { date: p.date, durationMin: svc.durationMin, bufferMin: svc.bufferMin, stepMin: s["booking.step_min"], now: new Date(), minNoticeMin: s["booking.min_notice_min"] };
  const input = pool.map((a) => ({ artistId: a.id, hours: hours.filter((h) => h.artistId === a.id).map((h) => ({ weekday: h.weekday, startTime: h.startTime, endTime: h.endTime })), busy: busy[a.id] ?? [] }));
  const union = slotsForAnyArtist(input, base);
  const options: ArtistOption[] = pool.map((a, i) => {
    const price = servicePrice(svc, a, rows);
    return {
      id: a.id, name: a.name, color: a.color, photoUrl: artistPhotoUrl(a), priceCents: price, depositCents: depositOf(svc, price),
      slots: freeSlots({ ...base, hours: input[i].hours, busy: input[i].busy }).map((x) => ({ time: localTime(x), start: x.toISOString() })),
    };
  });
  return { service: svc, slots: union.map((x) => ({ time: localTime(x.start), start: x.start.toISOString(), artistIds: x.artistIds })), artists: options };
}

export class BookingError extends CodedError {}

export async function bookOnline(ex: Executor, p: {
  serviceId: string; date: string; time: string; artistId?: string | null;
  fullName: string; phone: string; email: string; instagram?: string; notes?: string; language?: Locale;
}) {
  await releaseExpiredHolds(ex);
  const s = await getSettings(ex);
  if (!s["booking.enabled"]) throw new BookingError("booking_paused");
  // prices differ per artist, so the client always picks one: there is no "any artist"
  if (!p.artistId) throw new BookingError("artist_required");
  const { service, artists: options } = await availableSlots(ex, { serviceId: p.serviceId, date: p.date, artistId: p.artistId });
  if (!service || !service.bookableOnline) throw new BookingError("service_unavailable");
  const artist = options.find((a) => a.id === p.artistId);
  const slot = artist?.slots.find((x) => x.time === p.time);
  if (!artist || !slot) throw new BookingError("slot_taken");
  const client = await findOrCreateClient(ex, { fullName: p.fullName, phone: p.phone, email: p.email, instagram: p.instagram, source: "online", language: p.language });
  const needsDeposit = artist.depositCents > 0;
  const appt = await createAppointment(ex, {
    artistId: artist.id, serviceId: service.id, priceCents: artist.priceCents, clientId: client.id, startsAt: new Date(slot.start), source: "online",
    status: needsDeposit ? "held" : "confirmed", holdExpiresAt: needsDeposit ? new Date(Date.now() + s["booking.hold_minutes"] * 60_000) : null, notes: p.notes || null,
  });
  if (needsDeposit) {
    const inst = await requestAppointmentDeposit(ex, appt.id, { send: false });
    return { appointment: appt, payToken: inst.publicToken, manageToken: appt.manageToken };
  }
  await sendAppointmentConfirmation(ex, appt.id);
  await alertStaff("Nueva cita en línea", `${client.fullName} · ${service.nameEs} · ${fmtDateTime(appt.startsAt)}`);
  return { appointment: appt, payToken: null, manageToken: appt.manageToken };
}

export async function loadByManageToken(ex: Executor, token: string) {
  const [row] = await ex.select({ a: appointments, s: services, artist: artists.name }).from(appointments)
    .leftJoin(services, eq(services.id, appointments.serviceId)).leftJoin(artists, eq(artists.id, appointments.artistId))
    .where(eq(appointments.manageToken, token));
  return row ?? null;
}

export type ChangeCheck = { ok: true } | { ok: false; code: "bridal_appointment" | "not_changeable" | "too_late"; vars?: Record<string, number> };

export function canChange(a: { startsAt: Date; status: string; bridalBookingId: string | null }, cutoffHours: number, now = new Date()): ChangeCheck {
  if (a.bridalBookingId) return { ok: false, code: "bridal_appointment" };
  if (!["held", "confirmed"].includes(a.status)) return { ok: false, code: "not_changeable" };
  if (+a.startsAt - +now < cutoffHours * 3_600_000) return { ok: false, code: "too_late", vars: { hours: cutoffHours } };
  return { ok: true };
}

export async function rescheduleByToken(ex: Executor, token: string, date: string, time: string) {
  const row = await loadByManageToken(ex, token);
  if (!row?.a.serviceId) throw new BookingError("not_found");
  const s = await getSettings(ex);
  const chk = canChange(row.a, s["booking.cancel_cutoff_hours"]);
  if (!chk.ok) throw new BookingError(chk.code, chk.vars);
  // same artist: the price (and any deposit paid) were for her
  const { artists: options } = await availableSlots(ex, { serviceId: row.a.serviceId, date, artistId: row.a.artistId, excludeAppointmentId: row.a.id });
  const slot = options[0]?.slots.find((x) => x.time === time);
  if (!slot) throw new BookingError("slot_taken");
  const artistId = row.a.artistId;
  const start = new Date(slot.start);
  const dur = +row.a.endsAt - +row.a.startsAt;
  const buf = +row.a.blockedUntil - +row.a.endsAt;
  const before = `${fmtDate(row.a.startsAt)} ${localTime(row.a.startsAt)}`;
  const endsAt = new Date(+start + dur);
  await ex.update(appointments).set({ artistId, startsAt: start, endsAt, blockedUntil: new Date(+endsAt + buf), reminderSentAt: +start === +row.a.startsAt ? row.a.reminderSentAt : null }).where(eq(appointments.id, row.a.id));
  await recordAppointmentChange(ex, row.a.id, row.a, { startsAt: start, endsAt, artistId }, { staffId: null, source: "client" });
  await sendAppointmentConfirmation(ex, row.a.id);
  await alertStaff("Cita reagendada por la clienta", `${row.s?.nameEs ?? "Cita"}: ${before} → ${fmtDate(date)} ${time}.`);
}

export async function cancelByToken(ex: Executor, token: string) {
  const row = await loadByManageToken(ex, token);
  if (!row) throw new BookingError("not_found");
  const s = await getSettings(ex);
  const chk = canChange(row.a, s["booking.cancel_cutoff_hours"]);
  if (!chk.ok) throw new BookingError(chk.code, chk.vars);
  await ex.update(appointments).set({ status: "cancelled", cancelledReason: "client_online", holdExpiresAt: null }).where(eq(appointments.id, row.a.id));
  const [c] = row.a.clientId ? await ex.select().from(clients).where(eq(clients.id, row.a.clientId)) : [];
  const lang = await noticeLocale(ex, "appointment_cancelled", asLocale(c?.language));
  await notifyClient(ex, "appointment_cancelled", c, { name: c?.fullName, service: row.s ? pick(lang, row.s.nameEs, row.s.nameEn) : messages(lang).pay.appointment, date: fmtFor(row.a.startsAt, "dayMonth", lang), time: fmtFor(row.a.startsAt, "time", lang), booking_url: bookingUrl(lang) }, lang);
  await alertStaff("Cita cancelada por la clienta", `${row.s?.nameEs ?? "Cita"} del ${fmtDateTime(row.a.startsAt)} con ${row.artist}. Revisa si hay anticipo que aplicar o devolver.`);
  return { date: localDate(row.a.startsAt) };
}


export type StaffDayArtist = {
  id: string; name: string; color: string; priceCents: number | null; depositCents: number;
  slots: string[];
  /** why she has no free time: not working that weekday, or the day is full */
  reason?: "off" | "full";
  /** her weddings that day, to explain a full day */
  weddings: number;
};

/**
 * Free times on a date for staff booking (Nueva cita): every active artist with the skill,
 * Ana Paula included, without the online booking window or notice. Without a service it is a
 * free block of `durationMin` and every artist is listed. Times in the past are left out.
 */
export async function staffDaySlots(ex: Executor, p: { date: string; serviceId?: string | null; durationMin?: number }): Promise<StaffDayArtist[]> {
  const s = await getSettings(ex);
  const [svc] = p.serviceId ? await ex.select().from(services).where(eq(services.id, p.serviceId)) : [];
  const team = (await ex.select().from(artists).where(eq(artists.active, true)).orderBy(asc(artists.sort), asc(artists.name)))
    .filter((a) => !svc || a.skills.includes(svc.skillRequired));
  const ids = team.map((a) => a.id);
  if (!ids.length) return [];
  const hours = await ex.select().from(workingHours).where(inArray(workingHours.artistId, ids));
  const rows = svc ? await ex.select().from(servicePrices).where(eq(servicePrices.serviceId, svc.id)) : [];
  const w = dayWindow(p.date);
  const busy = await busyByArtist(ex, ids, w.start, w.end);
  const weddings = await ex.select({ artistId: appointments.artistId }).from(appointments)
    .where(and(inArray(appointments.artistId, ids), sql`${appointments.bridalBookingId} is not null`, lt(appointments.startsAt, w.end), gt(appointments.endsAt, w.start), ne(appointments.status, "cancelled")));
  const durationMin = p.durationMin && p.durationMin > 0 ? p.durationMin : svc?.durationMin ?? 60;
  const base = { date: p.date, durationMin, bufferMin: svc?.bufferMin ?? 0, stepMin: s["booking.step_min"], now: new Date(), minNoticeMin: 0 };
  const weekday = weekdayOf(p.date);
  return team.map((a) => {
    const own = hours.filter((h) => h.artistId === a.id).map((h) => ({ weekday: h.weekday, startTime: h.startTime, endTime: h.endTime }));
    const slots = freeSlots({ ...base, hours: own, busy: busy[a.id] ?? [] }).map((x) => localTime(x));
    const price = svc ? servicePrice(svc, a, rows) : null;
    return {
      id: a.id, name: a.name, color: a.color, priceCents: price, depositCents: svc && price !== null ? depositOf(svc, price) : 0, slots,
      reason: slots.length ? undefined : own.some((h) => h.weekday === weekday) ? "full" : "off",
      weddings: weddings.filter((x) => x.artistId === a.id).length,
    };
  });
}
