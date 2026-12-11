import "server-only";
/**
 * Changes the assistant proposes. Nothing is written when a proposal is made: the chat shows it and the
 * staff member accepts or rejects it. The proposal travels to the browser as a signed token (AUTH_SECRET),
 * so the browser cannot alter it, and applying it runs the same code as the app's own forms
 * (editAppointment, setAppointmentStatus, writeSetting, saveEntityRow) inside asStaff, so RLS,
 * validation, the audit log and the reschedule history all apply.
 */
import { randomUUID } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { and, eq, gt, lt, ne } from "drizzle-orm";
import { appointments, artists, clients, services, timeOff, workingHours } from "@/db/schema";
import type { Tx } from "../db";
import { audit } from "../audit";
import { can, type HasPermissions } from "../auth/permissions";
import { editAppointment, setAppointmentStatus, QUICK_STATUSES } from "../calendar";
import { SETTING_DEFS, canEditSettingGroup, coerceSetting, getSettings, settingCategory, writeSetting, type SettingKey } from "../settings";
import { ENTITIES, coerceEntity, formatRanges, type EntityKey } from "../admin/entities";
import { saveEntityRow } from "../admin/save-entity";
import { scheduleWarnings } from "../availability/schedule-warnings";
import { localDate, localTime, zonedDateTime } from "../time";
import { centsToInput, fmtDateTime, money } from "../format";
import { trStaff } from "../staff-i18n";
import { t as tEnum } from "../i18n";
import { sendRescheduleNotice } from "../payments/service";
import type { ProposalCard, ProposalView } from "./types";

type Lang = "es" | "en";
type Who = HasPermissions & { id: string; language: Lang };

type ApptFields = { artistId: string; startsAt: string; durationMin: number; serviceId: string | null; clientId: string | null; location: "studio" | "on_site"; address: string | null; notes: string | null; priceCents: number | null };

export type ProposalAction =
  | { kind: "appointment"; appointmentId: string; edit: ApptFields; before: ApptFields; reason: string | null }
  | { kind: "status"; appointmentId: string; status: (typeof QUICK_STATUSES)[number]; reason: string | null; before: { status: string } }
  | { kind: "setting"; key: SettingKey; value: unknown; before: unknown }
  | { kind: "record"; table: EntityKey; id: string | null; newId: string | null; row: Record<string, unknown>; before: Record<string, unknown> | null };

/** Tables of Ajustes the assistant may propose changes to (users and their access are never changed by it). */
export const ASSISTANT_TABLES = (Object.keys(ENTITIES) as EntityKey[]).filter((k) => k !== "staff_users");

const MAX_AGE = "2h";

function secret() {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) throw new Error("AUTH_SECRET must be set (at least 32 characters)");
  return new TextEncoder().encode(`assistant-proposal:${s}`);
}

async function sign(staffId: string, action: ProposalAction, view: ProposalView): Promise<ProposalCard> {
  const id = randomUUID();
  const token = await new SignJWT({ action, pid: id } as unknown as Record<string, unknown>).setProtectedHeader({ alg: "HS256" })
    .setSubject(staffId).setIssuedAt().setExpirationTime(MAX_AGE).sign(secret());
  return { id, token, view };
}

export async function readProposal(token: string, staffId: string): Promise<{ id: string; action: ProposalAction }> {
  try {
    const { payload } = await jwtVerify(token, secret());
    if (payload.sub !== staffId) throw new Error("La propuesta venció o no es válida. Pídela de nuevo al asistente.");
    return { id: String(payload.pid), action: payload.action as ProposalAction };
  } catch {
    throw new Error("La propuesta venció o no es válida. Pídela de nuevo al asistente.");
  }
}

// ── appointments ──────────────────────────────────────────────────────────

const apptFields = (a: typeof appointments.$inferSelect): ApptFields => ({
  artistId: a.artistId, startsAt: a.startsAt.toISOString(), durationMin: Math.round((+a.endsAt - +a.startsAt) / 60_000), serviceId: a.serviceId,
  clientId: a.clientId, location: a.location, address: a.address, notes: a.notes, priceCents: a.priceCents,
});

