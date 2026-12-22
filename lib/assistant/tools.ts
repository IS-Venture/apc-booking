import "server-only";
/**
 * The assistant's tools. Each one says which access it needs; the chat only offers the tools the signed-in
 * staff member may use, and every query runs inside asStaff, so RLS limits what it sees (an artist sees
 * only her own appointments). The propose_* tools never write: they return a proposal card.
 */
import { z } from "zod";
import type Anthropic from "@anthropic-ai/sdk";
import { and, asc, desc, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import * as schema from "@/db/schema";
import { appointments, artists, clients, services, workingHours } from "@/db/schema";
import { getTableColumns, getTableName, is, isNull, lte } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { WEBSITE_ACTIONS } from "./website-actions";
import { loadPayoutWeeks } from "../payouts/service";
import { mondayOf } from "../payouts";
import { asStaff, isRlsViolation, type Tx } from "../db";
import { can, type HasPermissions, type Permission } from "../auth/permissions";
import { appointmentHistory, busyByArtist, clientMatches, loadCalendar, QUICK_STATUSES } from "../calendar";
import { SETTING_DEFS, SETTING_GROUPS, canEditSettingGroup, getSettings, type SettingKey } from "../settings";
import { ENTITIES, type EntityKey } from "../admin/entities";
import { freeSlots } from "../availability/slots";
import { addDays, dayBounds, localDate, localTime, zonedDateTime } from "../time";
import { loadReport } from "../reports";
import { ASSISTANT_TABLES, proposeAppointmentChange, proposeAppointmentStatus, proposeRecord, proposeSetting, proposeWebsiteAction, refLabels } from "./proposals";
import type { AssistantMode, ProposalCard } from "./types";

export type ToolWho = HasPermissions & { id: string; language: "es" | "en"; role: string };
type Ctx = { tx: Tx; who: ToolWho };
type Result = { data: unknown } | { proposal: ProposalCard };

type ToolDef<S extends z.ZodType> = {
  name: string; description: string; schema: S; write?: boolean;
  /** any of these permissions (empty = everyone) */
  perms: Permission[];
  run: (c: Ctx, input: z.infer<S>) => Promise<Result>;
};
const tool = <S extends z.ZodType>(d: ToolDef<S>) => d as unknown as ToolDef<z.ZodType>;

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Local studio date, YYYY-MM-DD");
const TIME = z.string().regex(/^\d{1,2}:\d{2}$/).describe("Local studio time, HH:MM (24 h)");
const ID = z.string().uuid();
const pesos = (cents: number | null | undefined) => (cents === null || cents === undefined ? null : cents / 100);
const days = (a: string, b: string) => Math.round((+new Date(`${b}T00:00:00Z`) - +new Date(`${a}T00:00:00Z`)) / 86_400_000);

const CAL: Permission[] = ["calendar.view", "calendar.own"];

/** Tables query_data reads (never login tokens, webhooks, settings or the assistant's own records). */
const QUERY_TABLES: Record<string, PgTable> = Object.fromEntries(
  (Object.values(schema) as unknown[]).filter((v): v is PgTable => is(v, PgTable))
    .map((t) => [getTableName(t), t] as const)
    .filter(([name]) => !["auth_tokens", "webhook_events", "assistant_proposals", "settings"].includes(name)),
);
const HIDDEN = /token|hash|secret|stripe|bsuid|handoff|zernio|password|^photoFile$|^receiptFile$/i;
type AnyColumn = Parameters<typeof eq>[0] & { columnType: string };

const TOOLS = [
  tool({
    name: "list_artists", perms: CAL,
    description: "Active artists with their id, level, skills and weekly working hours (weekday 0 = Sunday). Use the ids in other tools.",
    schema: z.object({}),
    run: async ({ tx }) => {
      const rows = await tx.select().from(artists).where(eq(artists.active, true)).orderBy(asc(artists.sort), asc(artists.name));
      const hours = rows.length ? await tx.select().from(workingHours).where(inArray(workingHours.artistId, rows.map((a) => a.id))) : [];
      return { data: rows.map((a) => ({ id: a.id, name: a.name, level: a.level, skills: a.skills,
        hours: hours.filter((h) => h.artistId === a.id).sort((x, y) => x.weekday - y.weekday || x.startTime.localeCompare(y.startTime)).map((h) => `${h.weekday} ${h.startTime.slice(0, 5)}-${h.endTime.slice(0, 5)}`) })) };
    },
  }),
  tool({
    name: "list_services", perms: [...CAL, "settings"],
    description: "Service catalog: id, name, category, duration and buffer in minutes, base price in pesos, deposit rule, whether clients can book it online. Prices per artist or level are in list_records table service_prices.",
    schema: z.object({ include_inactive: z.boolean().optional() }),
    run: async ({ tx }, i) => {
      const rows = await tx.select().from(services).where(i.include_inactive ? undefined : eq(services.active, true)).orderBy(asc(services.sort), asc(services.nameEs));
      return { data: rows.map((s) => ({ id: s.id, name: s.nameEs, category: s.category, duration_min: s.durationMin, buffer_min: s.bufferMin, base_price_pesos: pesos(s.priceCents),
        deposit: s.depositType === "none" ? null : s.depositType === "percent" ? `${s.depositValue}%` : `$${s.depositValue}`, bookable_online: s.bookableOnline, active: s.active })) };
    },
  }),
  tool({
    name: "list_appointments", perms: CAL,
    description: "Appointments between two local dates (both included, at most 62 days), optionally for some artists or for clients whose name, phone or Instagram matches client_query. Cancelled ones only when include_cancelled.",
    schema: z.object({ from: DATE, to: DATE, artist_ids: z.array(ID).optional(), client_query: z.string().max(80).optional(), include_cancelled: z.boolean().optional() }),
    run: async ({ tx, who }, i) => {
      if (days(i.from, i.to) < 0 || days(i.from, i.to) > 62) throw new Error("Rango inválido: máximo 62 días");
      const data = await loadCalendar(tx, { from: zonedDateTime(i.from, "00:00"), to: zonedDateTime(addDays(i.to, 1), "00:00"), artistIds: i.artist_ids, includeCancelled: i.include_cancelled, q: i.client_query });
      const names = Object.fromEntries(data.artists.map((a) => [a.id, a.name]));
      const list = data.appts.map((x) => ({
        id: x.a.id, date: localDate(x.a.startsAt), start: localTime(x.a.startsAt), end: localTime(x.a.endsAt), artist: names[x.a.artistId] ?? x.a.artistId,
        client: x.clientName, service: (who.language === "en" && x.serviceNameEn) || x.serviceName || (x.a.bridalBookingId ? "Boda" : null), status: x.a.status,
        price_pesos: pesos(x.a.priceCents), payment: x.payment, location: x.a.location, notes: x.a.notes?.slice(0, 200) ?? null,
      }));
      return { data: { count: list.length, appointments: list.slice(0, 200), truncated: list.length > 200 } };
    },
  }),
  tool({
    name: "get_appointment", perms: CAL,
    description: "One appointment in detail: client contact, service, price, status, notes and its reschedule history.",
    schema: z.object({ appointment_id: ID }),
    run: async ({ tx }, i) => {
      const [r] = await tx.select({ a: appointments, artist: artists.name, client: clients, service: services.nameEs })
        .from(appointments).leftJoin(artists, eq(artists.id, appointments.artistId)).leftJoin(clients, eq(clients.id, appointments.clientId)).leftJoin(services, eq(services.id, appointments.serviceId))
        .where(eq(appointments.id, i.appointment_id));
      if (!r) throw new Error("Cita no encontrada");
      const hist = await appointmentHistory(tx, r.a.id);
      return { data: {
        id: r.a.id, date: localDate(r.a.startsAt), start: localTime(r.a.startsAt), end: localTime(r.a.endsAt), duration_min: Math.round((+r.a.endsAt - +r.a.startsAt) / 60_000),
        artist: { id: r.a.artistId, name: r.artist }, service: { id: r.a.serviceId, name: r.service }, status: r.a.status, price_pesos: pesos(r.a.priceCents),
        location: r.a.location, address: r.a.address, notes: r.a.notes, source: r.a.source, bridal: !!r.a.bridalBookingId,
        client: r.client ? { id: r.client.id, name: r.client.fullName, phone: r.client.phoneE164, instagram: r.client.instagramHandle, email: r.client.email, notes: r.client.notes } : null,
        history: hist.map((h) => ({ at: h.createdAt, by: h.who, source: h.source, reason: h.reason, from: `${localDate(h.oldStartsAt)} ${localTime(h.oldStartsAt)} ${h.oldArtist ?? ""}`.trim(), to: `${localDate(h.newStartsAt)} ${localTime(h.newStartsAt)} ${h.newArtist ?? ""}`.trim() })),
      } };
    },
  }),
  tool({
    name: "find_free_times", perms: CAL,
    description: "Free start times on one local date for an appointment of duration_min (+ buffer_min), per artist, within each artist's working hours and around her appointments and time off. Pass exclude_appointment_id when moving that appointment.",
    schema: z.object({ date: DATE, duration_min: z.number().int().min(5).max(720), buffer_min: z.number().int().min(0).max(240).optional(), artist_ids: z.array(ID).optional(), exclude_appointment_id: ID.optional() }),
    run: async ({ tx }, i) => {
      const list = await tx.select().from(artists).where(i.artist_ids?.length ? inArray(artists.id, i.artist_ids) : eq(artists.active, true)).orderBy(asc(artists.sort));
      const ids = list.map((a) => a.id);
      const hours = ids.length ? await tx.select().from(workingHours).where(inArray(workingHours.artistId, ids)) : [];
      const { start, end } = dayBounds(i.date);
      const busy = await busyByArtist(tx, ids, start, end, i.exclude_appointment_id);
      const step = (await getSettings(tx))["booking.step_min"];
      return { data: list.map((a) => ({ artist_id: a.id, artist: a.name,
        free_starts: freeSlots({ date: i.date, hours: hours.filter((h) => h.artistId === a.id), busy: busy[a.id] ?? [], durationMin: i.duration_min, bufferMin: i.buffer_min ?? 0, stepMin: step }).map((d) => localTime(d)) })) };
    },
  }),
  tool({
    name: "search_clients", perms: ["clients"],
    description: "Clients whose name, phone digits or Instagram handle contain the query, with contact details, notes and their next and last appointment.",
    schema: z.object({ query: z.string().min(2).max(80) }),
    run: async ({ tx }, i) => {
      const rows = await tx.select().from(clients).where(clientMatches(i.query)).orderBy(asc(clients.fullName)).limit(20);
      const now = new Date();
      const out = [];
      for (const c of rows) {
        const [next] = await tx.select({ s: appointments.startsAt }).from(appointments).where(and(eq(appointments.clientId, c.id), gte(appointments.startsAt, now), ne(appointments.status, "cancelled"))).orderBy(asc(appointments.startsAt)).limit(1);
        const [last] = await tx.select({ s: appointments.startsAt }).from(appointments).where(and(eq(appointments.clientId, c.id), lt(appointments.startsAt, now))).orderBy(desc(appointments.startsAt)).limit(1);
        const [n] = await tx.select({ n: sql<number>`count(*)::int` }).from(appointments).where(eq(appointments.clientId, c.id));
        out.push({ id: c.id, name: c.fullName, phone: c.phoneE164, instagram: c.instagramHandle, email: c.email, language: c.language, tags: c.tags, notes: c.notes?.slice(0, 300) ?? null,
          appointments: n?.n ?? 0, next: next ? `${localDate(next.s)} ${localTime(next.s)}` : null, last: last ? `${localDate(last.s)} ${localTime(last.s)}` : null });
      }
      return { data: out };
    },
  }),
  tool({
    name: "get_report", perms: ["reports"],
    description: "The Reportes numbers for a date range: payments received by method (amounts in cents), appointments per service (value in cents) and per artist (hours), bridal funnel, how clients found us, lost reasons, median reply time in minutes, and future booked weddings (cents). Use it for revenue, counts and trends.",
    schema: z.object({ from: DATE, to: DATE }),
    run: async ({ tx }, i) => {
      if (days(i.from, i.to) < 0 || days(i.from, i.to) > 800) throw new Error("Rango inválido");
      return { data: { note: "Money values are integer cents of MXN.", ...(await loadReport(tx, i.from, i.to, localDate(new Date()))) } };
    },
  }),
  tool({
    name: "get_settings", perms: ["settings", "pricing"],
    description: "Studio rules from Ajustes → Reglas with key, label, type, current value and allowed options. Money settings are in cents; deposit settings are {type: percent|fixed, value} (fixed in cents). Optionally only one group.",
    schema: z.object({ group: z.string().optional().describe(`One of: ${SETTING_GROUPS.map((g) => g.prefix).join(", ")}`) }),
    run: async ({ tx, who }, i) => {
      const s = await getSettings(tx);
      const keys = (Object.keys(SETTING_DEFS) as SettingKey[]).filter((k) => (!i.group || k.startsWith(`${i.group}.`)) && canEditSettingGroup(who, k.split(".")[0]));
      return { data: keys.map((k) => { const d = SETTING_DEFS[k] as { label: string; type: string; help?: string; options?: { value: string }[] }; return { key: k, label: d.label, type: d.type, value: s[k], ...(d.options && { options: d.options.map((o) => o.value) }), ...(d.help && { help: d.help }) }; }) };
    },
  }),
  tool({
    name: "list_records", perms: ["settings", "pricing", "inbox.reply"],
    description: `Rows of an Ajustes table with its fields (key, label, type, options). Money fields are shown in pesos; ref fields are shown as {id, name}, refs fields as a list of them. Tables: ${ASSISTANT_TABLES.map((k) => `${k} (${ENTITIES[k].title})`).join(", ")}.`,
    schema: z.object({ table: z.string() }),
    run: async ({ tx, who }, i) => {
      if (!(ASSISTANT_TABLES as string[]).includes(i.table)) throw new Error("Tabla desconocida");
      const def = ENTITIES[i.table as EntityKey] as unknown as { title: string; table: typeof artists; perm: Permission; fields: { key: string; label: string; type: string; options?: { value: string }[] }[] };
      if (!can(who, def.perm)) throw new Error("Tu rol no tiene permiso para ver esta tabla.");
      const rows = (await tx.select().from(def.table).limit(300)) as Record<string, unknown>[];
      const names = await refLabels(tx, def.fields as never);
      return { data: {
        table: i.table, title: def.title,
        fields: def.fields.map((f) => ({ key: f.key, label: f.label, type: f.type, ...(f.options && { options: f.options.map((o) => o.value) }) })),
        rows: rows.map((r) => ({ id: r.id, ...Object.fromEntries(def.fields.map((f) => [f.key, f.type === "money" ? pesos(r[f.key] as number | null) : f.type === "ref" && r[f.key] ? { id: r[f.key], name: names[String(r[f.key])] ?? null } : f.type === "refs" ? ((r[f.key] as string[] | null) ?? []).map((id) => ({ id, name: names[id] ?? null })) : r[f.key] ?? null])) })),
      } };
    },
  }),

  tool({
    name: "query_data", perms: [],
    description: `Read rows of any studio table, as the signed-in user may see them (row-level security applies, so a table the user has no access to returns nothing). Tables: ${Object.keys(QUERY_TABLES).join(", ")}. filters: {column: value} equality on camelCase columns (null = empty). Optional date range on date_column (a timestamp or date column) with local dates from/to (both included). Money columns ending in Cents are integer cents. Returns at most 100 rows; tokens and payment-provider ids are left out.`,
    schema: z.object({ table: z.string(), filters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(), date_column: z.string().optional(), from: DATE.optional(), to: DATE.optional(), order_by: z.string().optional(), descending: z.boolean().optional(), limit: z.number().int().min(1).max(100).optional() }),
    run: async ({ tx }, i) => {
      const t = QUERY_TABLES[i.table];
      if (!t) throw new Error("Tabla desconocida");
      const cols = getTableColumns(t) as Record<string, AnyColumn>;
      const col = (k: string) => { const c = cols[k]; if (!c || HIDDEN.test(k)) throw new Error(`Columna desconocida: ${k}`); return c; };
      const conds = Object.entries(i.filters ?? {}).map(([k, v]) => (v === null ? isNull(col(k)) : eq(col(k), v as never)));
      if (i.date_column && (i.from || i.to)) {
        const c = col(i.date_column);
        const isDate = c.columnType === "PgDateString" || c.columnType === "PgDate";
        if (i.from) conds.push(gte(c, (isDate ? i.from : zonedDateTime(i.from, "00:00")) as never));
        if (i.to) conds.push(isDate ? lte(c, i.to as never) : lt(c, zonedDateTime(addDays(i.to, 1), "00:00") as never));
      }
      const order = i.order_by ? (i.descending ? desc(col(i.order_by)) : asc(col(i.order_by))) : undefined;
      const q = tx.select().from(t).where(conds.length ? and(...conds) : undefined).limit(i.limit ?? 50);
      const rows = (await (order ? q.orderBy(order) : q)) as Record<string, unknown>[];
      return { data: { table: i.table, count: rows.length, rows: rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !HIDDEN.test(k)).map(([k, v]) => [k, v instanceof Date ? `${localDate(v)} ${localTime(v)}` : v]))) } };
    },
  }),
  tool({
    name: "get_payouts", perms: ["payouts"],
    description: "What each artist earned per week (Monday to Sunday) between two dates: appointments, weddings, sales and commission in cents, her commission percent (percentBp, 4000 = 40%) and whether the week was paid.",
    schema: z.object({ from: DATE, to: DATE, artist_id: ID.optional() }),
    run: async ({ tx }, i) => {
      if (days(i.from, i.to) < 0 || days(i.from, i.to) > 120) throw new Error("Rango inválido");
      const weeks = await loadPayoutWeeks(tx, mondayOf(i.from), mondayOf(i.to), i.artist_id);
      return { data: weeks.map((w) => ({ artist: w.artist.name, artist_id: w.artist.id, week: w.weekStart, state: w.state, percentBp: w.rate.percentBp, totals: w.totals })) };
    },
  }),

  // ── proposals: nothing is saved until the staff member presses Aceptar ──
  tool({
    name: "propose_appointment_change", perms: ["calendar.edit"], write: true,
    description: "Propose moving or changing one appointment: new local date/time, artist, duration, service, price (pesos, null = no price), notes, location (studio|on_site) or address. Only pass what changes. The staff member sees the change with any schedule warnings and accepts or rejects it; nothing changes before that.",
    schema: z.object({ appointment_id: ID, date: DATE.optional(), time: TIME.optional(), artist_id: ID.optional(), duration_min: z.number().int().min(5).max(1440).optional(),
      service_id: ID.nullable().optional(), price_pesos: z.number().min(0).nullable().optional(), notes: z.string().max(2000).nullable().optional(), location: z.enum(["studio", "on_site"]).optional(),
      address: z.string().max(500).nullable().optional(), reason: z.string().max(500).optional().describe("Reason for the change, saved in the appointment's history") }),
    run: async ({ tx, who }, i) => ({ proposal: await proposeAppointmentChange(tx, who, i) }),
  }),
  tool({
    name: "propose_appointment_status", perms: ["calendar.edit"], write: true,
    description: "Propose confirming, cancelling or marking a no-show on one appointment. Completing an appointment is done on its page because it asks how the rest was paid.",
    schema: z.object({ appointment_id: ID, status: z.enum(QUICK_STATUSES), reason: z.string().max(200).optional() }),
    run: async ({ tx, who }, i) => ({ proposal: await proposeAppointmentStatus(tx, who, i) }),
  }),
  tool({
    name: "propose_setting_change", perms: ["settings", "pricing"], write: true,
    description: "Propose a new value for one studio rule (get_settings shows the keys). Give money in pesos, deposits as {type: percent|fixed, value} (fixed in pesos), lists as arrays, booleans as true/false, times as HH:MM.",
    schema: z.object({ key: z.string(), value: z.unknown() }),
    run: async ({ tx, who }, i) => ({ proposal: await proposeSetting(tx, who, i as { key: string; value: unknown }) }),
  }),
  tool({
    name: "propose_record_change", perms: ["settings", "pricing", "inbox.reply"], write: true,
    description: "Propose changing one row of an Ajustes table (list_records shows tables, fields and ids), or adding a row when id is omitted. values holds only the fields to change, keyed by field key; money in pesos, booleans true/false, multiselect as arrays, refs as ids. Use it for service prices, prices per artist or level, bridal packages, destinations, seasons, travel rates, hotel rules and quote extras (fees).",
    schema: z.object({ table: z.string(), id: ID.optional(), values: z.record(z.string(), z.unknown()) }),
    run: async ({ tx, who }, i) => ({ proposal: await proposeRecord(tx, who, i as { table: string; id?: string; values: Record<string, unknown> }) }),
  }),
  tool({
    name: "propose_website_action", perms: [], write: true,
    description: `Propose doing anything the website's forms do, as the signed-in user, with the same checks. The person sees the fields and accepts or rejects; nothing happens before that. Forms that save a whole record are pre-filled, so send only what changes. fields are form values (true/false for checkboxes, lists as arrays, money in pesos). Actions:\n${Object.entries(WEBSITE_ACTIONS).map(([k, a]) => `- ${k}: ${a.description}${a.sendsToClient ? " SENDS TO THE CLIENT." : ""} Fields: ${Object.entries(a.fields).map(([f, d]) => `${f}${d.desc ? ` (${d.desc})` : ""}`).join(", ")}`).join("\n")}`,
    schema: z.object({ action: z.enum(Object.keys(WEBSITE_ACTIONS) as [string, ...string[]]), fields: z.record(z.string(), z.unknown()) }),
    run: async ({ tx, who }, i) => ({ proposal: await proposeWebsiteAction(tx, who, i as { action: string; fields: Record<string, unknown> }) }),
  }),
];

