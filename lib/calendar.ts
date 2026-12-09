/** Calendar data and appointment mutations (run inside asStaff or the service connection). */
import { and, asc, eq, gt, inArray, lt, ne, or, sql } from "drizzle-orm";
import type { Executor } from "./db";
import { servicePrice } from "./pricing/service-price";
import { appointments, artists, clients, paymentInstallments, services, servicePrices, timeOff, workingHours, type AppointmentStatus } from "@/db/schema";

export type PaymentBadge = "none" | "unpaid" | "deposit" | "paid";

export async function loadCalendar(ex: Executor, p: { from: Date; to: Date; artistIds?: string[] }) {
  const artistRows = await ex.select().from(artists).where(eq(artists.active, true)).orderBy(asc(artists.sort), asc(artists.name));
  const ids = p.artistIds?.length ? p.artistIds : artistRows.map((a) => a.id);
  if (!ids.length) return { artists: artistRows, appts: [], off: [], hours: [] };
  const appts = await ex
    .select({ a: appointments, clientName: clients.fullName, clientPhone: clients.phoneE164, serviceName: services.nameEs, category: services.category })
    .from(appointments)
    .leftJoin(clients, eq(clients.id, appointments.clientId))
    .leftJoin(services, eq(services.id, appointments.serviceId))
    .where(and(inArray(appointments.artistId, ids), lt(appointments.startsAt, p.to), gt(appointments.endsAt, p.from), ne(appointments.status, "cancelled")))
    .orderBy(asc(appointments.startsAt));
  const off = await ex.select().from(timeOff).where(and(inArray(timeOff.artistId, ids), lt(timeOff.startsAt, p.to), gt(timeOff.endsAt, p.from)));
  const hours = await ex.select().from(workingHours).where(inArray(workingHours.artistId, ids));
  const badges = await paymentBadges(ex, appts.map((x) => ({ id: x.a.id, priceCents: x.a.priceCents })));
  return { artists: artistRows, appts: appts.map((x) => ({ ...x, payment: badges[x.a.id] ?? "none" })), off, hours };
}

export async function paymentBadges(ex: Executor, list: { id: string; priceCents: number | null }[]): Promise<Record<string, PaymentBadge>> {
  if (!list.length) return {};
  const inst = await ex.select().from(paymentInstallments)
    .where(and(eq(paymentInstallments.ownerType, "appointment"), inArray(paymentInstallments.ownerId, list.map((l) => l.id)), ne(paymentInstallments.status, "void")));
  const out: Record<string, PaymentBadge> = {};
  for (const l of list) {
    const mine = inst.filter((i) => i.ownerId === l.id);
    if (!mine.length) { out[l.id] = "none"; continue; }
    const paid = mine.reduce((a, i) => a + i.paidCents, 0);
    out[l.id] = l.priceCents && paid >= l.priceCents ? "paid" : paid > 0 ? "deposit" : "unpaid";
  }
  return out;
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
  notes?: string | null; source?: string; createdBy?: string | null; priceCents?: number | null; bridalBookingId?: string | null; bufferMin?: number;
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
    createdBy: n.createdBy ?? null, priceCents: price, bridalBookingId: n.bridalBookingId ?? null,
  }).returning();
  return row;
}

/** Move keeps the duration and buffer; the exclusion constraint rejects overlaps. */
export async function moveAppointment(ex: Executor, id: string, artistId: string, startsAt: Date) {
  const [a] = await ex.select().from(appointments).where(eq(appointments.id, id));
  if (!a) throw new Error("Cita no encontrada");
  const dur = +a.endsAt - +a.startsAt;
  const buf = +a.blockedUntil - +a.endsAt;
  const endsAt = new Date(+startsAt + dur);
  const [u] = await ex.update(appointments).set({ artistId, startsAt, endsAt, blockedUntil: new Date(+endsAt + buf) }).where(eq(appointments.id, id)).returning();
  if (!u) throw new Error("No tienes permiso para mover esta cita");
  return u;
}

/** Busy intervals per artist (time off + held/confirmed appointments that have not expired). */
export async function busyByArtist(ex: Executor, artistIds: string[], from: Date, to: Date, excludeAppointmentId?: string) {
  const out: Record<string, { start: Date; end: Date }[]> = Object.fromEntries(artistIds.map((id) => [id, []]));
  if (!artistIds.length) return out;
  const appts = await ex.select().from(appointments).where(and(
    inArray(appointments.artistId, artistIds), lt(appointments.startsAt, to), gt(appointments.blockedUntil, from),
    or(eq(appointments.status, "confirmed"), and(eq(appointments.status, "held"), or(sql`${appointments.holdExpiresAt} is null`, gt(appointments.holdExpiresAt, new Date())))),
    excludeAppointmentId ? ne(appointments.id, excludeAppointmentId) : undefined,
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