export type AppointmentChangeInput = {
  appointment_id: string; date?: string; time?: string; artist_id?: string; duration_min?: number; service_id?: string | null;
  price_pesos?: number | null; notes?: string | null; location?: "studio" | "on_site"; address?: string | null; reason?: string | null;
};

export async function proposeAppointmentChange(tx: Tx, who: Who, i: AppointmentChangeInput): Promise<ProposalCard> {
  const L = who.language;
  if (!can(who, "calendar.edit")) throw new Error("Tu acceso no permite cambiar citas.");
  const [a] = await tx.select().from(appointments).where(eq(appointments.id, i.appointment_id));
  if (!a) throw new Error("Cita no encontrada");
  const before = apptFields(a);
  const date = i.date ?? localDate(a.startsAt);
  const time = i.time ?? localTime(a.startsAt);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{1,2}:\d{2}$/.test(time)) throw new Error("Fecha u hora inválida (usa AAAA-MM-DD y HH:MM)");
  const edit: ApptFields = {
    ...before,
    startsAt: zonedDateTime(date, time.padStart(5, "0")).toISOString(),
    ...(i.artist_id !== undefined && { artistId: i.artist_id }),
    ...(i.duration_min !== undefined && { durationMin: Math.round(i.duration_min) }),
    ...(i.service_id !== undefined && { serviceId: i.service_id }),
    ...(i.price_pesos !== undefined && { priceCents: i.price_pesos === null ? null : Math.round(i.price_pesos * 100) }),
    ...(i.notes !== undefined && { notes: i.notes?.trim() || null }),
    ...(i.location !== undefined && { location: i.location }),
    ...(i.address !== undefined && { address: i.address?.trim() || null }),
  };
  if (!(edit.durationMin > 0 && edit.durationMin <= 24 * 60)) throw new Error("Duración inválida");
  if (edit.priceCents !== null && edit.priceCents < 0) throw new Error("Precio inválido");

  const names = async (ids: string[]) => Object.fromEntries((await tx.select({ id: artists.id, name: artists.name }).from(artists)).filter((r) => ids.includes(r.id)).map((r) => [r.id, r.name]));
  const artistNames = await names([before.artistId, edit.artistId]);
  if (!artistNames[edit.artistId]) throw new Error("Artista no encontrada");
  const svcIds = [before.serviceId, edit.serviceId].filter((x): x is string => !!x);
  const svcNames = Object.fromEntries((await tx.select({ id: services.id, name: services.nameEs, nameEn: services.nameEn }).from(services)).filter((s) => svcIds.includes(s.id)).map((s) => [s.id, (L === "en" && s.nameEn) || s.name]));
  if (edit.serviceId && !svcNames[edit.serviceId]) throw new Error("Servicio no encontrado");
  const [client] = a.clientId ? await tx.select({ name: clients.fullName }).from(clients).where(eq(clients.id, a.clientId)) : [];

  const tr = (s: string, v?: Record<string, string | number>) => trStaff(s, L, v);
  const when = (iso: string) => fmtDateTime(iso, L === "en" ? "EEE MMM d, HH:mm" : "EEE d MMM, HH:mm", L);
  const lines: ProposalView["lines"] = [];
  const row = (label: string, b: string, n: string) => { if (b !== n) lines.push({ label: tr(label), before: b, after: n }); };
  row("Fecha y hora", when(before.startsAt), when(edit.startsAt));
  row("Artista", artistNames[before.artistId] ?? "—", artistNames[edit.artistId]);
  row("Duración", `${before.durationMin} min`, `${edit.durationMin} min`);
  row("Servicio", before.serviceId ? svcNames[before.serviceId] ?? "—" : "—", edit.serviceId ? svcNames[edit.serviceId] : "—");
  row("Precio", before.priceCents === null ? "—" : money(before.priceCents), edit.priceCents === null ? "—" : money(edit.priceCents));
  row("Lugar", tEnum("location", before.location, L), tEnum("location", edit.location, L));
  row("Dirección", before.address ?? "—", edit.address ?? "—");
  row("Notas", before.notes ?? "—", edit.notes ?? "—");
  if (!lines.length) throw new Error("La propuesta no cambia nada de la cita.");

  // same warnings as the calendar's reschedule dialog: day off, outside her hours, over her time off
  const start = new Date(edit.startsAt);
  const end = new Date(+start + edit.durationMin * 60_000);
  const slotChanged = edit.startsAt !== before.startsAt || edit.artistId !== before.artistId || edit.durationMin !== before.durationMin;
  const warnings: string[] = [];
  if (slotChanged) {
    const hours = await tx.select().from(workingHours).where(eq(workingHours.artistId, edit.artistId));
    const off = await tx.select().from(timeOff).where(and(eq(timeOff.artistId, edit.artistId), lt(timeOff.startsAt, end), gt(timeOff.endsAt, start)));
    for (const w of scheduleWarnings({ date: localDate(start), start, end, hours, timeOff: off.map((o) => ({ start: o.startsAt, end: o.endsAt, label: o.reason || trStaff(({ time_off: "Libre", training: "Capacitación", travel: "Viaje", block: "Bloqueo" } as Record<string, string>)[o.kind] ?? o.kind, L) })) })) {
      warnings.push(w.kind === "day_off" ? tr("Ese día la artista no trabaja.") : w.kind === "outside_hours" ? tr("Fuera del horario de la artista.") : tr("Se cruza con un bloqueo de la artista: {label}", { label: w.label }));
    }
    const clash = await tx.select({ id: appointments.id }).from(appointments).where(and(
      eq(appointments.artistId, edit.artistId), ne(appointments.id, a.id), ne(appointments.status, "cancelled"),
      lt(appointments.startsAt, new Date(+end + (+a.blockedUntil - +a.endsAt))), gt(appointments.blockedUntil, start)));
    if (clash.length) warnings.push(tr("Se cruza con otra cita de la artista: no se podrá guardar."));
    if (start < new Date()) warnings.push(tr("La nueva hora ya pasó."));
  }
  const title = tr("Cambiar la cita de {client} del {when}", { client: client?.name ?? tr("Sin clienta"), when: when(before.startsAt) });
  const reason = i.reason?.trim().slice(0, 500) || null;
  return sign(who.id, { kind: "appointment", appointmentId: a.id, edit, before, reason },
    { title, lines, warnings, canNotify: slotChanged && !!a.clientId && a.status !== "cancelled" });
}

