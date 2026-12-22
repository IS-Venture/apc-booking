/** Public online booking for social services: slots, holds with deposit, reschedule/cancel by link. */
import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, inArray, lt, ne, sql } from "drizzle-orm";
import type { Executor } from "../db";
import { appointments, artists, clients, serviceCombos, servicePrices, services, workingHours } from "@/db/schema";
import { lowestPrice, servicePrice } from "../pricing/service-price";
import { serviceDeposit } from "../payments/schedule";
import { freeSlots, isSlotFree, slotsForAnyArtist, dayWindow } from "../availability/slots";
import { isOneVisit, placeAddOn, plansTogether, type Placed, type Timing } from "../availability/together";
import { MAX_TOGETHER, suggestedServices } from "./combos";
import { bookedParts, liveBooking, partsText, type Appointment } from "./group";
import { listNames } from "../pricing/quote";
import { busyByArtist, createAppointment, recordAppointmentChange, releaseExpiredHolds } from "../calendar";
import { bookingUrl, requestAppointmentDeposit, sendAppointmentConfirmation } from "../payments/service";
import { findOrCreateClient } from "../clients/match";
import { getSettings } from "../settings";
import { localDate, localTime, todayLocal, weekdayOf, zonedDateTime } from "../time";
import { bookingMaxDate } from "./window";
import { alertStaff } from "../notifications/email";
import { noticeLocale, notifyClient } from "../notifications/notify";
import { fmtDate, fmtDateTime, fmtFor } from "../format";
import { CodedError } from "../errors";
import { asLocale, type Locale } from "../i18n";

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

export type ArtistChoice = { id: string; name: string; color: string; photoUrl: string | null; priceCents: number; depositCents: number };
export type ArtistOption = ArtistChoice & { slots: { time: string; start: string }[] };

export async function activeCombos(ex: Executor) {
  return ex.select().from(serviceCombos).where(eq(serviceCombos.active, true)).orderBy(asc(serviceCombos.sort), asc(serviceCombos.nameEs));
}

type ServiceRow = typeof services.$inferSelect;
/** One service of a visit: how long it takes and, when already chosen, with whom. */
type PartInput = { service: ServiceRow; artistId?: string | null; durationMin?: number; bufferMin?: number };

/** Is a day inside every service's booking window? */
const dayOpen = (svcs: ServiceRow[], date: string, today: string, defaultDays: number) =>
  date >= today && svcs.every((x) => date <= bookingMaxDate(today, x.maxMonthsAhead, defaultDays));

/** Who can do each service that day, with her hours, what is on her calendar, price and deposit. Null when the day is not open. */
async function loadDay(ex: Executor, p: { date: string; parts: PartInput[]; exclude?: string[] }) {
  const s = await getSettings(ex);
  const svcs = p.parts.map((x) => x.service);
  if (!svcs.length || svcs.some((x) => !x.active) || !dayOpen(svcs, p.date, todayLocal(), s["booking.max_days_ahead"])) return null;
  const pools = await Promise.all(p.parts.map(async (x) => (await onlinePool(ex, x.service.skillRequired)).filter((a) => !x.artistId || a.id === x.artistId)));
  const ids = [...new Set(pools.flat().map((a) => a.id))];
  const hours = ids.length ? await ex.select().from(workingHours).where(inArray(workingHours.artistId, ids)) : [];
  const rows = ids.length ? await ex.select().from(servicePrices).where(inArray(servicePrices.serviceId, svcs.map((x) => x.id))) : [];
  const w = dayWindow(p.date);
  const busy = await busyByArtist(ex, ids, w.start, w.end, p.exclude);
  const base = { date: p.date, stepMin: s["booking.step_min"], now: new Date(), minNoticeMin: s["booking.min_notice_min"] };
  const parts = p.parts.map((x, i) => ({
    service: x.service, durationMin: x.durationMin ?? x.service.durationMin, bufferMin: x.bufferMin ?? x.service.bufferMin,
    artists: pools[i].map((a) => ({
      artistId: a.id, busy: busy[a.id] ?? [],
      hours: hours.filter((h) => h.artistId === a.id).map((h) => ({ weekday: h.weekday, startTime: h.startTime, endTime: h.endTime })),
    })),
    choices: pools[i].map((a): ArtistChoice => {
      const price = servicePrice(x.service, a, rows);
      return { id: a.id, name: a.name, color: a.color, photoUrl: artistPhotoUrl(a), priceCents: price, depositCents: depositOf(x.service, price) };
    }),
  }));
  return { base, parts, timing: s["booking.together_timing"] as Timing };
}

/** The services with these ids, in that order; null when one does not exist. */
async function servicesById(ex: Executor, ids: string[]): Promise<ServiceRow[] | null> {
  if (!ids.length) return null;
  const rows = await ex.select().from(services).where(inArray(services.id, ids));
  const list = ids.map((id) => rows.find((x) => x.id === id));
  return list.every((x) => !!x) ? (list as ServiceRow[]) : null;
}

