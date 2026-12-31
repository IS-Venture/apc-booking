"use server";
import { and, desc, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { appointments, clients } from "@/db/schema";
import { calendarVersion, clientMatches, createAppointment, editAppointment, moveAppointment, setAppointmentStatus } from "@/lib/calendar";
import { findOrCreateClient } from "@/lib/clients/match";
import { back, bool, friendlyError, int, isRedirect, str, strOrNull } from "@/lib/actions";
import { zonedDateTime } from "@/lib/time";
import { BALANCE_COLLECTION, collectAppointmentBalance, payUrl, recordPastDeposit, requestAppointmentDeposit, sendAppointmentConfirmation, sendRescheduleNotice, type BalanceCollection } from "@/lib/payments/service";
import { staffDaySlots, type StaffDayArtist } from "@/lib/booking";
import { can, type HasPermissions } from "@/lib/auth/permissions";
import { MANUAL_METHODS, type ManualMethod } from "@/lib/payments/corrections";
import { parseMoneyToCents } from "@/lib/format";
import { audit } from "@/lib/audit";
import { asLocale } from "@/lib/i18n";
import type { NoticeResult } from "@/lib/notifications/notify";

/** Called from the calendar's drag and drop after the confirmation; date/time are local studio time. */
export async function moveAppt(id: string, artistId: string, date: string, time: string, reason?: string, notify = false): Promise<{ ok: boolean; error?: string; notice?: string }> {
  const staff = await requireStaff("calendar.edit");
  try {
    const notice = await asStaff(staff.id, async (tx) => {
      const [before] = await tx.select({ startsAt: appointments.startsAt }).from(appointments).where(eq(appointments.id, id));
      await moveAppointment(tx, id, artistId, zonedDateTime(date, time), { staffId: staff.id, reason });
      return notify && before ? noticeMessage(await sendRescheduleNotice(tx, id, before.startsAt)) : undefined;
    });
    revalidatePath(`/calendar/${id}`);
    revalidatePath("/calendar");
    return { ok: true, notice };
  } catch (e) {
    return { ok: false, error: friendlyError(e) };
  }
}

/** What happened to the "let the client know" notice, for the staff member who moved the appointment. */
function noticeMessage(r: NoticeResult | null): string {
  if (r?.ok && r.via === "pending") return "Cambio guardado; el aviso a la clienta quedó en Hoy para enviarlo";
  if (r?.ok) return "Cambio guardado y aviso enviado a la clienta";
  return "Cambio guardado; no se pudo enviar el aviso a la clienta";
}

async function clientFromForm(tx: Parameters<Parameters<typeof asStaff>[1]>[0], fd: FormData, opts: { reuseName?: boolean } = {}) {
  const existing = str(fd, "clientId");
  if (existing) return existing;
  const name = str(fd, "clientName");
  const phone = str(fd, "clientPhone");
  const ig = str(fd, "clientInstagram");
  if (!name && !phone && !ig) return null;
  if (opts.reuseName && name && !phone && !ig && !str(fd, "clientEmail")) {
    // makeup and hair of one new client, copied from a paper agenda with only her name: two cards, one client
    const [same] = await tx.select({ id: clients.id }).from(clients).where(and(
      sql`lower(${clients.fullName}) = lower(${name})`, eq(clients.source, "staff"), gt(clients.createdAt, new Date(Date.now() - 3 * 3_600_000)),
      isNull(clients.phoneE164), isNull(clients.instagramHandle), isNull(clients.email))).orderBy(desc(clients.createdAt)).limit(1);
    if (same) return same.id;
  }
  const c = await findOrCreateClient(tx, { fullName: name, phone, instagram: ig, email: str(fd, "clientEmail"), source: "staff" });
  return c.id;
}

/**
 * Creates the appointment from the Nueva cita form. `payment` (the new form) is "hold" (Apartada,
 * with a deposit link) or "confirm"; `notify` sends the link or the confirmation to the client,
 * only because staff left that switch on. Without `payment` it reads the older status/requestDeposit fields.
 */
async function createFromForm(staff: HasPermissions & { id: string }, fd: FormData, opts: { reuseName?: boolean } = {}): Promise<{ id: string; payUrl: string | null }> {
  const payment = str(fd, "payment");
  const status = payment ? (payment === "hold" ? "held" : "confirmed") : ((str(fd, "status") || "confirmed") as "confirmed" | "held");
  const deposit = payment ? payment === "hold" : bool(fd, "requestDeposit");
  const send = payment ? bool(fd, "notify") : true;
  const price = str(fd, "price");
  const past = pastDeposit(staff, fd);
  if (past && deposit) throw new Error("El anticipo ya se recibió: no hace falta pedirlo");
  return asStaff(staff.id, async (tx) => {
    const clientId = await clientFromForm(tx, fd, opts);
    const appt = await createAppointment(tx, {
      artistId: str(fd, "artistId"),
      serviceId: strOrNull(fd, "serviceId"),
      clientId,
      startsAt: zonedDateTime(str(fd, "date"), str(fd, "time")),
      durationMin: int(fd, "durationMin", 0) || undefined,
      status,
      location: (str(fd, "location") || "studio") as "studio" | "on_site",
      address: strOrNull(fd, "address"),
      notes: strOrNull(fd, "notes"),
      source: str(fd, "source") || "staff",
      createdBy: staff.id,
      priceCents: price ? parseMoneyToCents(price) : null,
    });
    if (past) {
      const paid = await recordPastDeposit(tx, appt.id, { ...past, recordedBy: staff.id });
      await audit(tx, staff.id, "payment.manual", "payments", paid.id, null, { amountCents: past.amountCents, method: past.method });
    }
    if (deposit) {
      const inst = await requestAppointmentDeposit(tx, appt.id, { send: send && !!clientId });
      const [c] = clientId ? await tx.select({ language: clients.language }).from(clients).where(eq(clients.id, clientId)) : [];
      return { id: appt.id, payUrl: payUrl(inst.publicToken, asLocale(c?.language)) };
    }
    if (payment && send && clientId) await sendAppointmentConfirmation(tx, appt.id);
    return { id: appt.id, payUrl: null };
  });
}

/** depositPaid: a deposit received before the appointment was entered here (paper agenda). Only recorded, nothing is sent. */
function pastDeposit(staff: HasPermissions, fd: FormData): { amountCents: number; method: ManualMethod; receivedAt: Date } | null {
  if (!str(fd, "depositPaid")) return null;
  if (!can(staff, "payments.record")) throw new Error("No tienes permiso para registrar pagos");
  const amountCents = parseMoneyToCents(str(fd, "depositPaid"));
  if (amountCents <= 0) throw new Error("Escribe un monto válido");
  const method = str(fd, "depositMethod") as ManualMethod;
  if (!MANUAL_METHODS.includes(method)) throw new Error("Elige un método de pago");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str(fd, "depositPaidOn"))) throw new Error("Falta la fecha en que se recibió el anticipo");
  return { amountCents, method, receivedAt: zonedDateTime(str(fd, "depositPaidOn"), "12:00") };
}