export async function proposeAppointmentStatus(tx: Tx, who: Who, i: { appointment_id: string; status: (typeof QUICK_STATUSES)[number]; reason?: string | null }): Promise<ProposalCard> {
  const L = who.language;
  if (!can(who, "calendar.edit")) throw new Error("Tu acceso no permite cambiar citas.");
  if (!QUICK_STATUSES.includes(i.status)) throw new Error("Estado no válido");
  const [a] = await tx.select({ a: appointments, client: clients.fullName }).from(appointments).leftJoin(clients, eq(clients.id, appointments.clientId)).where(eq(appointments.id, i.appointment_id));
  if (!a) throw new Error("Cita no encontrada");
  if (a.a.status === i.status) throw new Error("La cita ya tiene ese estado.");
  const when = fmtDateTime(a.a.startsAt, L === "en" ? "EEE MMM d, HH:mm" : "EEE d MMM, HH:mm", L);
  const view: ProposalView = {
    title: trStaff("Cambiar el estado de la cita de {client} del {when}", L, { client: a.client ?? trStaff("Sin clienta", L), when }),
    lines: [{ label: trStaff("Estado", L), before: tEnum("appointmentStatus", a.a.status, L), after: tEnum("appointmentStatus", i.status, L) }],
    warnings: i.status === "cancelled" ? [trStaff("Cancelar no devuelve el anticipo ni avisa a la clienta.", L)] : [], canNotify: false,
  };
  return sign(who.id, { kind: "status", appointmentId: a.a.id, status: i.status, reason: i.reason?.trim().slice(0, 200) || null, before: { status: a.a.status } }, view);
}

// ── settings (Ajustes → Reglas) ──────────────────────────────────────────

