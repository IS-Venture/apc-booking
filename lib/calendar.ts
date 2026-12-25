/** Calendar data and appointment mutations (run inside asStaff or the service connection). */
import { and, asc, desc, eq, gt, gte, inArray, lt, ne, notInArray, or, sql } from "drizzle-orm";
import type { Executor } from "./db";
import { localDate } from "./time";
import { servicePrice } from "./pricing/service-price";
import { appointmentBalance, paymentBadge, type PaymentBadge } from "./payments/balance";
import { appointmentChanges, appointments, auditLog, artists, clients, paymentChanges, paymentInstallments, payments, services, servicePrices, staffUsers, timeOff, workingHours, type AppointmentStatus, type PaymentSnapshot } from "@/db/schema";
import { isStripePayment } from "./payments/origin";

export type { PaymentBadge };

/** A service's name in the staff member's language, as a select column (English falls back to Spanish). */
export const serviceNameIn = (locale: "es" | "en") =>
  locale === "en" ? sql<string | null>`coalesce(${services.nameEn}, ${services.nameEs})` : sql<string | null>`${services.nameEs}`;

/**
 * Appointments, time off and hours for the calendar. Columns: the active artists, plus any inactive
 * artist who still has appointments in the range (so nothing booked disappears when she leaves).
 */
export async function loadCalendar(ex: Executor, p: { from: Date; to: Date; artistIds?: string[]; includeCancelled?: boolean; q?: string }) {
  const allArtists = await ex.select().from(artists).orderBy(asc(artists.sort), asc(artists.name));
  const ids = p.artistIds?.length ? p.artistIds : allArtists.map((a) => a.id);
  if (!ids.length) return { artists: allArtists.filter((a) => a.active), appts: [], off: [], hours: [] };
  const appts = await ex
    .select({ a: appointments, clientName: clients.fullName, clientPhone: clients.phoneE164, clientInstagram: clients.instagramHandle, serviceName: services.nameEs, serviceNameEn: services.nameEn, category: services.category })
    .from(appointments)
    .leftJoin(clients, eq(clients.id, appointments.clientId))
    .leftJoin(services, eq(services.id, appointments.serviceId))
    .where(and(
      inArray(appointments.artistId, ids), lt(appointments.startsAt, p.to), gt(appointments.endsAt, p.from),
      p.includeCancelled ? undefined : ne(appointments.status, "cancelled"),
      p.q?.trim() ? clientMatches(p.q) : undefined,
    ))
    .orderBy(asc(appointments.startsAt));
  const booked = new Set(appts.map((x) => x.a.artistId));
  const artistRows = allArtists.filter((a) => a.active || booked.has(a.id));
  const shown = artistRows.map((a) => a.id).filter((id) => ids.includes(id));
  const off = shown.length ? await ex.select().from(timeOff).where(and(inArray(timeOff.artistId, shown), lt(timeOff.startsAt, p.to), gt(timeOff.endsAt, p.from))) : [];
  const hours = shown.length ? await ex.select().from(workingHours).where(inArray(workingHours.artistId, shown)) : [];
  const pay = await paymentStates(ex, appts.map((x) => x.a));
  return { artists: artistRows, appts: appts.map((x) => ({ ...x, payment: pay[x.a.id]?.badge ?? "none", dueCents: pay[x.a.id]?.dueCents ?? 0 })), off, hours };
}

const FOLD = (x: ReturnType<typeof sql>) => sql`translate(lower(${x}), 'áéíóúüñ', 'aeiouun')`;

