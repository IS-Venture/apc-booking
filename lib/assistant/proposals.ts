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
import { and, eq, gt, gte, inArray, lt, ne } from "drizzle-orm";
import { appointments, artists, assistantProposals, bridalInquiries, clients, conversations, destinations, quotes, services, staffUsers, timeOff, workingHours } from "@/db/schema";
import { asStaff, type Tx } from "../db";
import { WEBSITE_ACTIONS, inquiryOfQuote, runWebsiteAction, toFormValue, type FormFields } from "./website-actions";
import { audit } from "../audit";
import { can, type HasPermissions } from "../auth/permissions";
import { clientMatches, editAppointment, setAppointmentStatus, QUICK_STATUSES } from "../calendar";
import { SETTING_DEFS, canEditSettingGroup, coerceSetting, getSettings, settingCategory, writeSetting, type SettingKey } from "../settings";
import { ENTITIES, coerceEntity, formatRanges, type EntityKey } from "../admin/entities";
import { saveEntityRow } from "../admin/save-entity";
import { scheduleWarnings } from "../availability/schedule-warnings";
import { dayBounds, localDate, localTime, zonedDateTime } from "../time";
import { centsToInput, fmtDateTime, money, parseMoneyToCents } from "../format";
import { trStaff } from "../staff-i18n";
import { t as tEnum } from "../i18n";
import { sendRescheduleNotice } from "../payments/service";
import { MANUAL_METHODS } from "../payments/corrections";
import type { ProposalCard, ProposalView } from "./types";

type Lang = "es" | "en";
type Who = HasPermissions & { id: string; language: Lang };

type ApptFields = { artistId: string; startsAt: string; durationMin: number; serviceId: string | null; clientId: string | null; location: "studio" | "on_site"; address: string | null; notes: string | null; priceCents: number | null };

export type ProposalAction =
  | { kind: "appointment"; appointmentId: string; edit: ApptFields; before: ApptFields; reason: string | null }
  | { kind: "status"; appointmentId: string; status: (typeof QUICK_STATUSES)[number]; reason: string | null; before: { status: string } }
  | { kind: "setting"; key: SettingKey; value: unknown; before: unknown }
  | { kind: "record"; table: EntityKey; id: string | null; newId: string | null; row: Record<string, unknown>; before: Record<string, unknown> | null }
  | { kind: "website"; action: string; fields: FormFields; before: FormFields | null };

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

/** Why a time may not suit the artist: day off, outside her hours, over her time off, or taken. */
async function slotWarnings(tx: Tx, L: Lang, p: { artistId: string; start: Date; end: Date; blockedUntil: Date; except?: string }): Promise<string[]> {
  const tr = (s: string, v?: Record<string, string | number>) => trStaff(s, L, v);
  const out: string[] = [];
  const hours = await tx.select().from(workingHours).where(eq(workingHours.artistId, p.artistId));
  const off = await tx.select().from(timeOff).where(and(eq(timeOff.artistId, p.artistId), lt(timeOff.startsAt, p.end), gt(timeOff.endsAt, p.start)));
  for (const w of scheduleWarnings({ date: localDate(p.start), start: p.start, end: p.end, hours, timeOff: off.map((o) => ({ start: o.startsAt, end: o.endsAt, label: o.reason || trStaff(({ time_off: "Libre", training: "Capacitación", travel: "Viaje", block: "Bloqueo" } as Record<string, string>)[o.kind] ?? o.kind, L) })) })) {
    out.push(w.kind === "day_off" ? tr("Ese día la artista no trabaja.") : w.kind === "outside_hours" ? tr("Fuera del horario de la artista.") : tr("Se cruza con un bloqueo de la artista: {label}", { label: w.label }));
  }
  const clash = await tx.select({ id: appointments.id }).from(appointments).where(and(
    eq(appointments.artistId, p.artistId), p.except ? ne(appointments.id, p.except) : undefined, ne(appointments.status, "cancelled"),
    lt(appointments.startsAt, p.blockedUntil), gt(appointments.blockedUntil, p.start)));
  if (clash.length) out.push(tr("Se cruza con otra cita de la artista: no se podrá guardar."));
  return out;
}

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

  // same warnings as the calendar's reschedule dialog
  const start = new Date(edit.startsAt);
  const end = new Date(+start + edit.durationMin * 60_000);
  const slotChanged = edit.startsAt !== before.startsAt || edit.artistId !== before.artistId || edit.durationMin !== before.durationMin;
  const warnings: string[] = [];
  if (slotChanged) {
    warnings.push(...await slotWarnings(tx, L, { artistId: edit.artistId, start, end, blockedUntil: new Date(+end + (+a.blockedUntil - +a.endsAt)), except: a.id }));
    if (start < new Date()) warnings.push(tr("La nueva hora ya pasó."));
  }
  const title = tr("Cambiar la cita de {client} del {when}", { client: client?.name ?? tr("Sin clienta"), when: when(before.startsAt) });
  const reason = i.reason?.trim().slice(0, 500) || null;
  return sign(who.id, { kind: "appointment", appointmentId: a.id, edit, before, reason },
    { title, lines, warnings, canNotify: slotChanged && !!a.clientId && a.status !== "cancelled", batch: true });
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
    case "multiselect": case "refs": return (v as string[]).map(String);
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
  if (f.type === "multiselect" || f.type === "refs") return Array.isArray(v) ? v.map(String) : String(v).split(",").map((x) => x.trim());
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
    case "refs": return (v as string[]).map((x) => refNames[x] ?? x).join(", ") || "—";
    case "tags": return (v as string[]).join(", ");
    case "ranges": return formatRanges(v);
    default: return String(v);
  }
}