function checkNewAppt(fd: FormData) {
  if (bool(fd, "newClient") && !str(fd, "clientName")) throw new Error("Escribe el nombre de la clienta");
  if (!str(fd, "artistId") || !str(fd, "time")) throw new Error("Elige una artista y una hora");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str(fd, "date"))) throw new Error("Elige la fecha");
}

/** Nueva cita (page and pop-up): errors come back to the form, so nothing typed is lost; on success it opens the appointment. */
export async function createApptForm(_prev: { error?: string } | null, fd: FormData): Promise<{ error?: string }> {
  const staff = await requireStaff("calendar.edit");
  let id = "";
  try {
    checkNewAppt(fd);
    ({ id } = await createFromForm(staff, fd));
  } catch (e) {
    if (isRedirect(e)) throw e;
    return { error: friendlyError(e) };
  }
  revalidatePath("/calendar");
  redirect(`/calendar/${id}?ok=Cita%20creada`);
}

/** Nueva cita → "Agendar y copiar enlace de pago": books with a deposit and hands the link back to the form, which copies it. */
export async function createApptAndLink(fd: FormData): Promise<{ id: string; payUrl: string } | { error: string }> {
  const staff = await requireStaff("calendar.edit");
  try {
    checkNewAppt(fd);
    if (str(fd, "payment") !== "hold") throw new Error("Elige «Apartar y pedir anticipo» para tener un enlace de pago");
    const { id, payUrl: link } = await createFromForm(staff, fd);
    revalidatePath("/calendar");
    return { id, payUrl: link! };
  } catch (e) {
    if (isRedirect(e)) throw e;
    return { error: friendlyError(e) };
  }
}