/**
 * Free times on a date for one service. `artists` lists each artist who can do it with her price,
 * deposit and own times; `slots` is the union with the artists free at each time (staff tools and tests).
 */
export async function availableSlots(ex: Executor, p: { serviceId: string; date: string; artistId?: string | null; excludeAppointmentId?: string }) {
  const [service] = (await servicesById(ex, [p.serviceId])) ?? [];
  const day = service ? await loadDay(ex, { date: p.date, parts: [{ service, artistId: p.artistId }], exclude: p.excludeAppointmentId ? [p.excludeAppointmentId] : [] }) : null;
  if (!day) return { service: null, slots: [] as { time: string; start: string; artistIds: string[] }[], artists: [] as ArtistOption[] };
  const [part] = day.parts;
  const q = { ...day.base, durationMin: part.durationMin, bufferMin: part.bufferMin };
  return {
    service,
    slots: slotsForAnyArtist(part.artists, q).map((x) => ({ time: localTime(x.start), start: x.start.toISOString(), artistIds: x.artistIds })),
    artists: part.choices.map((c, i): ArtistOption => ({
      ...c, slots: freeSlots({ ...q, hours: part.artists[i].hours, busy: part.artists[i].busy }).map((x) => ({ time: localTime(x), start: x.toISOString() })),
    })),
  };
}

export type VisitOptions = {
  /** per service, in the order asked: who can do it, and her price and deposit */
  parts: { serviceId: string; artists: ArtistChoice[] }[];
  /** each choice of artists (one per service) and, per time the visit can start, when each service starts ("HH:mm") */
  plans: { artistIds: string[]; starts: string[] }[];
};

/** What the booking page offers for one or more services on a date: only times when every service has an artist free. */
export async function visitOptions(ex: Executor, p: { serviceIds: string[]; date: string }): Promise<VisitOptions> {
  const svcs = p.serviceIds.length <= MAX_TOGETHER ? await servicesById(ex, p.serviceIds) : null;
  const day = svcs?.every((x) => x.bookableOnline) ? await loadDay(ex, { date: p.date, parts: svcs.map((service) => ({ service })) }) : null;
  if (!day) return { parts: [], plans: [] };
  return {
    parts: day.parts.map((x) => ({ serviceId: x.service.id, artists: x.choices })),
    plans: plansTogether(day.parts, day.base, day.timing).map((x) => ({ artistIds: x.artistIds, starts: x.starts.map((t) => localTime(t)) })),
  };
}

/** A service chosen on the booking page: with whom and when ("HH:mm"). */
export type VisitItem = { serviceId: string; artistId: string; time: string };

const placedOf = (date: string, items: VisitItem[], parts: { durationMin: number; bufferMin: number }[]): Placed[] =>
  items.map((x, i) => ({ artistId: x.artistId, start: zonedDateTime(date, x.time), durationMin: parts[i].durationMin, bufferMin: parts[i].bufferMin }));

export type Suggestion = { serviceId: string; artists: (ArtistChoice & { time: string })[] };

/**
 * Other services to offer before the booking ends (see suggestedServices), only those with an
 * artist free next to the times already chosen, which do not move.
 */
export async function visitSuggestions(ex: Executor, p: { date: string; items: VisitItem[] }): Promise<Suggestion[]> {
  const online = await bookableServices(ex);
  const chosen = p.items.map((x) => online.find((o) => o.id === x.serviceId));
  if (!chosen.length || chosen.some((x) => !x)) return [];
  const ids = suggestedServices(p.items.map((x) => x.serviceId), online, await activeCombos(ex));
  const placed = placedOf(p.date, p.items, chosen as ServiceRow[]);
  const out: Suggestion[] = [];
  for (const id of ids) {
    // one service at a time: a closed window on one must not hide the others
    const day = await loadDay(ex, { date: p.date, parts: [{ service: online.find((o) => o.id === id)! }] });
    if (!day) continue;
    const [part] = day.parts;
    const free = placeAddOn(placed, part, day.base, day.timing);
    const list = part.choices.flatMap((c) => {
      const f = free.find((x) => x.artistId === c.id);
      return f ? [{ ...c, time: localTime(f.start) }] : [];
    });
    if (list.length) out.push({ serviceId: id, artists: list });
  }
  return out;
}

export class BookingError extends CodedError {}

type Person = { fullName: string; phone: string; email: string; instagram?: string; notes?: string; language?: Locale };

/**
 * Books one or more services for one visit. Each service is its own appointment with its artist,
 * price and deposit; together they share a booking_group_id. With deposits, everything is held
 * until one payment covers them all (paidTogether).
 */
