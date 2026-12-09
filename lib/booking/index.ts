/** Public online booking for social services: slots, holds with deposit, reschedule/cancel by link. */
import { and, asc, eq } from "drizzle-orm";
import type { Executor } from "../db";
import { appointments, artists, clients, services, workingHours } from "@/db/schema";
import { slotsForAnyArtist, dayWindow } from "../availability/slots";
import { busyByArtist, createAppointment, releaseExpiredHolds } from "../calendar";
import { bookingUrl, requestAppointmentDeposit, sendAppointmentConfirmation } from "../payments/service";
import { findOrCreateClient } from "../clients/match";
import { getSettings } from "../settings";
import { addDays, localDate, localTime, todayLocal } from "../time";
import { alertStaff } from "../notifications/email";
import { notifyClient } from "../notifications/notify";
import { fmtDate, fmtDateTime, fmtFor } from "../format";
import { CodedError } from "../errors";
import { asLocale, pick, type Locale } from "../i18n";
import { messages } from "@/messages/public";

export async function bookableServices(ex: Executor) {
  return ex.select().from(services).where(and(eq(services.active, true), eq(services.bookableOnline, true))).orderBy(asc(services.sort));
}

export async function availableSlots(ex: Executor, p: { serviceId: string; date: string; artistId?: string | null; excludeAppointmentId?: string }) {
  const s = await getSettings(ex);
  const today = todayLocal();
  if (p.date < today || p.date > addDays(today, s["booking.max_days_ahead"])) return { service: null, slots: [], artists: [] };
  const [svc] = await ex.select().from(services).where(eq(services.id, p.serviceId));
  if (!svc || !svc.active) return { service: null, slots: [], artists: [] };
  const pool = (await ex.select().from(artists).where(eq(artists.active, true)).orderBy(asc(artists.sort)))
    .filter((a) => a.skills.includes(svc.skillRequired) && a.level !== "ana_paula" && (!p.artistId || a.id === p.artistId));
  const ids = pool.map((a) => a.id);
  const hours = ids.length ? await ex.select().from(workingHours) : [];
  const w = dayWindow(p.date);
  const busy = await busyByArtist(ex, ids, w.start, w.end, p.excludeAppointmentId);
  const slots = slotsForAnyArtist(
    pool.map((a) => ({ artistId: a.id, hours: hours.filter((h) => h.artistId === a.id).map((h) => ({ weekday: h.weekday, startTime: h.startTime, endTime: h.endTime })), busy: busy[a.id] ?? [] })),
    { date: p.date, durationMin: svc.durationMin, bufferMin: svc.bufferMin, stepMin: s["booking.step_min"], now: new Date(), minNoticeMin: s["booking.min_notice_min"] },
  );
  return { service: svc, slots: slots.map((x) => ({ time: localTime(x.start), start: x.start.toISOString(), artistIds: x.artistIds })), artists: pool.map((a) => ({ id: a.id, name: a.name })) };
}

export class BookingError extends CodedError {}

export async function bookOnline(ex: Executor, p: {
  serviceId: string; date: string; time: string; artistId?: string | null;
  fullName: string; phone: string; email: string; instagram?: string; notes?: string; language?: Locale;
}) {
  await releaseExpiredHolds(ex);
  const s = await getSettings(ex);
  if (!s["booking.enabled"]) throw new BookingError("booking_paused");
  const { service, slots } = await availableSlots(ex, { serviceId: p.serviceId, date: p.date, artistId: p.artistId });
  if (!service || !service.bookableOnline) throw new BookingError("service_unavailable");
  const slot = slots.find((x) => x.time === p.time);
  if (!slot) throw new BookingError("slot_taken");
  const client = await findOrCreateClient(ex, { fullName: p.fullName, phone: p.phone, email: p.email, instagram: p.instagram, source: "online", language: p.language });
  const needsDeposit = service.depositType !== "none" && service.depositValue > 0;
  const appt = await createAppointment(ex, {
    artistId: slot.artistIds[0], serviceId: service.id, clientId: client.id, startsAt: new Date(slot.start), source: "online",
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
  const { slots } = await availableSlots(ex, { serviceId: row.a.serviceId, date, excludeAppointmentId: row.a.id });
  const slot = slots.find((x) => x.time === time);
  if (!slot) throw new BookingError("slot_taken");
  const artistId = slot.artistIds.includes(row.a.artistId) ? row.a.artistId : slot.artistIds[0];
  const start = new Date(slot.start);
  const dur = +row.a.endsAt - +row.a.startsAt;
  const buf = +row.a.blockedUntil - +row.a.endsAt;
  const before = `${fmtDate(row.a.startsAt)} ${localTime(row.a.startsAt)}`;
  await ex.update(appointments).set({ artistId, startsAt: start, endsAt: new Date(+start + dur), blockedUntil: new Date(+start + dur + buf) }).where(eq(appointments.id, row.a.id));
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
  const lang = asLocale(c?.language);
  await notifyClient(ex, "appointment_cancelled", c, { name: c?.fullName, service: row.s ? pick(lang, row.s.nameEs, row.s.nameEn) : messages(lang).pay.appointment, date: fmtFor(row.a.startsAt, "dayMonth", lang), time: fmtFor(row.a.startsAt, "time", lang), booking_url: bookingUrl(lang) }, lang);
  await alertStaff("Cita cancelada por la clienta", `${row.s?.nameEs ?? "Cita"} del ${fmtDateTime(row.a.startsAt)} con ${row.artist}. Revisa si hay anticipo que aplicar o devolver.`);
  return { date: localDate(row.a.startsAt) };
}