/** The older form fields (status, requestDeposit), kept for the assistant's "Crear cita" action. */
export async function createAppt(fd: FormData) {
  const staff = await requireStaff("calendar.edit");
  const ret = `/calendar/new?${new URLSearchParams({ artist: str(fd, "artistId"), date: str(fd, "date"), time: str(fd, "time") })}`;
  let id = "";
  try {
    ({ id } = await createFromForm(staff, fd, { reuseName: true }));
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret, { error: friendlyError(e) });
  }
  revalidatePath("/calendar");
  redirect(`/calendar/${id}?ok=Cita%20creada`);
}

/** Each artist's free times on a day, for the Nueva cita form. */
export async function newApptSlots(date: string, serviceId: string, durationMin: number): Promise<StaffDayArtist[]> {
  const staff = await requireStaff("calendar.edit");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
  const svc = /^[0-9a-f-]{36}$/.test(serviceId) ? serviceId : null;
  return asStaff(staff.id, (tx) => staffDaySlots(tx, { date, serviceId: svc, durationMin: Math.min(Math.max(0, Math.round(durationMin) || 0), 24 * 60) }));
}

export type ApptClientHit = { id: string; name: string; phone: string | null; instagram: string | null; visits: number; last: string | null };

/** Client search for the Nueva cita form, with her number of past visits. */
export async function findClientsForAppt(q: string): Promise<ApptClientHit[]> {
  const staff = await requireStaff("calendar.edit");
  const text = q.trim().slice(0, 80);
  if (text.length < 2) return [];
  return asStaff(staff.id, async (tx) => {
    const rows = await tx.select({
      id: clients.id, name: clients.fullName, phone: clients.phoneE164, instagram: clients.instagramHandle,
      visits: sql<number>`(select count(*) from appointments a where a.client_id = "clients"."id" and a.status = 'completed')::int`,
      last: sql<string | null>`(select max(a.starts_at) from appointments a where a.client_id = "clients"."id" and a.status = 'completed')`,
    }).from(clients).where(clientMatches(text)).orderBy(desc(clients.updatedAt)).limit(6);
    return rows.map((r) => ({ ...r, last: r.last ? new Date(r.last).toISOString() : null }));
  });
}