export async function bookVisit(ex: Executor, p: { items: { serviceId: string; artistId?: string | null; time: string }[]; date: string } & Person) {
  await releaseExpiredHolds(ex);
  const s = await getSettings(ex);
  if (!s["booking.enabled"]) throw new BookingError("booking_paused");
  // prices differ per artist, so the client always picks one: there is no "any artist"
  if (p.items.some((x) => !x.artistId)) throw new BookingError("artist_required");
  const items = p.items as VisitItem[];
  const ids = items.map((x) => x.serviceId);
  const svcs = items.length <= MAX_TOGETHER && new Set(ids).size === ids.length ? await servicesById(ex, ids) : null;
  if (!svcs || svcs.some((x) => !x.bookableOnline || !x.active)) throw new BookingError("service_unavailable");
  const day = await loadDay(ex, { date: p.date, parts: svcs.map((service, i) => ({ service, artistId: items[i].artistId })) });
  if (!day || items.some((x) => !/^([01]\d|2[0-3]):[0-5]\d$/.test(x.time))) throw new BookingError("slot_taken");

  // checked again here: every artist free, the services next to each other, and a time the page offers
  const placed = placedOf(p.date, items, day.parts);
  const query = (i: number) => ({ ...day.base, durationMin: day.parts[i].durationMin, bufferMin: day.parts[i].bufferMin, hours: day.parts[i].artists[0].hours, busy: day.parts[i].artists[0].busy });
  const free = placed.every((x, i) => !!day.parts[i].artists.length && isSlotFree({ ...query(i), start: x.start }).ok);
  if (!free || !isOneVisit(placed, day.timing) || !placed.some((x, i) => freeSlots(query(i)).some((t) => +t === +x.start))) throw new BookingError("slot_taken");

  const client = await findOrCreateClient(ex, { fullName: p.fullName, phone: p.phone, email: p.email, instagram: p.instagram, source: "online", language: p.language });
  const chosen = day.parts.map((x) => x.choices[0]);
  const needsDeposit = chosen.some((c) => c.depositCents > 0);
  const holdExpiresAt = needsDeposit ? new Date(Date.now() + s["booking.hold_minutes"] * 60_000) : null;
  const bookingGroupId = items.length > 1 ? randomUUID() : null;
  const booked = [];
  for (const [i, x] of placed.entries()) {
    booked.push(await createAppointment(ex, {
      artistId: x.artistId, serviceId: svcs[i].id, priceCents: chosen[i].priceCents, clientId: client.id, startsAt: x.start, source: "online",
      status: needsDeposit ? "held" : "confirmed", holdExpiresAt, notes: p.notes || null, bookingGroupId,
    }));
  }
  const first = booked.reduce((a, b) => (b.startsAt < a.startsAt ? b : a));
  if (needsDeposit) {
    const deposits = [];
    for (const [i, a] of booked.entries()) if (chosen[i].depositCents > 0) deposits.push(await requestAppointmentDeposit(ex, a.id, { send: false }));
    return { appointment: first, appointments: booked, payToken: deposits[0].publicToken, manageToken: first.manageToken };
  }
  await sendAppointmentConfirmation(ex, first.id);
  await alertStaff("Nueva cita en línea", `${client.fullName} · ${svcs.map((x) => x.nameEs).join(" + ")} · ${fmtDateTime(first.startsAt)}`);
  return { appointment: first, appointments: booked, payToken: null, manageToken: first.manageToken };
}

/** One service: the usual booking. */
export function bookOnline(ex: Executor, { serviceId, artistId, time, ...p }: { serviceId: string; date: string; time: string; artistId?: string | null } & Person) {
  return bookVisit(ex, { ...p, items: [{ serviceId, artistId, time }] });
}

/**
 * The booking behind a manage link: the appointment and everything live that was booked with it.
 * A link to one the client cancelled opens what is left of the booking.
 */
export async function loadByManageToken(ex: Executor, token: string) {
  const [own] = await ex.select().from(appointments).where(eq(appointments.manageToken, token));
  if (!own) return null;
  const live = await liveBooking(ex, own);
  return { own, live, a: live.find((x) => x.id === own.id) ?? live[0] ?? own };
}

export type ChangeCheck = { ok: true } | { ok: false; code: "bridal_appointment" | "not_changeable" | "too_late"; vars?: Record<string, number> };

export function canChange(a: { startsAt: Date; status: string; bridalBookingId: string | null }, cutoffHours: number, now = new Date()): ChangeCheck {
  if (a.bridalBookingId) return { ok: false, code: "bridal_appointment" };
  if (!["held", "confirmed"].includes(a.status)) return { ok: false, code: "not_changeable" };
  if (+a.startsAt - +now < cutoffHours * 3_600_000) return { ok: false, code: "too_late", vars: { hours: cutoffHours } };
  return { ok: true };
}