/** id → label of the rows a ref field points to (artists, services…), read under RLS. */
export async function refLabels(tx: Tx, fields: Field[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const f of fields) {
    if ((f.type !== "ref" && f.type !== "refs") || !f.ref || !(f.ref.entity in ENTITIES)) continue;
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

// ── any form of the website (lib/assistant/website-actions.ts) ──────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Names for the ids a form holds (artists, clients, services…), read under RLS. */
async function idNames(tx: Tx, f: FormFields): Promise<Record<string, string>> {
  const ids = [...new Set(Object.values(f).flat().filter((v) => UUID.test(v)))];
  if (!ids.length) return {};
  const out: Record<string, string> = {};
  const add = (rows: { id: string; name: string | null }[]) => { for (const r of rows) if (r.name) out[r.id] = r.name; };
  add(await tx.select({ id: artists.id, name: artists.name }).from(artists).where(inArray(artists.id, ids)));
  add(await tx.select({ id: clients.id, name: clients.fullName }).from(clients).where(inArray(clients.id, ids)));
  add(await tx.select({ id: services.id, name: services.nameEs }).from(services).where(inArray(services.id, ids)));
  add(await tx.select({ id: destinations.id, name: destinations.name }).from(destinations).where(inArray(destinations.id, ids)));
  add(await tx.select({ id: staffUsers.id, name: staffUsers.name }).from(staffUsers).where(inArray(staffUsers.id, ids)));
  add(await tx.select({ id: bridalInquiries.id, name: clients.fullName }).from(bridalInquiries).leftJoin(clients, eq(clients.id, bridalInquiries.clientId)).where(inArray(bridalInquiries.id, ids)));
  add(await tx.select({ id: conversations.id, name: clients.fullName }).from(conversations).leftJoin(clients, eq(clients.id, conversations.clientId)).where(inArray(conversations.id, ids)));
  for (const q of await tx.select({ id: quotes.id, v: quotes.version }).from(quotes).where(inArray(quotes.id, ids))) out[q.id] = `v${q.v}`;
  const [a] = await tx.select({ id: appointments.id, s: appointments.startsAt, c: clients.fullName }).from(appointments).leftJoin(clients, eq(clients.id, appointments.clientId)).where(inArray(appointments.id, ids)).limit(1);
  if (a) out[a.id] = `${a.c ?? ""} ${fmtDateTime(a.s, "d MMM HH:mm")}`.trim();
  return out;
}

const DAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

const showForm = (v: string | string[] | undefined, names: Record<string, string>, L: Lang) => {
  const list = (Array.isArray(v) ? v : [v ?? ""]).filter((x) => x !== "");
  if (!list.length) return "—";
  return list.map((x) => (x === "on" ? trStaff("Sí", L) : names[x] ?? x)).join(", ");
};

/**
 * A new appointment, before its card is shown: what is missing is an error the model reads (so it asks instead
 * of leaving the person a card that cannot be saved), and what looks odd is a warning on the card.
 */
async function checkNewAppointment(tx: Tx, who: Who, f: FormFields): Promise<string[]> {
  const L = who.language;
  const v = (k: string) => one(f[k]).trim();
  const [artist] = UUID.test(v("artistId")) ? await tx.select({ id: artists.id }).from(artists).where(and(eq(artists.id, v("artistId")), eq(artists.active, true))) : [];
  if (!artist || !/^\d{1,2}:\d{2}$/.test(v("time"))) throw new Error("Elige una artista y una hora");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v("date"))) throw new Error("Elige la fecha");
  const [svc] = UUID.test(v("serviceId")) ? await tx.select().from(services).where(eq(services.id, v("serviceId"))) : [];
  if (v("serviceId") && !svc) throw new Error("Servicio no encontrado");
  const duration = Number(v("durationMin")) || svc?.durationMin;
  if (!duration || duration <= 0) throw new Error("Falta la duración");
  if (v("depositPaid")) {
    if (!can(who, "payments.record")) throw new Error("No tienes permiso para registrar pagos");
    if (v("requestDeposit")) throw new Error("El anticipo ya se recibió: no hace falta pedirlo");
    if (parseMoneyToCents(v("depositPaid")) <= 0) throw new Error("Escribe un monto válido");
    if (!(MANUAL_METHODS as readonly string[]).includes(v("depositMethod"))) throw new Error("Elige un método de pago");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v("depositPaidOn")) || v("depositPaidOn") > localDate(new Date())) throw new Error("Falta la fecha en que se recibió el anticipo");
  }

  const start = zonedDateTime(v("date"), v("time").padStart(5, "0"));
  const end = new Date(+start + duration * 60_000);
  const warnings = await slotWarnings(tx, L, { artistId: artist.id, start, end, blockedUntil: new Date(+end + (svc?.bufferMin ?? 0) * 60_000) });
  if (start < new Date()) warnings.push(trStaff("Esa fecha y hora ya pasaron.", L));
  if (v("depositPaid") && v("price") && parseMoneyToCents(v("depositPaid")) > parseMoneyToCents(v("price"))) warnings.push(trStaff("El anticipo es mayor que el precio.", L));
  if (v("requestDeposit")) warnings.push(trStaff("Al aceptar se envía a la clienta.", L));
  if (UUID.test(v("clientId"))) {
    const day = dayBounds(v("date"));
    const [other] = await tx.select({ s: appointments.startsAt }).from(appointments).where(and(eq(appointments.clientId, v("clientId")), ne(appointments.status, "cancelled"), gte(appointments.startsAt, day.start), lt(appointments.startsAt, day.end))).limit(1);
    if (other) warnings.push(trStaff("La clienta ya tiene una cita ese día a las {time}.", L, { time: localTime(other.s) }));
  } else if (v("clientName") && !v("clientPhone") && !v("clientInstagram") && !v("clientEmail")) {
    const [known] = await tx.select({ id: clients.id }).from(clients).where(clientMatches(v("clientName"))).limit(1);
    if (known) warnings.push(trStaff("Ya hay una clienta con ese nombre; al aceptar se crea otra ficha.", L));
  }
  return warnings;
}

