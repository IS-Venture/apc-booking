import { describe, expect, it, vi } from "vitest";

// the website's forms read the signed-in user from the session cookie and revalidate pages:
// outside a request, the test stands in for both
const current = vi.hoisted(() => ({ staff: null as unknown }));
vi.mock("@/lib/auth/session", () => ({ requireStaff: async () => current.staff, getStaff: async () => current.staff }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
import { and, eq, sql } from "drizzle-orm";
import { asStaff, db } from "@/lib/db";
import { appointmentChanges, appointments, artistCommissions, auditLog, bridalInquiries, chatNotices, clients, emailLog, paymentInstallments, payments, quoteExtras, quoteLines, quotes, services, staffUsers } from "@/db/schema";
import { effectivePermissions } from "@/lib/auth/permissions";
import { runTool, toolsFor, type ToolWho } from "@/lib/assistant/tools";
import { acceptAsStaff, applyProposal, readProposal } from "@/lib/assistant/proposals";
import { getSettings } from "@/lib/settings";
import { localDate, localTime } from "@/lib/time";
import type { ProposalCard } from "@/lib/assistant/types";
import { artistId, nextWeekday, serviceId, uniq } from "./helpers";
import { createAppointment } from "@/lib/calendar";
import { zonedDateTime } from "@/lib/time";

async function who(email: string): Promise<ToolWho & { name: string }> {
  const [u] = await db.select().from(staffUsers).where(sql`lower(${staffUsers.email}) = ${email}`);
  return { id: u.id, name: u.name, role: u.role, language: "es", permissions: effectivePermissions(u.role, u.permissions) };
}

async function card(w: ToolWho, name: string, input: unknown): Promise<ProposalCard> {
  const r = await runTool(toolsFor(w, "on"), w, name, input);
  if (!("proposal" in r)) throw new Error(`expected a proposal: ${JSON.stringify(r)}`);
  return r.proposal;
}

async function accept(w: ToolWho, c: ProposalCard) {
  const { id, action } = await readProposal(c.token, w.id);
  return asStaff(w.id, (tx) => applyProposal(tx, w, id, action));
}

/** A new appointment with Carla on a free morning a few weeks ahead (her own week, so nothing overlaps). */
let weeks = 20;
async function acceptWebsite(w: ToolWho, c: ProposalCard) {
  current.staff = w;
  const { id, action } = await readProposal(c.token, w.id);
  return acceptAsStaff(w, id, action);
}

async function futureAppt() {
  const date = localDate(new Date(Date.now() + 7 * 86_400_000 * weeks++));
  return createAppointment(db, { artistId: await artistId("Carla"), serviceId: null, clientId: null, startsAt: zonedDateTime(date, "10:00"), durationMin: 60, notes: "prueba" });
}

describe("assistant tools", () => {
  it("offers only the tools the user's access and the mode allow", async () => {
    const owner = await who("ines@example.com");
    const artist = await who("carla@example.com");
    const names = (w: ToolWho, m: "on" | "read_only") => toolsFor(w, m).map((t) => t.name);
    expect(names(owner, "on")).toContain("propose_appointment_change");
    expect(names(owner, "read_only").some((n) => n.startsWith("propose_"))).toBe(false);
    expect(names(artist, "on")).toContain("list_appointments");
    expect(names(artist, "on")).not.toContain("get_report");
    expect(names(artist, "on").filter((n) => n.startsWith("propose_"))).toEqual(["propose_website_action"]); // her own time off
    // a tool the user does not have is refused even if the model asks for it
    expect(await runTool(toolsFor(artist, "on"), artist, "get_report", { from: "2026-01-01", to: "2026-01-31" })).toEqual({ error: expect.stringContaining("not available") });
  });

  it("an artist only sees her own appointments (RLS)", async () => {
    const artist = await who("carla@example.com");
    const [u] = await db.select().from(staffUsers).where(eq(staffUsers.email, "carla@example.com"));
    const today = localDate(new Date());
    const r = await runTool(toolsFor(artist, "read_only"), artist, "list_appointments", { from: today, to: localDate(new Date(Date.now() + 60 * 86_400_000)) });
    if (!("data" in r)) throw new Error(JSON.stringify(r));
    const [carla] = (await db.execute(sql`select name from artists where id = ${u.artistId}`)) as unknown as { name: string }[];
    const list = (r.data as { appointments: { artist: string }[] }).appointments;
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((x) => x.artist === carla.name)).toBe(true);
  });

  it("answers stats and settings questions with read tools", async () => {
    const owner = await who("ines@example.com");
    const report = await runTool(toolsFor(owner, "read_only"), owner, "get_report", { from: "2026-01-01", to: "2026-12-31" });
    expect(report).toHaveProperty("data.byService");
    const settings = await runTool(toolsFor(owner, "read_only"), owner, "get_settings", { group: "payments" });
    expect((settings as { data: { key: string }[] }).data.map((x) => x.key)).toContain("payments.deposit_ana_paula");
  });

  it("moving an appointment is a proposal until accepted, then it goes through the edit history", async () => {
    const owner = await who("ines@example.com");
    const a = await futureAppt();
    const date = localDate(a.startsAt);
    const time = localTime(new Date(+a.startsAt - 30 * 60_000));
    const c = await card(owner, "propose_appointment_change", { appointment_id: a.id, date, time, reason: "La clienta pidió antes" });
    expect(c.view.lines[0].label).toBe("Fecha y hora");
    const [still] = await db.select().from(appointments).where(eq(appointments.id, a.id));
    expect(+still.startsAt).toBe(+a.startsAt); // nothing changed yet

    await accept(owner, c);
    const [after] = await db.select().from(appointments).where(eq(appointments.id, a.id));
    expect(+after.startsAt).toBe(+a.startsAt - 30 * 60_000);
    const [hist] = await db.select().from(appointmentChanges).where(eq(appointmentChanges.appointmentId, a.id));
    expect(hist).toMatchObject({ source: "edit", reason: "La clienta pidió antes", changedBy: owner.id });
    // accepting the same card again is refused: the appointment no longer matches it
    await expect(accept(owner, c)).rejects.toThrow(/cambió desde la propuesta/);
  });

  it("a proposal cannot be applied by someone else or after a change", async () => {
    const owner = await who("ines@example.com");
    const admin = await who("asistente@example.com");
    const a = await futureAppt();
    const c = await card(owner, "propose_appointment_change", { appointment_id: a.id, notes: `nota ${uniq()}` });
    await expect(readProposal(c.token, admin.id)).rejects.toThrow(/no es válida/);
    await expect(readProposal(c.token.slice(0, -2) + "xx", owner.id)).rejects.toThrow(/no es válida/);
    await db.update(appointments).set({ notes: "otra" }).where(eq(appointments.id, a.id));
    await expect(accept(owner, c)).rejects.toThrow(/cambió desde la propuesta/);
  });

  it("a user without calendar.edit cannot get a proposal for appointments", async () => {
    const quoter = await who("camila@example.com");
    const a = await futureAppt();
    expect(toolsFor(quoter, "on").map((t) => t.name)).not.toContain("propose_appointment_change");
    expect(await runTool(toolsFor(quoter, "on"), quoter, "propose_appointment_change", { appointment_id: a.id, notes: "x" })).toEqual({ error: expect.stringContaining("not available") });
  });

  it("changes a service price, a fee and a rule only after accepting, with an audit row", async () => {
    const owner = await who("ines@example.com");
    // a service of its own, so the other test files keep the seed's prices
    const [svc] = await db.insert(services).values({ nameEs: uniq("Servicio "), category: "social", durationMin: 60, priceCents: 180000, active: false }).returning();
    const newPrice = (svc.priceCents ?? 0) / 100 + 50;
    const c = await card(owner, "propose_record_change", { table: "services", id: svc.id, values: { priceCents: newPrice } });
    expect(c.view.lines).toEqual([{ label: "Precio base", before: expect.any(String), after: expect.stringContaining(newPrice.toLocaleString("en-US")) }]);
    await accept(owner, c);
    const [after] = await db.select().from(services).where(eq(services.id, svc.id));
    expect(after.priceCents).toBe(Math.round(newPrice * 100));
    const audits = await db.select().from(auditLog).where(and(eq(auditLog.entity, "services"), eq(auditLog.entityId, svc.id)));
    expect(audits.length).toBeGreaterThan(0);

    // a new fee: accepting the same card twice adds it once
    const label = uniq("Extra ");
    const add = await card(owner, "propose_record_change", { table: "quote_extras", values: { nameEs: label, amountCents: 300 } });
    await accept(owner, add);
    await expect(accept(owner, add)).rejects.toThrow(/ya se aplicó/);
    expect(await db.select().from(quoteExtras).where(eq(quoteExtras.nameEs, label))).toHaveLength(1);
    // an active travel fee would show up on every later quote (bridal tests check those lines)
    await db.update(quoteExtras).set({ active: false }).where(eq(quoteExtras.nameEs, label));

    const rule = await card(owner, "propose_setting_change", { key: "quotes.validity_days", value: 21 });
    expect((await getSettings(db))["quotes.validity_days"]).not.toBe(21);
    const before = (await getSettings(db))["quotes.validity_days"];
    await accept(owner, rule);
    expect((await getSettings(db))["quotes.validity_days"]).toBe(21);
    await db.execute(sql`update settings set value = ${JSON.stringify(before)}::jsonb where key = 'quotes.validity_days'`);
  });

  it("refuses rules outside the user's access and the assistant's own settings", async () => {
    const quoter = await who("camila@example.com");
    expect(await runTool(toolsFor(quoter, "on"), quoter, "propose_setting_change", { key: "booking.hold_minutes", value: 5 })).toEqual({ error: expect.stringContaining("no puede cambiar") });
    const owner = await who("ines@example.com");
    expect(await runTool(toolsFor(owner, "on"), owner, "propose_setting_change", { key: "ai.assistant_mode", value: "on" })).toEqual({ error: expect.stringContaining("propios ajustes") });
    expect(await runTool(toolsFor(owner, "on"), owner, "propose_record_change", { table: "staff_users", values: { role: "owner" } })).toEqual({ error: "Tabla desconocida" });
  });
});

describe("assistant: the website's forms", () => {
  it("reads any table the user may see, without tokens", async () => {
    const owner = await who("ines@example.com");
    const r = await runTool(toolsFor(owner, "read_only"), owner, "query_data", { table: "bridal_inquiries", limit: 3 });
    if (!("data" in r)) throw new Error(JSON.stringify(r));
    const rows = (r.data as { rows: Record<string, unknown>[] }).rows;
    expect(rows.length).toBeGreaterThan(0);
    expect(Object.keys(rows[0])).not.toContain("formToken");
    expect(Object.keys(rows[0]).some((k) => /token/i.test(k))).toBe(false);
    const artist = await who("carla@example.com");
    const pay = await runTool(toolsFor(artist, "read_only"), artist, "query_data", { table: "payments" });
    expect((pay as { data: { count: number } }).data.count).toBe(0); // RLS: artists see no payments
    expect(await runTool(toolsFor(owner, "read_only"), owner, "query_data", { table: "auth_tokens" })).toEqual({ error: "Tabla desconocida" });
  });

  it("changes an artist's commission through the payouts form, once", async () => {
    const owner = await who("ines@example.com");
    const ana = await artistId("Daniela");
    const c = await card(owner, "propose_website_action", { action: "set_commission", fields: { artistId: ana, percent: 75 } });
    expect(c.view.lines).toContainEqual({ label: "Comisión (%)", before: "", after: "75" });
    await acceptWebsite(owner, c);
    const [row] = await db.select().from(artistCommissions).where(eq(artistCommissions.artistId, ana));
    expect(row.percentBp).toBe(7500);
    await expect(acceptWebsite(owner, c)).rejects.toThrow(/ya se aplicó/);
  });

  it("an admin without payouts cannot propose a commission", async () => {
    const admin = await who("asistente@example.com");
    const r = await runTool(toolsFor(admin, "on"), admin, "propose_website_action", { action: "set_commission", fields: { artistId: await artistId("Daniela"), percent: 10 } });
    expect(r).toEqual({ error: expect.stringContaining("permiso") });
  });

  it("drafts a quote for an inquiry and edits one line, keeping the rest", async () => {
    const owner = await who("ines@example.com");
    const [inq] = await db.select().from(bridalInquiries).where(sql`not exists (select 1 from quotes q where q.inquiry_id = ${bridalInquiries.id}) and ${bridalInquiries.artistId} is not null`).limit(1);
    // a quote needs the additional socials assigned: ask for none
    await db.update(bridalInquiries).set({ extraSocials: 0, hairInterest: "no" }).where(eq(bridalInquiries.id, inq.id));
    const before = await db.select().from(quotes).where(eq(quotes.inquiryId, inq.id));
    const c = await card(owner, "propose_website_action", { action: "create_quote", fields: { id: inq.id } });
    const r = await acceptWebsite(owner, c);
    expect(r.message).toBeTruthy();
    const after = await db.select().from(quotes).where(eq(quotes.inquiryId, inq.id));
    expect(after.length).toBe(before.length + 1);
    const q = after[0];
    const lines = await db.select().from(quoteLines).where(eq(quoteLines.quoteId, q.id));
    expect(lines.length).toBeGreaterThan(0);
    const l = lines[0];
    const edit = await card(owner, "propose_website_action", { action: "edit_quote", fields: { quoteId: q.id, [`unit_${l.id}`]: 12345 } });
    expect(edit.view.lines.find((x) => x.label.startsWith("Precio unitario · "))?.after).toBe("12345");
    await acceptWebsite(owner, edit);
    const lines2 = await db.select().from(quoteLines).where(eq(quoteLines.quoteId, q.id));
    expect(lines2.find((x) => x.id === l.id)?.unitCents).toBe(l.kind === "discount" ? -1234500 : 1234500);
    expect(lines2.length).toBe(lines.length);
    expect(lines2.find((x) => x.id === lines[1]?.id)?.labelEs).toBe(lines[1]?.labelEs);
  });

  it("a form error comes back as the website's message and the card can be retried", async () => {
    const owner = await who("ines@example.com");
    const c = await card(owner, "propose_website_action", { action: "set_commission", fields: { artistId: await artistId("Daniela"), percent: 150 } });
    await expect(acceptWebsite(owner, c)).rejects.toThrow(/Comisión inválida/);
    await expect(acceptWebsite(owner, c)).rejects.toThrow(/Comisión inválida/); // not "already applied"
  });
});

describe("assistant: a page of the paper agenda", () => {
  const create = (w: ToolWho, fields: Record<string, unknown>) => runTool(toolsFor(w, "on"), w, "propose_website_action", { action: "create_appointment", fields });

  it("what is missing goes back to the model instead of becoming a card", async () => {
    const owner = await who("ines@example.com");
    const full = { artistId: await artistId("Carla"), date: nextWeekday(6, 400), time: "10:00", serviceId: await serviceId("Maquillaje social"), clientName: uniq("Lucía ") };
    expect(await create(owner, { ...full, artistId: "" })).toEqual({ error: "Elige una artista y una hora" });
    expect(await create(owner, { ...full, time: "" })).toEqual({ error: "Elige una artista y una hora" });
    expect(await create(owner, { ...full, date: "" })).toEqual({ error: "Elige la fecha" });
    expect(await create(owner, { ...full, serviceId: "" })).toEqual({ error: "Falta la duración" });
    expect(await create(owner, { ...full, depositPaid: 1500 })).toEqual({ error: "Elige un método de pago" });
    expect(await create(owner, { ...full, depositPaid: 1500, depositMethod: "cash" })).toEqual({ error: expect.stringContaining("fecha en que se recibió") });
    expect(await create(owner, { ...full, depositPaid: 1500, depositMethod: "cash", depositPaidOn: "2026-01-10", requestDeposit: true })).toEqual({ error: expect.stringContaining("no hace falta pedirlo") });
  });

  it("makeup and hair of a new client: one client, two appointments, deposits recorded, nothing sent", async () => {
    const owner = await who("ines@example.com");
    const name = uniq("Renata Prueba ");
    const date = nextWeekday(6, 400);
    const base = { date, clientName: name, depositMethod: "external_transfer", depositPaidOn: "2026-01-10" };
    const makeup = await card(owner, "propose_website_action", { action: "create_appointment", fields: { ...base, artistId: await artistId("Carla"), serviceId: await serviceId("Maquillaje social"), time: "08:00", price: 21000, depositPaid: 10500 } });
    const hair = await card(owner, "propose_website_action", { action: "create_appointment", fields: { ...base, artistId: await artistId("Itzel"), serviceId: await serviceId("Peinado"), time: "10:00", price: 4160, depositPaid: 2080 } });
    expect(makeup.view.batch).toBe(true);
    expect(makeup.view.title).toContain(name);
    expect(makeup.view.lines).toContainEqual({ label: "Anticipo ya recibido", before: "", after: "$10,500" });
    expect(makeup.view.lines).toContainEqual({ label: "Método del anticipo", before: "", after: "Transferencia a cuenta del estudio" });
    const count = async () => [(await db.select().from(emailLog)).length, (await db.select().from(chatNotices)).length];
    const sent = await count();
    await acceptWebsite(owner, makeup);
    await acceptWebsite(owner, hair);
    expect(await count()).toEqual(sent);

    const found = await db.select().from(clients).where(eq(clients.fullName, name));
    expect(found).toHaveLength(1);
    const appts = await db.select().from(appointments).where(eq(appointments.clientId, found[0].id)).orderBy(appointments.startsAt);
    expect(appts.map((a) => [localTime(a.startsAt), a.priceCents, a.status])).toEqual([["08:00", 2100000, "confirmed"], ["10:00", 416000, "confirmed"]]);
    const inst = await db.select().from(paymentInstallments).where(eq(paymentInstallments.ownerId, appts[0].id));
    expect(inst).toMatchObject([{ kind: "deposit", amountCents: 1050000, paidCents: 1050000, status: "paid" }]);
    const [pay] = await db.select().from(payments).where(eq(payments.installmentId, inst[0].id));
    expect(pay).toMatchObject({ method: "external_transfer", amountCents: 1050000, recordedBy: owner.id });
    expect(localDate(pay.receivedAt)).toBe("2026-01-10");

    // the same page again: the card warns about the time taken, and about the client's other appointment
    const again = await card(owner, "propose_website_action", { action: "create_appointment", fields: { artistId: await artistId("Carla"), serviceId: await serviceId("Maquillaje social"), date, time: "08:00", clientId: found[0].id } });
    expect(again.view.warnings.join(" ")).toMatch(/Se cruza con otra cita.*ya tiene una cita ese día a las 08:00/);
    const sameName = await card(owner, "propose_website_action", { action: "create_appointment", fields: { artistId: await artistId("Carla"), serviceId: await serviceId("Maquillaje social"), date, time: "14:00", clientName: name } });
    expect(sameName.view.warnings.join(" ")).toMatch(/Ya hay una clienta con ese nombre/);
  });

  it("a card that would message the client says so", async () => {
    const owner = await who("ines@example.com");
    const c = await card(owner, "propose_website_action", { action: "create_appointment", fields: { artistId: await artistId("Carla"), serviceId: await serviceId("Maquillaje social"), date: nextWeekday(6, 407), time: "10:00", clientName: uniq("Ana "), requestDeposit: true } });
    expect(c.view.warnings).toContain("Al aceptar se envía a la clienta.");
  });
});