/** Can everything in the booking still be changed online? The first reason why not, otherwise. */
export const canChangeAll = (list: Appointment[], cutoffHours: number): ChangeCheck => list.map((a) => canChange(a, cutoffHours)).find((c) => !c.ok) ?? { ok: true };

/** Times on another day for the same services with the same artists (the price, and any deposit paid, were for them). */
export async function rescheduleOptions(ex: Executor, token: string, date: string) {
  const row = await loadByManageToken(ex, token);
  if (!row) return null;
  const list = row.live.length ? row.live : [row.a];
  const svcs = list.every((a) => a.serviceId) ? await servicesById(ex, list.map((a) => a.serviceId!)) : null;
  const min = (from: Date, to: Date) => Math.round((+to - +from) / 60_000);
  const day = svcs && await loadDay(ex, {
    date, exclude: list.map((a) => a.id),
    parts: list.map((a, i) => ({ service: svcs[i], artistId: a.artistId, durationMin: min(a.startsAt, a.endsAt), bufferMin: min(a.endsAt, a.blockedUntil) })),
  });
  const plans = day ? plansTogether(day.parts, day.base, day.timing) : [];
  return { list, hasServices: !!svcs, plans: plans.map((x) => ({ time: localTime(new Date(Math.min(...x.starts.map(Number)))), starts: x.starts })) };
}

export async function rescheduleByToken(ex: Executor, token: string, date: string, time: string) {
  const r = await rescheduleOptions(ex, token, date);
  if (!r?.hasServices) throw new BookingError("not_found");
  const s = await getSettings(ex);
  const chk = canChangeAll(r.list, s["booking.cancel_cutoff_hours"]);
  if (!chk.ok) throw new BookingError(chk.code, chk.vars);
  const plan = r.plans.find((x) => x.time === time);
  if (!plan) throw new BookingError("slot_taken");
  const { list } = r;
  // one artist may do two of the services: take them all off the calendar first, so none lands on another's old time
  if (list.length > 1) await ex.update(appointments).set({ status: "cancelled" }).where(inArray(appointments.id, list.map((a) => a.id)));
  for (const [i, a] of list.entries()) {
    const startsAt = plan.starts[i];
    const endsAt = new Date(+startsAt + (+a.endsAt - +a.startsAt));
    await ex.update(appointments).set({
      status: a.status, startsAt, endsAt, blockedUntil: new Date(+endsAt + (+a.blockedUntil - +a.endsAt)),
      reminderSentAt: +startsAt === +a.startsAt ? a.reminderSentAt : null,
    }).where(eq(appointments.id, a.id));
    await recordAppointmentChange(ex, a.id, a, { startsAt, endsAt, artistId: a.artistId }, { staffId: null, source: "client" });
  }
  await sendAppointmentConfirmation(ex, list[0].id);
  const names = partsText(await bookedParts(ex, list, "es"), "es").service;
  await alertStaff("Cita reagendada por la clienta", `${names}: ${fmtDate(list[0].startsAt)} ${localTime(list[0].startsAt)} → ${fmtDate(date)} ${time}.`);
}

/** Cancels the booking behind the link or, with `only`, just that appointment of it. */
export async function cancelByToken(ex: Executor, token: string, opts: { only?: boolean } = {}) {
  const row = await loadByManageToken(ex, token);
  if (!row) throw new BookingError("not_found");
  const s = await getSettings(ex);
  const list = opts.only ? [row.own] : row.live.length ? row.live : [row.a];
  const chk = canChangeAll(list, s["booking.cancel_cutoff_hours"]);
  if (!chk.ok) throw new BookingError(chk.code, chk.vars);
  await ex.update(appointments).set({ status: "cancelled", cancelledReason: "client_online", holdExpiresAt: null }).where(inArray(appointments.id, list.map((a) => a.id)));
  const [first] = list;
  const [c] = first.clientId ? await ex.select().from(clients).where(eq(clients.id, first.clientId)) : [];
  const lang = await noticeLocale(ex, "appointment_cancelled", asLocale(c?.language));
  await notifyClient(ex, "appointment_cancelled", c, { name: c?.fullName, service: partsText(await bookedParts(ex, list, lang), lang).service, date: fmtFor(first.startsAt, "dayMonth", lang), time: fmtFor(first.startsAt, "time", lang), booking_url: bookingUrl(lang) }, lang);
  const parts = await bookedParts(ex, list, "es");
  await alertStaff("Cita cancelada por la clienta", `${partsText(parts, "es").service} del ${fmtDateTime(first.startsAt)} con ${listNames(parts.map((x) => x.artist), "es")}. Revisa si hay anticipo que aplicar o devolver.`);
  return { date: localDate(first.startsAt) };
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