/** A setting's value as people read it (money in pesos, lists joined). */
export function showSetting(key: SettingKey, v: unknown, L: Lang): string {
  const def = SETTING_DEFS[key] as { type: string; options?: { value: string; label: string }[] };
  if (v === null || v === undefined || v === "") return "—";
  switch (def.type) {
    case "boolean": return trStaff(v ? "Sí" : "No", L);
    case "money": return money(v as number);
    case "deposit": { const d = v as { type: string; value: number }; return d.type === "fixed" ? money(d.value) : `${d.value} %`; }
    case "list": case "number_list": return (v as unknown[]).join(", ");
    case "select": return trStaff(def.options?.find((o) => o.value === v)?.label ?? String(v), L);
    default: return String(v);
  }
}

/** The model gives values as JSON; coerceSetting expects what the Reglas form sends. */
function settingFormValue(key: SettingKey, v: unknown): unknown {
  const def = SETTING_DEFS[key] as { type: string };
  if (def.type === "boolean") return v === true || v === "true" || v === "on";
  if (def.type === "list" || def.type === "number_list") return Array.isArray(v) ? v.join("\n") : v;
  if (def.type === "deposit") return v && typeof v === "object" ? v : { type: "percent", value: v };
  return typeof v === "number" ? String(v) : v;
}

export async function proposeSetting(tx: Tx, who: Who, i: { key: string; value: unknown }): Promise<ProposalCard> {
  const L = who.language;
  if (!(i.key in SETTING_DEFS)) throw new Error("Ajuste desconocido");
  const key = i.key as SettingKey;
  if (!canEditSettingGroup(who, settingCategory(key))) throw new Error("Tu rol no puede cambiar estas reglas.");
  if (key === "ai.assistant_mode" || key === "ai.assistant_model") throw new Error("El asistente no cambia sus propios ajustes: hazlo en Ajustes → Reglas → Asistente de IA.");
  const value = coerceSetting(key, settingFormValue(key, i.value));
  const before = (await getSettings(tx))[key];
  if (JSON.stringify(before) === JSON.stringify(value)) throw new Error("La propuesta no cambia nada.");
  const view: ProposalView = {
    title: trStaff("Cambiar una regla: {label}", L, { label: trStaff(SETTING_DEFS[key].label, L) }),
    lines: [{ label: trStaff(SETTING_DEFS[key].label, L), before: showSetting(key, before, L), after: showSetting(key, value, L) }], warnings: [], canNotify: false,
  };
  return sign(who.id, { kind: "setting", key, value, before }, view);
}

// ── Ajustes tables: services, prices, packages, destinations, travel, fees… ──

type Field = { key: string; label: string; type: string; options?: { value: string; label: string }[]; ref?: { entity: string; label: string } };

/** A stored value as the Ajustes form shows it (what coerceEntity reads back). */
function formValue(f: Field, v: unknown): string | string[] {
  if (v === null || v === undefined) return "";
  switch (f.type) {
    case "bool": return v ? "on" : "";
    case "money": return centsToInput(v as number);
    case "multiselect": return (v as string[]).map(String);
    case "tags": return (v as string[]).join(", ");
    case "ranges": return formatRanges(v);
    default: return String(v);
  }
}

/** What the Ajustes editor pre-fills for a new row: "active"/"offered" on, a required choice on its first option. */
function newRowDefault(f: Field & { nullable?: boolean }): string {
  if (f.type === "bool") return f.key === "active" || f.key === "offered" ? "on" : "";
  if (f.type === "select" && !f.nullable) return f.options?.[0]?.value ?? "";
  return "";
}

/** The model's value for a field (money in pesos, true/false, lists) as the form would send it. */
function modelValue(f: Field, v: unknown): string | string[] {
  if (v === null || v === undefined) return "";
  if (f.type === "bool") return v === true || v === "true" || v === "on" ? "on" : "";
  if (f.type === "multiselect") return Array.isArray(v) ? v.map(String) : String(v).split(",").map((x) => x.trim());
  if (f.type === "tags" && Array.isArray(v)) return v.join(", ");
  if (f.type === "ranges" && Array.isArray(v)) return formatRanges(v);
  return String(v);
}