/** The tools this staff member may use in this mode. */
export function toolsFor(who: HasPermissions, mode: AssistantMode) {
  return TOOLS.filter((t) => (mode === "on" || !t.write) && (!t.perms.length || t.perms.some((p) => can(who, p))));
}

export function toolParams(list: ReturnType<typeof toolsFor>): Anthropic.Beta.BetaTool[] {
  return list.map((t) => {
    const { $schema: _drop, ...schema } = z.toJSONSchema(t.schema, { io: "input" }) as Record<string, unknown>;
    void _drop;
    return { name: t.name, description: t.description, input_schema: schema as Anthropic.Beta.BetaTool.InputSchema };
  });
}

/** Runs one tool call in its own transaction as the staff member (RLS applies). Errors come back as text the model can read and explain. */
export async function runTool(list: ReturnType<typeof toolsFor>, who: ToolWho, name: string, input: unknown): Promise<Result | { error: string }> {
  const t = list.find((x) => x.name === name);
  if (!t) return { error: `Tool ${name} is not available to this user.` };
  const parsed = t.schema.safeParse(input);
  if (!parsed.success) return { error: `Invalid input: ${parsed.error.message}` };
  try {
    return await asStaff(who.id, (tx) => t.run({ tx, who }, parsed.data));
  } catch (e) {
    if (isRlsViolation(e)) return { error: "Tu rol no tiene permiso para hacer este cambio." };
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