export async function proposeWebsiteAction(tx: Tx, who: Who, i: { action: string; fields: Record<string, unknown> }): Promise<ProposalCard> {
  const L = who.language;
  const a = WEBSITE_ACTIONS[i.action];
  if (!a) throw new Error("Acción desconocida");
  if (!(Array.isArray(a.perm) ? a.perm : [a.perm]).some((p) => can(who, p))) throw new Error("Tu rol no tiene permiso para hacer este cambio.");
  const given: FormFields = {};
  for (const [k, v] of Object.entries(i.fields ?? {})) {
    // _return and the like are the page's own: only the declared ones may be set
    if (!/^[A-Za-z][\w-]*$/.test(k) && !(k in a.fields)) throw new Error(`Campos desconocidos: ${k}`);
    given[k] = toFormValue(v);
  }
  if (typeof given.quoteId === "string" && given.quoteId && !given.inquiryId) given.inquiryId = (await inquiryOfQuote(tx, given.quoteId)) ?? "";
  const before = a.prefill ? await a.prefill(tx, { ...given }) : null;
  const fields: FormFields = { ...(before ?? {}), ...given };
  const names = await idNames(tx, fields);
  const label = (k: string) => {
    if (a.fields[k]) return trStaff(a.fields[k].label, L);
    // keys made per line, per day or per service (edit_quote, set_working_hours, set_artist_prices)
    const part: Record<string, string> = { label: "Concepto", desc: "Descripción", qty: "Cantidad", unit: "Precio unitario", kind: "Tipo", opt: "Opcional", sel: "Seleccionada", del: "Borrar" };
    let m = /^(label|desc|qty|unit|kind|opt|sel|del)_(.+)$/.exec(k);
    if (m) return `${trStaff(part[m[1]], L)} · ${one(before?.[`label_${m[2]}`]) || m[2]}`;
    if ((m = /^new_(label|desc|qty|unit|kind|opt|sel)$/.exec(k))) return `${trStaff("Nueva línea", L)} · ${trStaff(part[m[1]], L)}`;
    if ((m = /^d(\d)_(\d)_(start|end)$/.exec(k))) return `${trStaff(DAYS[Number(m[1])], L)} ${trStaff(m[3] === "start" ? "turno {n} inicio" : "turno {n} fin", L, { n: Number(m[2]) + 1 })}`;
    if ((m = /^price_(.+)$/.exec(k))) return `${trStaff("Precio", L)} · ${names[m[1]] ?? m[1]}`;
    return k;
  };
  const isNew = i.action === "create_appointment";
  // several of these cards come together from one photo: values and title as people read them
  const show = (k: string, v: string | string[] | undefined) => {
    const x = one(v);
    if (isNew && x) {
      if (k === "price" || k === "depositPaid") return money(parseMoneyToCents(x));
      if ((k === "date" || k === "depositPaidOn") && /^\d{4}-\d{2}-\d{2}$/.test(x)) return fmtDateTime(zonedDateTime(x, "12:00"), "EEE d MMM yyyy", L);
      if (k === "depositMethod") return tEnum("method", x, L);
      if (k === "status") return tEnum("appointmentStatus", x, L);
      if (k === "location") return tEnum("location", x, L);
    }
    return showForm(v, names, L);
  };
  const same = (x: string | string[] | undefined, y: string | string[] | undefined) => JSON.stringify(x ?? "") === JSON.stringify(y ?? "");
  const lines = Object.keys(given)
    .filter((k) => !before || !same(before[k], given[k]) || ["id", "artistId", "quoteId"].includes(k))
    .map((k) => ({ label: label(k), before: before && !["id", "artistId", "quoteId", "inquiryId"].includes(k) ? show(k, before[k]) : "", after: show(k, given[k]) }));
  if (before && !Object.keys(given).some((k) => !same(before[k], given[k]))) throw new Error("La propuesta no cambia nada.");
  const warnings = a.sendsToClient ? [trStaff("Al aceptar se envía a la clienta.", L)] : isNew ? await checkNewAppointment(tx, who, fields) : [];
  const title = !isNew ? trStaff(a.title, L) : trStaff("Crear cita de {client}: {when}", L, {
    client: names[one(fields.clientId)] || one(fields.clientName) || trStaff("Sin clienta", L),
    when: fmtDateTime(zonedDateTime(one(fields.date), one(fields.time).padStart(5, "0")), L === "en" ? "EEE MMM d, HH:mm" : "EEE d MMM, HH:mm", L),
  });
  const view: ProposalView = {
    title, lines, warnings, canNotify: false, batch: a.batch,
  };
  return sign(who.id, { kind: "website", action: i.action, fields, before }, view);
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
    case "website": throw new Error("Acción desconocida"); // applied by acceptAsStaff, outside this transaction
  }
}