export async function updateAppt(fd: FormData) {
  const staff = await requireStaff("calendar.edit");
  const id = str(fd, "id");
  const ret = `/calendar/${id}`;
  let notify = false;
  let notice: string | undefined;
  try {
    await asStaff(staff.id, async (tx) => {
      const [a] = await tx.select().from(appointments).where(eq(appointments.id, id));
      if (!a) throw new Error("Cita no encontrada");
      const { change } = await editAppointment(tx, id, {
        artistId: str(fd, "artistId"), startsAt: zonedDateTime(str(fd, "date"), str(fd, "time")),
        durationMin: int(fd, "durationMin", Math.round((+a.endsAt - +a.startsAt) / 60_000)),
        serviceId: strOrNull(fd, "serviceId"), clientId: (await clientFromForm(tx, fd)) ?? a.clientId,
        location: (str(fd, "location") || "studio") as "studio" | "on_site", address: strOrNull(fd, "address"), notes: strOrNull(fd, "notes"),
        priceCents: str(fd, "price") ? Math.round(Number(str(fd, "price")) * 100) : a.priceCents,
      }, { staffId: staff.id, reason: strOrNull(fd, "changeReason") });
      notify = !!change && bool(fd, "notifyClient");
      if (notify) notice = noticeMessage(await sendRescheduleNotice(tx, id, a.startsAt));
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret, { error: friendlyError(e) });
  }
  revalidatePath("/calendar");
  back(ret, { ok: notice ? `${notice}` : "Cita actualizada" });
}

const STATUSES = ["confirmed", "completed", "no_show", "cancelled"] as const;

/** Status change from the calendar's quick view. Completing asks how the rest was paid, so it stays on the appointment page. */
export async function quickApptStatus(id: string, status: "confirmed" | "no_show" | "cancelled"): Promise<{ ok: boolean; error?: string }> {
  const staff = await requireStaff("calendar.edit");
  try {
    await asStaff(staff.id, (tx) => setAppointmentStatus(tx, id, status, { staffId: staff.id, from: "calendar" }));
    revalidatePath(`/calendar/${id}`);
    revalidatePath("/calendar");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: friendlyError(e) };
  }
}

/** Fingerprint of the visible range; the calendar polls it to pick up other staff members' changes. */
export async function calendarVersionAction(fromIso: string, toIso: string, artistIds: string[]): Promise<string | null> {
  const staff = await requireStaff();
  if (!can(staff, "calendar.view") && !can(staff, "calendar.own")) return null;
  const from = new Date(fromIso);
  const to = new Date(toIso);
  if (Number.isNaN(+from) || Number.isNaN(+to) || +to - +from > 40 * 86_400_000) return null;
  const ids = artistIds.filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 50);
  return asStaff(staff.id, (tx) => calendarVersion(tx, { from, to, artistIds: ids }));
}

/** The "how was the rest paid" part of the completion dialog (empty when nothing is owed). */
function collectionFrom(fd: FormData): { how: BalanceCollection; amountCents: number | null } | null {
  const how = str(fd, "collect");
  if (!how) return null;
  if (!(BALANCE_COLLECTION as readonly string[]).includes(how)) throw new Error("Elige cómo se pagó");
  const amountCents = str(fd, "amount") ? parseMoneyToCents(str(fd, "amount")) : null;
  if (amountCents !== null && amountCents < 0) throw new Error("Escribe un monto válido");
  return { how: how as BalanceCollection, amountCents };
}

const COLLECTED_OK: Record<BalanceCollection, string> = {
  cash: "Cita completada y pago registrado",
  terminal: "Cita completada y pago registrado",
  link: "Cita completada; enlace de pago creado",
  later: "Cita completada; queda marcada con pago pendiente",
};

export async function setApptStatus(fd: FormData) {
  const staff = await requireStaff("calendar.edit");
  const id = str(fd, "id");
  let ok = "Estado actualizado";
  try {
    const status = str(fd, "status") as (typeof STATUSES)[number];
    if (!STATUSES.includes(status)) throw new Error("Estado no válido");
    const collect = status === "completed" ? collectionFrom(fd) : null;
    if (collect && collect.how !== "later" && !can(staff, "payments.record")) throw new Error("No tienes permiso para registrar pagos");
    await asStaff(staff.id, async (tx) => {
      await tx.update(appointments).set({ status, holdExpiresAt: null, cancelledReason: status === "cancelled" ? str(fd, "reason") || "staff" : null }).where(eq(appointments.id, id));
      if (collect) await collectAppointmentBalance(tx, id, { ...collect, reference: strOrNull(fd, "reference"), recordedBy: staff.id, send: true });
      await audit(tx, staff.id, "appointment.status", "appointments", id, null, { status, collect: collect?.how ?? null, amountCents: collect?.amountCents ?? null });
    });
    if (collect) ok = COLLECTED_OK[collect.how];
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(`/calendar/${id}`, { error: friendlyError(e) });
  }
  revalidatePath("/calendar");
  back(`/calendar/${id}`, { ok });
}