/** A field's value as people read it, refs by name. */
export function showField(f: Field, v: unknown, L: Lang, refNames: Record<string, string>): string {
  if (v === null || v === undefined || v === "") return "—";
  switch (f.type) {
    case "bool": return trStaff(v ? "Sí" : "No", L);
    case "money": return money(v as number);
    case "select": return trStaff(f.options?.find((o) => o.value === v)?.label ?? String(v), L);
    case "multiselect": return (v as string[]).map((x) => trStaff(f.options?.find((o) => o.value === x)?.label ?? x, L)).join(", ");
    case "ref": return refNames[String(v)] ?? String(v);
    case "tags": return (v as string[]).join(", ");
    case "ranges": return formatRanges(v);
    default: return String(v);
  }
}

/** id → label of the rows a ref field points to (artists, services…), read under RLS. */
export async function refLabels(tx: Tx, fields: Field[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const f of fields) {
    if (f.type !== "ref" || !f.ref || !(f.ref.entity in ENTITIES)) continue;
    const t = ENTITIES[f.ref.entity as EntityKey].table as typeof artists;
    const rows = (await tx.select().from(t)) as Record<string, unknown>[];
    for (const r of rows) out[String(r.id)] = String(r[f.ref.label] ?? r.id);
  }
  return out;
}

export async function proposeRecord(tx: Tx, who: Who, i: { table: string; id?: string | null; values: Record<string, unknown> }): Promise<ProposalCard> {
  const L = who.language;
  if (!(ASSISTANT_TABLES as string[]).includes(i.table)) throw new Error("Tabla desconocida");
  const key = i.table as EntityKey;
  const def = ENTITIES[key] as unknown as { title: string; table: typeof artists; perm: Parameters<typeof can>[1]; fields: Field[] };
  if (!can(who, def.perm)) throw new Error("Tu rol no tiene permiso para hacer este cambio.");
  const unknownFields = Object.keys(i.values ?? {}).filter((k) => !def.fields.some((f) => f.key === k));
  if (unknownFields.length) throw new Error(`Campos desconocidos: ${unknownFields.join(", ")}`);
  let current: Record<string, unknown> | null = null;
  if (i.id) {
    [current] = (await tx.select().from(def.table).where(eq(def.table.id, i.id))) as Record<string, unknown>[];
    if (!current) throw new Error("Registro no encontrado");
  }
  const fd = new FormData();
  for (const f of def.fields) {
    const v = Object.hasOwn(i.values ?? {}, f.key) ? modelValue(f, i.values[f.key]) : current ? formValue(f, current[f.key]) : newRowDefault(f);
    for (const x of Array.isArray(v) ? v : [v]) if (x !== "") fd.append(f.key, x);
  }
  const row = coerceEntity(def as never, fd);
  const names = await refLabels(tx, def.fields);
  const lines: ProposalView["lines"] = [];
  for (const f of def.fields) {
    const b = current ? showField(f, current[f.key], L, names) : "—";
    const n = showField(f, row[f.key], L, names);
    if (b !== n) lines.push({ label: trStaff(f.label, L), before: b, after: n });
  }
  if (!lines.length) throw new Error("La propuesta no cambia nada.");
  const before = current ? Object.fromEntries(def.fields.map((f) => [f.key, current![f.key] ?? null])) : null;
  const name = current ? showField(def.fields[0], current[def.fields[0].key], L, names) : "";
  const view: ProposalView = {
    title: current ? trStaff("Cambiar en {table}: {name}", L, { table: trStaff(def.title, L), name }) : trStaff("Agregar a {table}", L, { table: trStaff(def.title, L) }),
    lines, warnings: [], canNotify: false,
  };
  return sign(who.id, { kind: "record", table: key, id: current ? String(current.id) : null, newId: current ? null : randomUUID(), row, before }, view);
}

// ── applying an accepted proposal ─────────────────────────────────────────

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const STALE = "Esto cambió desde la propuesta. Pide al asistente una propuesta nueva.";