/**
 * Accepts a proposal as the staff member: records its id (so it is applied once) and applies it. Forms of the
 * website run their own transaction, so for those the id is recorded first and removed again if the form fails.
 */
export async function acceptAsStaff(who: Who, pid: string, action: ProposalAction, opts: { notify?: boolean } = {}): Promise<{ message: string; paths: string[] }> {
  const claim = (tx: Tx) => tx.insert(assistantProposals).values({ id: pid, staffUserId: who.id, action: action.kind === "website" ? action.action : action.kind })
    .onConflictDoNothing().returning({ id: assistantProposals.id })
    .then((r) => { if (!r.length) throw new Error("Esta propuesta ya se aplicó."); });
  if (action.kind !== "website") return asStaff(who.id, async (tx) => { await claim(tx); return applyProposal(tx, who, pid, action, opts); });

  const a = WEBSITE_ACTIONS[action.action];
  if (!a || !(Array.isArray(a.perm) ? a.perm : [a.perm]).some((p) => can(who, p))) throw new Error("Tu rol no tiene permiso para hacer este cambio.");
  await asStaff(who.id, async (tx) => {
    if (action.before && a.prefill && JSON.stringify(await a.prefill(tx, { ...action.fields })) !== JSON.stringify(action.before)) throw new Error(STALE);
    await claim(tx);
  });
  let r: Awaited<ReturnType<typeof runWebsiteAction>>;
  try {
    r = await runWebsiteAction(a, action.fields);
  } catch (e) {
    await asStaff(who.id, (tx) => tx.delete(assistantProposals).where(eq(assistantProposals.id, pid)));
    throw e;
  }
  if (!r.ok) {
    await asStaff(who.id, (tx) => tx.delete(assistantProposals).where(eq(assistantProposals.id, pid)));
    throw new Error(r.message ?? "No se pudo guardar.");
  }
  return { message: r.message ? trStaff(r.message, who.language) : trStaff("Guardado", who.language), paths: [] };
}