/** Collect what is still owed on a completed appointment (cash, card terminal or payment link). */
export async function collectBalance(fd: FormData) {
  const staff = await requireStaff("payments.record");
  const id = str(fd, "id");
  let ok = "Pago registrado";
  try {
    const collect = collectionFrom(fd);
    if (!collect || collect.how === "later") throw new Error("Elige cómo se pagó");
    await asStaff(staff.id, async (tx) => {
      await collectAppointmentBalance(tx, id, { ...collect, reference: strOrNull(fd, "reference"), recordedBy: staff.id, send: true });
      await audit(tx, staff.id, "appointment.collect", "appointments", id, null, { collect: collect.how, amountCents: collect.amountCents });
    });
    if (collect.how === "link") ok = "Enlace de pago creado";
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(`/calendar/${id}`, { error: friendlyError(e) });
  }
  revalidatePath("/calendar");
  back(`/calendar/${id}`, { ok });
}

export async function requestDeposit(fd: FormData) {
  const staff = await requireStaff("calendar.edit");
  const id = str(fd, "id");
  try {
    await asStaff(staff.id, (tx) => requestAppointmentDeposit(tx, id, { send: true, amountCents: str(fd, "amount") ? Math.round(Number(str(fd, "amount")) * 100) : undefined }));
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(`/calendar/${id}`, { error: friendlyError(e) });
  }
  back(`/calendar/${id}`, { ok: "Enlace de anticipo creado y enviado" });
}

export type BulkRow = { date: string; time: string; artistId: string; serviceId: string; durationMin: string; clientName: string; phone: string; notes: string };
export type BulkResult = { index: number; ok: boolean; message: string };

/** Paper-agenda transfer: each row is saved on its own; duplicates are reported, not inserted. */
export async function bulkSave(rows: BulkRow[], allowDuplicates: boolean): Promise<BulkResult[]> {
  const staff = await requireStaff("calendar.edit");
  const results: BulkResult[] = [];
  for (const [index, r] of rows.entries()) {
    if (!r.date && !r.time && !r.clientName) continue;
    try {
      const msg = await asStaff(staff.id, async (tx) => {
        if (!r.date || !r.time || !r.artistId) throw new Error("Falta fecha, hora o artista");
        const startsAt = zonedDateTime(r.date, r.time);
        if (!allowDuplicates) {
          const same = await tx.select({ id: appointments.id }).from(appointments)
            .where(and(eq(appointments.startsAt, startsAt), eq(appointments.artistId, r.artistId), ne(appointments.status, "cancelled")));
          if (same.length) throw new Error("Posible duplicado: ya hay una cita a esa hora con esa artista");
        }
        const client = r.clientName || r.phone ? await findOrCreateClient(tx, { fullName: r.clientName, phone: r.phone, source: "agenda" }) : null;
        await createAppointment(tx, {
          artistId: r.artistId, serviceId: r.serviceId || null, clientId: client?.id ?? null, startsAt,
          durationMin: Number(r.durationMin) || undefined, notes: r.notes || null, source: "bulk", createdBy: staff.id,
        });
        return client ? `Guardada (${client.fullName})` : "Guardada";
      });
      results.push({ index, ok: true, message: msg });
    } catch (e) {
      results.push({ index, ok: false, message: friendlyError(e) });
    }
  }
  revalidatePath("/calendar");
  return results;
}
