"use server";
import { and, eq, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { appointments } from "@/db/schema";
import { assertArtistBookable, calendarVersion, createAppointment, moveAppointment, recordAppointmentChange } from "@/lib/calendar";
import { findOrCreateClient } from "@/lib/clients/match";
import { back, bool, friendlyError, int, isRedirect, str, strOrNull } from "@/lib/actions";
import { zonedDateTime } from "@/lib/time";
import { BALANCE_COLLECTION, collectAppointmentBalance, requestAppointmentDeposit, sendRescheduleNotice, type BalanceCollection } from "@/lib/payments/service";
import { can } from "@/lib/auth/permissions";
import { parseMoneyToCents } from "@/lib/format";
import { audit } from "@/lib/audit";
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

async function clientFromForm(tx: Parameters<Parameters<typeof asStaff>[1]>[0], fd: FormData) {
  const existing = str(fd, "clientId");
  if (existing) return existing;
  const name = str(fd, "clientName");
  const phone = str(fd, "clientPhone");
  const ig = str(fd, "clientInstagram");
  if (!name && !phone && !ig) return null;
  const c = await findOrCreateClient(tx, { fullName: name, phone, instagram: ig, email: str(fd, "clientEmail"), source: "staff" });
  return c.id;
}

export async function createAppt(fd: FormData) {
  const staff = await requireStaff("calendar.edit");
  const ret = `/calendar/new?${new URLSearchParams({ artist: str(fd, "artistId"), date: str(fd, "date"), time: str(fd, "time") })}`;
  let id = "";
  try {
    const row = await asStaff(staff.id, async (tx) => {
      const clientId = await clientFromForm(tx, fd);
      const appt = await createAppointment(tx, {
        artistId: str(fd, "artistId"),
        serviceId: strOrNull(fd, "serviceId"),
        clientId,
        startsAt: zonedDateTime(str(fd, "date"), str(fd, "time")),
        durationMin: int(fd, "durationMin", 0) || undefined,
        status: (str(fd, "status") || "confirmed") as "confirmed" | "held",
        location: (str(fd, "location") || "studio") as "studio" | "on_site",
        address: strOrNull(fd, "address"),
        notes: strOrNull(fd, "notes"),
        source: str(fd, "source") || "staff",
        createdBy: staff.id,
        priceCents: str(fd, "price") ? Math.round(Number(str(fd, "price")) * 100) : null,
      });
      if (bool(fd, "requestDeposit")) await requestAppointmentDeposit(tx, appt.id, { send: true });
      return appt;
    });
    id = row.id;
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret, { error: friendlyError(e) });
  }
  redirect(`/calendar/${id}?ok=Cita%20creada`);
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
      const startsAt = zonedDateTime(str(fd, "date"), str(fd, "time"));
      const duration = int(fd, "durationMin", Math.round((+a.endsAt - +a.startsAt) / 60_000));
      const buffer = +a.blockedUntil - +a.endsAt;
      const endsAt = new Date(+startsAt + duration * 60_000);
      const clientId = (await clientFromForm(tx, fd)) ?? a.clientId;
      const artistId = str(fd, "artistId");
      await assertArtistBookable(tx, artistId, a.artistId);
      const change = await recordAppointmentChange(tx, id, a, { startsAt, endsAt, artistId }, { staffId: staff.id, source: "edit", reason: strOrNull(fd, "changeReason") });
      notify = !!change && bool(fd, "notifyClient");
      await tx.update(appointments).set({
        artistId, serviceId: strOrNull(fd, "serviceId"), clientId, startsAt, endsAt,
        blockedUntil: new Date(+endsAt + buffer), reminderSentAt: +startsAt === +a.startsAt ? a.reminderSentAt : null, location: (str(fd, "location") || "studio") as "studio" | "on_site",
        address: strOrNull(fd, "address"), notes: strOrNull(fd, "notes"),
        priceCents: str(fd, "price") ? Math.round(Number(str(fd, "price")) * 100) : a.priceCents,
      }).where(eq(appointments.id, id));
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
    if (!["confirmed", "no_show", "cancelled"].includes(status)) throw new Error("Estado no válido");
    await asStaff(staff.id, async (tx) => {
      const [u] = await tx.update(appointments).set({ status, holdExpiresAt: null, cancelledReason: status === "cancelled" ? "staff" : null })
        .where(eq(appointments.id, id)).returning({ id: appointments.id });
      if (!u) throw new Error("Cita no encontrada");
      await audit(tx, staff.id, "appointment.status", "appointments", id, null, { status, from: "calendar" });
    });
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
  if (!can(staff.role, "calendar.view") && !can(staff.role, "calendar.own")) return null;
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
    if (collect && collect.how !== "later" && !can(staff.role, "payments.record")) throw new Error("No tienes permiso para registrar pagos");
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