/** Runs inside asStaff. Checks the access again and that nothing changed since the proposal. */
export async function applyProposal(tx: Tx, who: Who, pid: string, action: ProposalAction, opts: { notify?: boolean } = {}): Promise<{ message: string; paths: string[] }> {
  const L = who.language;
  switch (action.kind) {
    case "appointment": {
      if (!can(who, "calendar.edit")) throw new Error("Tu acceso no permite cambiar citas.");
      const [a] = await tx.select().from(appointments).where(eq(appointments.id, action.appointmentId));
      if (!a) throw new Error("Cita no encontrada");
      if (!same(apptFields(a), action.before)) throw new Error(STALE);
      const e = action.edit;
      const { change } = await editAppointment(tx, a.id, { ...e, startsAt: new Date(e.startsAt) }, { staffId: who.id, reason: action.reason });
      await audit(tx, who.id, "assistant.apply", "appointments", a.id, action.before, { ...e, proposal: pid });
      let message = trStaff("Cita actualizada", L);
      if (change && opts.notify) {
        const r = await sendRescheduleNotice(tx, a.id, a.startsAt);
        message = trStaff(r?.ok && r.via === "pending" ? "Cambio guardado; el aviso a la clienta quedó en Hoy para enviarlo" : r?.ok ? "Cambio guardado y aviso enviado a la clienta" : "Cambio guardado; no se pudo enviar el aviso a la clienta", L);
      }
      return { message, paths: ["/calendar", `/calendar/${a.id}`, "/today"] };
    }
    case "status": {
      if (!can(who, "calendar.edit")) throw new Error("Tu acceso no permite cambiar citas.");
      const [a] = await tx.select({ status: appointments.status }).from(appointments).where(eq(appointments.id, action.appointmentId));
      if (!a) throw new Error("Cita no encontrada");
      if (a.status !== action.before.status) throw new Error(STALE);
      await setAppointmentStatus(tx, action.appointmentId, action.status, { staffId: who.id, from: "assistant", reason: action.reason });
      return { message: trStaff("Estado actualizado", L), paths: ["/calendar", `/calendar/${action.appointmentId}`, "/today"] };
    }
    case "setting": {
      if (!canEditSettingGroup(who, settingCategory(action.key))) throw new Error("Tu rol no puede cambiar estas reglas.");
      if (!same((await getSettings(tx))[action.key], action.before)) throw new Error(STALE);
      const value = coerceSetting(action.key, settingFormValue(action.key, action.value));
      await writeSetting(tx, action.key, value);
      await audit(tx, who.id, "update", "settings", settingCategory(action.key), { [action.key]: action.before }, { [action.key]: value, from: "assistant", proposal: pid });
      return { message: trStaff("Reglas guardadas", L), paths: ["/settings", "/settings/rules"] };
    }
    case "record": {
      const def = ENTITIES[action.table] as unknown as { table: typeof artists; perm: Parameters<typeof can>[1]; fields: Field[] };
      if (!(ASSISTANT_TABLES as string[]).includes(action.table) || !can(who, def.perm)) throw new Error("Tu rol no tiene permiso para hacer este cambio.");
      if (action.id) {
        const [cur] = (await tx.select().from(def.table).where(eq(def.table.id, action.id))) as Record<string, unknown>[];
        if (!cur) throw new Error("Registro no encontrado");
        if (!same(Object.fromEntries(def.fields.map((f) => [f.key, cur[f.key] ?? null])), action.before)) throw new Error(STALE);
        await saveEntityRow(tx, who.id, action.table, action.id, action.row);
      } else {
        // the id is fixed in the proposal, so accepting it twice fails instead of adding two rows
        const [exists] = await tx.select({ id: def.table.id }).from(def.table).where(eq(def.table.id, action.newId!));
        if (exists) throw new Error("Esta propuesta ya se aplicó.");
        await saveEntityRow(tx, who.id, action.table, null, { ...action.row, id: action.newId });
      }
      return { message: trStaff("Guardado", L), paths: ["/settings", `/settings/e/${action.table}`, "/reservar", "/novias"] };
    }
  }
}