/** Client name, phone digits or Instagram handle containing the search text (case and accents ignored for the name). */
export function clientMatches(q: string) {
  const text = q.trim().slice(0, 80);
  const like = `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  // only a query that looks like a phone number ("33 1234 9876", "+52 (33)…") searches phones:
  // the digits of "Ana 2027" or a name with a number must not match a stranger's phone
  const digits = /^[+\d\s().-]+$/.test(text) ? text.replace(/\D/g, "") : "";
  return or(
    sql`${FOLD(sql`${clients.fullName}`)} like ${FOLD(sql`${like}`)}`,
    sql`${clients.instagramHandle} ilike ${like.replace(/^%@/, "%")}`,
    digits.length >= 4 ? sql`regexp_replace(coalesce(${clients.phoneE164}, ''), '\D', '', 'g') like ${`%${digits}%`}` : undefined,
  );
}

/** Appointments of clients matching the search, on any date: the next ones first, then the most recent past ones. */
export async function searchAppointments(ex: Executor, q: string, p: { artistIds?: string[]; limit?: number; now?: Date } = {}) {
  if (q.trim().length < 2) return [];
  const now = p.now ?? new Date();
  const limit = p.limit ?? 12;
  const base = () => ex
    .select({ id: appointments.id, startsAt: appointments.startsAt, status: appointments.status, artistId: appointments.artistId, clientName: clients.fullName, serviceName: services.nameEs, serviceNameEn: services.nameEn, bridal: sql<boolean>`${appointments.bridalBookingId} is not null` })
    .from(appointments)
    .innerJoin(clients, eq(clients.id, appointments.clientId))
    .leftJoin(services, eq(services.id, appointments.serviceId));
  const scope = (time: ReturnType<typeof gte>) => and(clientMatches(q), time, p.artistIds?.length ? inArray(appointments.artistId, p.artistIds) : undefined);
  const upcoming = await base().where(scope(gte(appointments.startsAt, now))).orderBy(asc(appointments.startsAt)).limit(limit);
  const past = await base().where(scope(lt(appointments.startsAt, now))).orderBy(desc(appointments.startsAt)).limit(limit);
  return [...upcoming, ...past].slice(0, limit);
}

/**
 * A fingerprint of what the calendar shows for this range (appointments, time off, payments on them).
 * Open calendars poll it and refresh when another staff member changed something.
 */
export async function calendarVersion(ex: Executor, p: { from: Date; to: Date; artistIds?: string[] }): Promise<string> {
  const from = sql`${p.from.toISOString()}::timestamptz`;
  const to = sql`${p.to.toISOString()}::timestamptz`;
  const artistsCond = p.artistIds?.length ? sql`and artist_id in (${sql.join(p.artistIds.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``;
  const rows = await ex.execute(sql`
    select md5(
      coalesce((select string_agg(concat_ws('|', a.id, a.artist_id, a.starts_at, a.ends_at, a.status, a.client_id, a.service_id, a.price_cents, a.notes,
        (select string_agg(concat_ws(':', i.id, i.status, i.paid_cents, i.amount_cents), ',' order by i.id) from payment_installments i where i.owner_type = 'appointment' and i.owner_id = a.id)
      ), ';' order by a.id) from appointments a where a.starts_at < ${to} and a.ends_at > ${from} ${artistsCond}), '')
      || '#' ||
      coalesce((select string_agg(concat_ws('|', t.id, t.artist_id, t.starts_at, t.ends_at, t.kind, t.reason), ';' order by t.id) from time_off t where t.starts_at < ${to} and t.ends_at > ${from} ${artistsCond}), '')
      || '#' ||
      coalesce((select string_agg(concat_ws('|', b.id, b.artist_id, b.wedding_date, b.stage, b.client_id,
        (select string_agg(concat_ws(':', x.artist_id, x.role), ',' order by x.id) from bridal_inquiry_artists x where x.inquiry_id = b.id),
        (select string_agg(concat_ws(':', q.id, q.status, q.valid_until), ',' order by q.id) from quotes q where q.inquiry_id = b.id)
      ), ';' order by b.id) from bridal_inquiries b where b.wedding_date >= ${localDate(p.from)}::date and b.wedding_date <= ${localDate(p.to)}::date), '')
    ) as v`);
  const list = (Array.isArray(rows) ? rows : (rows as unknown as { rows: { v: string }[] }).rows) as { v: string }[];
  return list[0]?.v ?? "";
}

type BadgeInput = { id: string; priceCents: number | null; status: string; bridalBookingId: string | null };

/** Payment badge and what is still owed (cents) per appointment; bridal-day appointments owe nothing here (the wedding schedule does). */
export async function paymentStates(ex: Executor, list: BadgeInput[]): Promise<Record<string, { badge: PaymentBadge; dueCents: number }>> {
  if (!list.length) return {};
  const inst = await ex.select().from(paymentInstallments)
    .where(and(eq(paymentInstallments.ownerType, "appointment"), inArray(paymentInstallments.ownerId, list.map((l) => l.id))));
  return Object.fromEntries(list.map((l) => {
    const mine = inst.filter((i) => i.ownerId === l.id);
    return [l.id, { badge: paymentBadge({ ...l, bridal: !!l.bridalBookingId }, mine), dueCents: l.bridalBookingId ? 0 : appointmentBalance(l.priceCents, mine).dueCents }];
  }));
}

export async function paymentBadges(ex: Executor, list: BadgeInput[]): Promise<Record<string, PaymentBadge>> {
  const states = await paymentStates(ex, list);
  return Object.fromEntries(Object.entries(states).map(([id, s]) => [id, s.badge]));
}

/** Price of a service with this artist: her own price, else her level's, else the base price. */
export async function priceFor(ex: Executor, serviceId: string, artistId: string): Promise<number> {
  const [svc] = await ex.select().from(services).where(eq(services.id, serviceId));
  if (!svc) throw new Error("Servicio no encontrado");
  const [a] = await ex.select().from(artists).where(eq(artists.id, artistId));
  const rows = a ? await ex.select().from(servicePrices).where(eq(servicePrices.serviceId, serviceId)) : [];
  return servicePrice(svc, a ?? null, rows);
}

export type NewAppointment = {
  artistId: string; serviceId: string | null; clientId: string | null; startsAt: Date; durationMin?: number;
  status?: AppointmentStatus; holdExpiresAt?: Date | null; location?: "studio" | "on_site"; address?: string | null;
  notes?: string | null; source?: string; createdBy?: string | null; priceCents?: number | null; bridalBookingId?: string | null; bookingGroupId?: string | null; bufferMin?: number;
};

export async function createAppointment(ex: Executor, n: NewAppointment) {
  let duration = n.durationMin;
  let buffer = n.bufferMin ?? 0;
  let price = n.priceCents ?? null;
  if (n.serviceId) {
    const [svc] = await ex.select().from(services).where(eq(services.id, n.serviceId));
    if (!svc) throw new Error("Servicio no encontrado");
    duration ??= svc.durationMin;
    buffer = n.bufferMin ?? svc.bufferMin;
    if (price === null) price = await priceFor(ex, n.serviceId, n.artistId);
  }
  if (!duration || duration <= 0) throw new Error("Falta la duración");
  const endsAt = new Date(+n.startsAt + duration * 60_000);
  const [row] = await ex.insert(appointments).values({
    artistId: n.artistId, serviceId: n.serviceId, clientId: n.clientId, startsAt: n.startsAt, endsAt,
    blockedUntil: new Date(+endsAt + buffer * 60_000), status: n.status ?? "confirmed", holdExpiresAt: n.holdExpiresAt ?? null,
    location: n.location ?? "studio", address: n.address ?? null, notes: n.notes ?? null, source: n.source ?? "staff",
    createdBy: n.createdBy ?? null, priceCents: price, bridalBookingId: n.bridalBookingId ?? null, bookingGroupId: n.bookingGroupId ?? null,
  }).returning();
  return row;
}

export type ChangeSource = "calendar" | "edit" | "client" | "reassign";
type Slot = { startsAt: Date; endsAt: Date; artistId: string };

/** Adds a row to the reschedule history when the time or the artist changed; otherwise does nothing. */
export async function recordAppointmentChange(ex: Executor, appointmentId: string, before: Slot, after: Slot, by: { staffId: string | null; source: ChangeSource; reason?: string | null }) {
  if (+before.startsAt === +after.startsAt && +before.endsAt === +after.endsAt && before.artistId === after.artistId) return null;
  const reason = by.reason?.trim().slice(0, 500) || null;
  const [row] = await ex.insert(appointmentChanges).values({
    appointmentId, changedBy: by.staffId, source: by.source, reason,
    oldStartsAt: before.startsAt, newStartsAt: after.startsAt, oldEndsAt: before.endsAt, newEndsAt: after.endsAt,
    oldArtistId: before.artistId, newArtistId: after.artistId,
  }).returning();
  return row;
}

/** Reschedule history of an appointment, newest first, with the names of the staff member and artists. */
export async function appointmentHistory(ex: Executor, appointmentId: string) {
  const rows = await ex.select({ c: appointmentChanges, who: staffUsers.name }).from(appointmentChanges)
    .leftJoin(staffUsers, eq(staffUsers.id, appointmentChanges.changedBy))
    .where(eq(appointmentChanges.appointmentId, appointmentId))
    .orderBy(desc(appointmentChanges.createdAt));
  const ids = [...new Set(rows.flatMap((r) => [r.c.oldArtistId, r.c.newArtistId]).filter((x): x is string => !!x))];
  const names = ids.length ? Object.fromEntries((await ex.select({ id: artists.id, name: artists.name }).from(artists).where(inArray(artists.id, ids))).map((a) => [a.id, a.name])) : {};
  return rows.map((r) => ({
    ...r.c, who: r.who,
    oldArtist: r.c.oldArtistId ? names[r.c.oldArtistId] ?? null : null,
    newArtist: r.c.newArtistId ? names[r.c.newArtistId] ?? null : null,
  }));
}

type Installment = typeof paymentInstallments.$inferSelect;
type Reschedule = Awaited<ReturnType<typeof appointmentHistory>>[number];

/** One line of an appointment's Historial, newest first. */
export type TimelineEvent =
  | { type: "created"; at: Date; who: string | null; source: string }
  | { type: "rescheduled"; at: Date; change: Reschedule }
  | { type: "requested"; at: Date; installment: Installment }
  | { type: "payment"; at: Date; id: string; installment: Installment | null; amountCents: number; currency: string; method: PaymentSnapshot["method"]; receivedAt: Date; reference: string | null; notes: string | null; who: string | null; stripe: boolean; edited: boolean }
  | { type: "payment_edited" | "payment_deleted"; at: Date; installment: Installment | null; who: string | null; before: PaymentSnapshot; after: PaymentSnapshot | null; reason: string | null };

/**
 * The appointment's history: created, rescheduled, deposit or balance asked for, payments received,
 * and payment corrections (edits and deletions, kept in payment_changes). Payments are only read
 * when the staff member may see them (RLS returns none otherwise).
 */
export async function appointmentTimeline(ex: Executor, a: { id: string; createdAt: Date; createdBy: string | null; source: string }, opts: { payments: boolean }): Promise<TimelineEvent[]> {
  const events: TimelineEvent[] = [];
  const [creator] = a.createdBy ? await ex.select({ name: staffUsers.name }).from(staffUsers).where(eq(staffUsers.id, a.createdBy)) : [];
  events.push({ type: "created", at: a.createdAt, who: creator?.name ?? null, source: a.source });
  for (const change of await appointmentHistory(ex, a.id)) events.push({ type: "rescheduled", at: change.createdAt, change });
  if (opts.payments) {
    const inst = await ex.select().from(paymentInstallments).where(and(eq(paymentInstallments.ownerType, "appointment"), eq(paymentInstallments.ownerId, a.id)));
    const byId = Object.fromEntries(inst.map((i) => [i.id, i]));
    const ids = inst.map((i) => i.id);
    for (const i of inst) events.push({ type: "requested", at: i.createdAt, installment: i });
    if (ids.length) {
      const changes = await ex.select({ c: paymentChanges, who: staffUsers.name }).from(paymentChanges)
        .leftJoin(staffUsers, eq(staffUsers.id, paymentChanges.changedBy)).where(inArray(paymentChanges.installmentId, ids));
      const edited = new Set(changes.map((r) => r.c.paymentId));
      for (const r of await ex.select({ p: payments, who: staffUsers.name }).from(payments).leftJoin(staffUsers, eq(staffUsers.id, payments.recordedBy)).where(inArray(payments.installmentId, ids))) {
        const p = r.p;
        events.push({
          type: "payment", at: p.createdAt, id: p.id, installment: p.installmentId ? byId[p.installmentId] ?? null : null, amountCents: p.amountCents, currency: p.currency,
          method: p.method, receivedAt: p.receivedAt, reference: p.reference, notes: p.notes, who: r.who, stripe: isStripePayment(p), edited: edited.has(p.id),
        });
      }
      for (const r of changes) {
        events.push({ type: r.c.action === "deleted" ? "payment_deleted" : "payment_edited", at: r.c.createdAt, installment: r.c.installmentId ? byId[r.c.installmentId] ?? null : null, who: r.who, before: r.c.before, after: r.c.after, reason: r.c.reason });
      }
    }
  }
  // newest first; at the same moment the later step of a flow (payment after its request) comes first
  const order = { created: 0, rescheduled: 1, requested: 2, payment: 3, payment_edited: 4, payment_deleted: 4 } as const;
  return events.sort((x, y) => +y.at - +x.at || order[y.type] - order[x.type]);
}

/** Appointments can move to an inactive artist only if they already are hers (no new work for someone who left). */
export async function assertArtistBookable(ex: Executor, artistId: string, currentArtistId?: string) {
  if (artistId === currentArtistId) return;
  const [a] = await ex.select({ active: artists.active }).from(artists).where(eq(artists.id, artistId));
  if (!a) throw new Error("Artista no encontrada");
  if (!a.active) throw new Error("Esa artista está inactiva; elige otra.");
}

/** Move keeps the duration and buffer; the exclusion constraint rejects overlaps. Records the change in the history and clears the reminder flag when the time changes. */
export async function moveAppointment(ex: Executor, id: string, artistId: string, startsAt: Date, by: { staffId: string | null; reason?: string | null } = { staffId: null }) {
  const [a] = await ex.select().from(appointments).where(eq(appointments.id, id));
  if (!a) throw new Error("Cita no encontrada");
  await assertArtistBookable(ex, artistId, a.artistId);
  const dur = +a.endsAt - +a.startsAt;
  const buf = +a.blockedUntil - +a.endsAt;
  const endsAt = new Date(+startsAt + dur);
  // a new time gets its own reminder
  const reminderSentAt = +startsAt === +a.startsAt ? a.reminderSentAt : null;
  const [u] = await ex.update(appointments).set({ artistId, startsAt, endsAt, blockedUntil: new Date(+endsAt + buf), reminderSentAt }).where(eq(appointments.id, id)).returning();
  if (!u) throw new Error("No tienes permiso para mover esta cita");
  await recordAppointmentChange(ex, id, a, u, { staffId: by.staffId, source: "calendar", reason: by.reason });
  return u;
}

export type AppointmentEdit = {
  artistId: string; startsAt: Date; durationMin: number; serviceId: string | null; clientId: string | null;
  location: "studio" | "on_site"; address: string | null; notes: string | null; priceCents: number | null;
};

/**
 * Saves the appointment's edit form (also used by the assistant): keeps the buffer, records a change of
 * time or artist in the history, and clears the reminder flag when the time changes. Returns the change row, if any.
 */
export async function editAppointment(ex: Executor, id: string, e: AppointmentEdit, by: { staffId: string | null; reason?: string | null }) {
  const [a] = await ex.select().from(appointments).where(eq(appointments.id, id));
  if (!a) throw new Error("Cita no encontrada");
  if (!(e.durationMin > 0)) throw new Error("Falta la duración");
  await assertArtistBookable(ex, e.artistId, a.artistId);
  const buffer = +a.blockedUntil - +a.endsAt;
  const endsAt = new Date(+e.startsAt + e.durationMin * 60_000);
  const change = await recordAppointmentChange(ex, id, a, { startsAt: e.startsAt, endsAt, artistId: e.artistId }, { staffId: by.staffId, source: "edit", reason: by.reason });
  const [u] = await ex.update(appointments).set({
    artistId: e.artistId, serviceId: e.serviceId, clientId: e.clientId, startsAt: e.startsAt, endsAt,
    blockedUntil: new Date(+endsAt + buffer), reminderSentAt: +e.startsAt === +a.startsAt ? a.reminderSentAt : null,
    location: e.location, address: e.address, notes: e.notes, priceCents: e.priceCents,
  }).where(eq(appointments.id, id)).returning({ id: appointments.id });
  if (!u) throw new Error("No tienes permiso para mover esta cita");
  return { before: a, change };
}

export const QUICK_STATUSES = ["confirmed", "no_show", "cancelled"] as const;

/** Confirm, cancel or mark a no-show (completing asks how the rest was paid, so it is not here). Audited. */
export async function setAppointmentStatus(ex: Executor, id: string, status: (typeof QUICK_STATUSES)[number], by: { staffId: string; from: string; reason?: string | null }) {
  if (!QUICK_STATUSES.includes(status)) throw new Error("Estado no válido");
  const [u] = await ex.update(appointments).set({ status, holdExpiresAt: null, cancelledReason: status === "cancelled" ? by.reason?.trim() || "staff" : null })
    .where(eq(appointments.id, id)).returning({ id: appointments.id });
  if (!u) throw new Error("Cita no encontrada");
  await ex.insert(auditLog).values({ staffUserId: by.staffId, action: "appointment.status", entity: "appointments", entityId: id, before: null, after: { status, from: by.from } });
}

/** Busy intervals per artist (time off + held/confirmed appointments that have not expired). */
export async function busyByArtist(ex: Executor, artistIds: string[], from: Date, to: Date, exclude: string | string[] = []) {
  const out: Record<string, { start: Date; end: Date }[]> = Object.fromEntries(artistIds.map((id) => [id, []]));
  if (!artistIds.length) return out;
  const skip = [exclude].flat();
  const appts = await ex.select().from(appointments).where(and(
    inArray(appointments.artistId, artistIds), lt(appointments.startsAt, to), gt(appointments.blockedUntil, from),
    or(eq(appointments.status, "confirmed"), and(eq(appointments.status, "held"), or(sql`${appointments.holdExpiresAt} is null`, gt(appointments.holdExpiresAt, new Date())))),
    skip.length ? notInArray(appointments.id, skip) : undefined,
  ));
  for (const a of appts) out[a.artistId].push({ start: a.startsAt, end: a.blockedUntil });
  const off = await ex.select().from(timeOff).where(and(inArray(timeOff.artistId, artistIds), lt(timeOff.startsAt, to), gt(timeOff.endsAt, from)));
  for (const o of off) out[o.artistId].push({ start: o.startsAt, end: o.endsAt });
  return out;
}

/** Cancel held appointments whose payment window passed (also called before booking). */
export async function releaseExpiredHolds(ex: Executor, now = new Date()) {
  return ex.update(appointments).set({ status: "cancelled", cancelledReason: "hold_expired" })
    .where(and(eq(appointments.status, "held"), lt(appointments.holdExpiresAt, now))).returning({ id: appointments.id });
}
