/* Demo history: ~12 weeks of realistic activity on top of `pnpm db:seed`, so the reports and
   payouts pages have something to show. Development only (refuses any database that is not local).
   pnpm db:seed && pnpm db:seed:history
   Everything is relative to today, and all names, phones and emails are fake. Run it once; to
   start over use pnpm db:reset. */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import * as s from "./schema";
import { loadEnv } from "./env";
import { zonedDateTime, addDays, todayLocal, localDate, weekdayOf } from "../lib/time";
import { computePayout, mondayOf, type CommissionRate } from "../lib/payouts";

loadEnv();

// ── deterministic randomness, so two runs give the same story ──
let seedState = 20261209;
const rnd = () => {
  seedState |= 0; seedState = (seedState + 0x6d2b79f5) | 0;
  let t = Math.imul(seedState ^ (seedState >>> 15), 1 | seedState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const weighted = <T,>(xs: readonly [T, number][]): T => {
  let r = rnd() * xs.reduce((a, [, w]) => a + w, 0);
  for (const [x, w] of xs) if ((r -= w) < 0) return x;
  return xs[xs.length - 1][0];
};
const uuid = () => crypto.randomUUID();
const min = (n: number) => n * 60_000;
const chunks = <T,>(xs: T[], n = 300) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, (i + 1) * n));

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  if (!/@(localhost|127\.0\.0\.1)(:|\/)/.test(url)) throw new Error("Refusing to add demo history to a database that is not local");
  const client = postgres(url, { max: 1, onnotice: () => {} });
  const db = drizzle(client, { schema: s });

  const [marker] = await db.execute(sql`select 1 from clients where 'demo-history' = any(tags) limit 1`);
  if (marker) {
    console.log("demo history already present (run pnpm db:reset && pnpm db:seed to start over)");
    await client.end();
    return;
  }

  const now = new Date();
  const today = todayLocal();
  const thisWeek = mondayOf(today);
  const at = (date: string, time: string) => zonedDateTime(date, time);
  const dayStart = (date: string) => at(date, "00:00");

  // ── what the base seed created ──
  const artistRows = await db.select().from(s.artists);
  const A = Object.fromEntries(artistRows.map((a) => [a.name, a]));
  for (const n of ["Ana Paula", "Carla", "Daniela", "Fernanda", "Gabriela", "Héctor", "Itzel"]) if (!A[n]) throw new Error(`Run pnpm db:seed first (artist ${n} missing)`);
  const svcRows = await db.select().from(s.services);
  const SV = Object.fromEntries(svcRows.map((x) => [x.nameEs, x]));
  const servicePrices = await db.select().from(s.servicePrices);
  const destRows = await db.select().from(s.destinations);
  const D = Object.fromEntries(destRows.map((d) => [d.name, d]));
  const staff = await db.select().from(s.staffUsers);
  const owner = staff.find((x) => x.email === "ines@example.com")!;
  const admin = staff.find((x) => x.role === "admin") ?? owner;
  const existingAppts = await db.select().from(s.appointments);

  // who is busy when (existing appointments + the ones placed below)
  const busy = new Map<string, [number, number][]>();
  const addBusy = (artistId: string, from: Date, to: Date) => { (busy.get(artistId) ?? busy.set(artistId, []).get(artistId)!).push([+from, +to]); };
  const isFree = (artistId: string, from: Date, to: Date) => !(busy.get(artistId) ?? []).some(([x, y]) => +from < y && +to > x);
  for (const a of existingAppts) if (["held", "confirmed"].includes(a.status)) addBusy(a.artistId, a.startsAt, a.blockedUntil);

  // ── commissions (Ana Paula keeps the rate already there) ──
  const rates: Record<string, [number, number]> = {
    "Ana Paula": [6000, 0], Carla: [4500, 450_000], Daniela: [4250, 400_000], Fernanda: [3500, 350_000],
    Gabriela: [3500, 250_000], "Héctor": [4000, 300_000], Itzel: [4000, 300_000],
  };
  for (const [name, [bp, fee]] of Object.entries(rates)) {
    await db.insert(s.artistCommissions).values({ artistId: A[name].id, percentBp: bp, weddingFeeCents: fee }).onConflictDoNothing();
  }
  const rateOf = new Map((await db.select().from(s.artistCommissions)).map((r) => [r.artistId, r]));

  // ── clients ──
  const first = ["María", "Sofía", "Valentina", "Camila", "Regina", "Ximena", "Renata", "Paulina", "Mariana", "Andrea", "Fernanda", "Daniela", "Alejandra", "Karla", "Montserrat", "Jimena", "Natalia", "Ivanna", "Romina", "Dulce", "Paola", "Citlali", "Ariadna", "Frida", "Luciana", "Abril", "Mónica", "Elena", "Aranza", "Bárbara"];
  const last = ["García", "Martínez", "López", "Hernández", "González", "Pérez", "Sánchez", "Ramírez", "Flores", "Gómez", "Díaz", "Vázquez", "Cruz", "Morales", "Reyes", "Ortiz", "Gutiérrez", "Chávez", "Ramos", "Mendoza", "Aguilar", "Castillo", "Romero", "Herrera", "Medina", "Navarro", "Salazar", "Ibarra", "Orozco", "Padilla"];
  const strip = (x: string) => x.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const usedNames = new Set<string>();
  let clientSeq = 0;
  const newClient = (extra: Partial<typeof s.clients.$inferInsert> = {}): typeof s.clients.$inferInsert & { id: string } => {
    let name: string;
    do name = `${pick(first)} ${pick(last)}`; while (usedNames.has(name));
    usedNames.add(name);
    const n = ++clientSeq;
    const [f, l] = strip(name).split(" ");
    const insta = rnd() < 0.5;
    return {
      id: uuid(), fullName: name, phoneE164: `+5233112${String(10000 + n).slice(1)}`, email: `${f}.${l}${n}@example.com`,
      instagramHandle: insta ? `${f}.${l}${n}` : null, source: weighted([["Instagram", 45], ["Recomendación", 25], ["Google", 15], ["TikTok", 10], ["Facebook", 5]]),
      language: rnd() < 0.08 ? "en" : "es", tags: ["demo-history"], createdAt: new Date(+now - int(5, 160) * 86_400_000), ...extra,
    };
  };
  const regulars = Array.from({ length: 70 }, (_, i) => newClient(i % 6 === 0 ? { tags: ["demo-history", "recurrente"] } : {}));
  await db.insert(s.clients).values(regulars);

  // ── packages and prices (as the pricing tables seeded) ──
  const pkgPrice: Record<string, { base: number; social: number; included: number; hair: number; tier: "ana_paula" | "team" }> = {
    "Ana Paula": { base: 4_500_000, social: 250_000, included: 0, hair: 350_000, tier: "ana_paula" },
    Carla: { base: 2_200_000, social: 200_000, included: 2, hair: 300_000, tier: "team" },
    Daniela: { base: 1_800_000, social: 180_000, included: 0, hair: 300_000, tier: "team" },
    Fernanda: { base: 1_500_000, social: 180_000, included: 0, hair: 300_000, tier: "team" },
  };
  const travelFee: Record<string, [number, number]> = { Guadalajara: [0, 0], Zapopan: [0, 0], Chapala: [300_000, 150_000], Tequila: [400_000, 200_000], "Puerto Vallarta": [1_200_000, 700_000], CDMX: [1_000_000, 600_000], "Mérida": [1_500_000, 900_000], Monterrey: [1_200_000, 700_000] };
  type Line = { kind: s.LineKind; labelEs: string; qty: number; unitCents: number };
  const buildLines = (lead: string, dest: string, extraSocials: number, hair: boolean): Line[] => {
    const p = pkgPrice[lead];
    const ap = p.tier === "ana_paula";
    const lines: Line[] = [{ kind: "package", labelEs: `Maquillaje de novia · ${lead}`, qty: 1, unitCents: p.base }];
    const paidSocials = Math.max(0, extraSocials - p.included);
    if (paidSocials) lines.push({ kind: "socials", labelEs: "Maquillaje social adicional", qty: paidSocials, unitCents: p.social });
    if (hair) lines.push({ kind: "hair", labelEs: "Peinado de novia", qty: 1, unitCents: p.hair });
    const [apFee, teamFee] = travelFee[dest] ?? [0, 0];
    const fee = ap ? apFee : teamFee;
    if (fee) lines.push({ kind: "travel", labelEs: `Traslado a ${dest}`, qty: 1, unitCents: fee });
    if (D[dest]?.needsFlight) {
      lines.push({ kind: "hotel", labelEs: "Hotel (1 noche)", qty: 1, unitCents: ap ? 450_000 : 300_000 });
      if (ap) lines.push({ kind: "travel_expense", labelEs: "Maleta documentada", qty: 1, unitCents: 90_000 });
    }
    if (ap && D[dest]?.requiresTravel) lines.push({ kind: "travel_expense", labelEs: "Viáticos de asistente (José)", qty: 1, unitCents: 350_000 });
    return lines;
  };
  const totalOf = (lines: Line[]) => lines.reduce((a, l) => a + l.qty * l.unitCents, 0);

  // ── rows to insert, collected and written at the end ──
  const inquiries: (typeof s.bridalInquiries.$inferInsert)[] = [];
  const inquiryArtists: (typeof s.bridalInquiryArtists.$inferInsert)[] = [];
  const quotes: (typeof s.quotes.$inferInsert)[] = [];
  const quoteLines: (typeof s.quoteLines.$inferInsert)[] = [];
  const bookings: (typeof s.bridalBookings.$inferInsert)[] = [];
  const bookingArtists: (typeof s.bridalBookingArtists.$inferInsert)[] = [];
  const appts: (typeof s.appointments.$inferInsert)[] = [];
  const installments: (typeof s.paymentInstallments.$inferInsert)[] = [];
  const pays: (typeof s.payments.$inferInsert)[] = [];
  let piSeq = 0;
  const stripeId = () => `pi_demo_${String(++piSeq).padStart(5, "0")}`;

  const addPayment = (inst: { id: string; clientId: string | null }, method: s.PaymentMethod, cents: number, when: Date, ref?: string) => {
    const online = method === "card" || method === "spei";
    pays.push({
      id: uuid(), installmentId: inst.id, clientId: inst.clientId, method, amountCents: cents, receivedAt: when, createdAt: when, updatedAt: when,
      stripePaymentIntentId: online ? stripeId() : null, reference: method === "external_transfer" ? (ref ?? `SPEI ${int(100000, 999999)}`) : null,
      recordedBy: online ? null : admin.id,
    });
  };
  const addInstallment = (o: { ownerType: "appointment" | "bridal_booking"; ownerId: string; clientId: string; kind: "deposit" | "balance"; label: string; cents: number; due: string; paid: number; created: Date; void?: boolean }) => {
    const status: s.InstallmentStatus = o.void ? "void" : o.paid >= o.cents ? "paid" : o.paid > 0 ? "partially_paid" : o.due < today ? "overdue" : "open";
    const row = { id: uuid(), ownerType: o.ownerType, ownerId: o.ownerId, clientId: o.clientId, kind: o.kind, labelEs: o.label, amountCents: o.cents, dueDate: o.due, status, paidCents: o.paid, createdAt: o.created, updatedAt: o.created } satisfies typeof s.paymentInstallments.$inferInsert & { id: string };
    installments.push(row);
    return row;
  };

  // ── weddings first: they block the whole day for the artists on them ──
  type Wedding = { offset: number; lead: string; dest: string; socialArtists: string[]; extraSocials: number; hair?: string; found: string; ready: string; depositDaysAgo: number; balance: "paid" | "open" | "overdue" };
  const weddings: Wedding[] = [
    { offset: -74, lead: "Ana Paula", dest: "Tequila", socialArtists: ["Daniela", "Fernanda"], extraSocials: 4, hair: "Itzel", found: "Instagram", ready: "14:00", depositDaysAgo: 150, balance: "paid" },
    { offset: -67, lead: "Carla", dest: "Guadalajara", socialArtists: ["Gabriela"], extraSocials: 2, hair: "Héctor", found: "Recomendación", ready: "16:00", depositDaysAgo: 140, balance: "paid" },
    { offset: -60, lead: "Daniela", dest: "Chapala", socialArtists: ["Fernanda", "Gabriela"], extraSocials: 3, found: "Google", ready: "13:00", depositDaysAgo: 120, balance: "paid" },
    { offset: -53, lead: "Ana Paula", dest: "CDMX", socialArtists: ["Carla", "Daniela"], extraSocials: 5, hair: "Itzel", found: "Wedding planner", ready: "15:00", depositDaysAgo: 180, balance: "paid" },
    { offset: -46, lead: "Fernanda", dest: "Zapopan", socialArtists: ["Gabriela"], extraSocials: 1, found: "TikTok", ready: "17:00", depositDaysAgo: 95, balance: "paid" },
    { offset: -39, lead: "Carla", dest: "Puerto Vallarta", socialArtists: ["Daniela", "Fernanda"], extraSocials: 3, hair: "Itzel", found: "Instagram", ready: "15:00", depositDaysAgo: 170, balance: "paid" },
    { offset: -32, lead: "Ana Paula", dest: "Guadalajara", socialArtists: ["Carla"], extraSocials: 2, hair: "Héctor", found: "Recomendación", ready: "16:00", depositDaysAgo: 200, balance: "paid" },
    { offset: -25, lead: "Daniela", dest: "Tequila", socialArtists: ["Fernanda"], extraSocials: 2, found: "Instagram", ready: "14:00", depositDaysAgo: 110, balance: "paid" },
    { offset: -18, lead: "Fernanda", dest: "Zapopan", socialArtists: [], extraSocials: 0, found: "Google", ready: "12:00", depositDaysAgo: 80, balance: "paid" },
    { offset: -11, lead: "Carla", dest: "Guadalajara", socialArtists: ["Gabriela", "Daniela"], extraSocials: 3, hair: "Héctor", found: "Instagram", ready: "16:00", depositDaysAgo: 130, balance: "paid" },
    { offset: -4, lead: "Ana Paula", dest: "Mérida", socialArtists: ["Carla", "Daniela", "Fernanda"], extraSocials: 6, hair: "Itzel", found: "Wedding planner", ready: "15:00", depositDaysAgo: 210, balance: "paid" },
    { offset: 9, lead: "Ana Paula", dest: "Monterrey", socialArtists: ["Daniela", "Fernanda"], extraSocials: 4, hair: "Itzel", found: "Instagram", ready: "15:00", depositDaysAgo: 7, balance: "paid" },
    { offset: 23, lead: "Carla", dest: "Tequila", socialArtists: ["Gabriela", "Fernanda"], extraSocials: 3, found: "Recomendación", ready: "16:00", depositDaysAgo: 5, balance: "overdue" },
    { offset: 44, lead: "Daniela", dest: "Guadalajara", socialArtists: ["Gabriela"], extraSocials: 2, hair: "Héctor", found: "TikTok", ready: "14:00", depositDaysAgo: 2, balance: "open" },
    { offset: 72, lead: "Ana Paula", dest: "Puerto Vallarta", socialArtists: ["Carla", "Daniela"], extraSocials: 3, hair: "Héctor", found: "Instagram", ready: "15:00", depositDaysAgo: 1, balance: "open" },
    { offset: 100, lead: "Fernanda", dest: "Chapala", socialArtists: ["Gabriela"], extraSocials: 1, found: "Google", ready: "13:00", depositDaysAgo: 20, balance: "open" },
    { offset: 135, lead: "Carla", dest: "CDMX", socialArtists: ["Daniela", "Gabriela"], extraSocials: 4, hair: "Itzel", found: "Wedding planner", ready: "15:00", depositDaysAgo: 35, balance: "open" },
    { offset: 190, lead: "Ana Paula", dest: "Mérida", socialArtists: ["Carla", "Daniela"], extraSocials: 5, hair: "Itzel", found: "Instagram", ready: "15:00", depositDaysAgo: 50, balance: "open" },
  ];
  const weddingBookingIds: string[] = [];
  for (const w of weddings) {
    // the Saturday closest to the target date, moved a week if one of her team is busy
    let date = addDays(today, w.offset);
    date = addDays(date, 6 - weekdayOf(date));
    const team = [w.lead, ...w.socialArtists, ...(w.hair ? [w.hair] : [])];
    const start = at(date, "06:30"), end = at(date, w.ready);
    while (team.some((n) => !isFree(A[n].id, start, end))) date = addDays(date, 7);
    const wStart = at(date, "06:30"), wEnd = at(date, w.ready);
    const past = date < today;
    const bride = newClient({ tags: ["demo-history", "novia"], createdAt: new Date(+now - (w.depositDaysAgo + 14) * 86_400_000) });
    await db.insert(s.clients).values(bride);

    const lines = buildLines(w.lead, w.dest, w.extraSocials, !!w.hair);
    const total = totalOf(lines);
    const depositWhen = new Date(+now - w.depositDaysAgo * 86_400_000 + min(int(0, 600)));
    const created = new Date(+depositWhen - int(4, 18) * 86_400_000);
    const inquiryId = uuid(), quoteId = uuid(), bookingId = uuid();
    weddingBookingIds.push(bookingId);
    const stage: s.Stage = past ? "wedding_done" : w.balance === "paid" ? "paid_in_full" : date < addDays(today, 60) ? "balance_due" : "deposit_paid";
    inquiries.push({
      id: inquiryId, clientId: bride.id, weddingDate: date, option: pkgPrice[w.lead].tier, artistId: A[w.lead].id, requestedArtistId: rnd() < 0.7 ? A[w.lead].id : null,
      destinationId: D[w.dest].id, readyByTime: w.ready, extraSocials: w.extraSocials, hairInterest: w.hair ? "yes" : "no", howFound: w.found, stage,
      createdAt: created, updatedAt: depositWhen,
    });
    for (const [i, n] of w.socialArtists.entries()) inquiryArtists.push({ inquiryId, artistId: A[n].id, role: "makeup", sort: i });
    if (w.hair) inquiryArtists.push({ inquiryId, artistId: A[w.hair].id, role: "hair", sort: 9 });
    quotes.push({
      id: quoteId, inquiryId, version: 1, status: "accepted", validUntil: addDays(localDate(created), 17), subtotalCents: total, totalCents: total,
      sentAt: new Date(+created + 86_400_000), acceptedAt: depositWhen, createdAt: created, updatedAt: depositWhen,
    });
    lines.forEach((l, i) => quoteLines.push({ quoteId, sort: i, ...l }));
    bookings.push({
      id: bookingId, inquiryId, quoteId, clientId: bride.id, weddingDate: date, option: pkgPrice[w.lead].tier,
      status: past ? "completed" : w.balance === "paid" ? "paid_in_full" : "confirmed", totalCents: total, createdAt: depositWhen, updatedAt: depositWhen,
    });
    for (const [i, n] of team.entries()) {
      bookingArtists.push({ bridalBookingId: bookingId, artistId: A[n].id, role: i === 0 ? "lead" : n === w.hair ? "hair" : "makeup" });
      appts.push({
        id: uuid(), clientId: bride.id, artistId: A[n].id, startsAt: wStart, endsAt: wEnd, blockedUntil: wEnd, status: past ? "completed" : "confirmed",
        location: "on_site", address: `${w.dest}`, source: "bridal", bridalBookingId: bookingId, priceCents: null,
        notes: `Boda (${i === 0 ? "principal" : n === w.hair ? "peinado" : "social"}) · ${w.extraSocials} sociales adicionales · lista a las ${w.ready}`,
        createdAt: depositWhen, updatedAt: depositWhen,
      });
      addBusy(A[n].id, at(date, "05:00"), at(date, "17:00"));
    }
    // payments: 50% deposit when she accepted, the rest as the balance 30 days before (paid a couple of days before the wedding)
    const deposit = Math.round(total / 2);
    const dep = addInstallment({ ownerType: "bridal_booking", ownerId: bookingId, clientId: bride.id, kind: "deposit", label: "Anticipo", cents: deposit, due: localDate(depositWhen), paid: deposit, created: depositWhen });
    addPayment(dep, weighted<s.PaymentMethod>([["card", 45], ["spei", 35], ["external_transfer", 20]]), deposit, depositWhen);
    const balDue = addDays(date, -30);
    const balPaid = w.balance === "paid" ? total - deposit : 0;
    const bal = addInstallment({ ownerType: "bridal_booking", ownerId: bookingId, clientId: bride.id, kind: "balance", label: "Saldo", cents: total - deposit, due: balDue, paid: balPaid, created: depositWhen });
    if (balPaid) {
      const when = new Date(Math.min(+now - min(int(30, 600)), +at(addDays(date, past ? -2 : -30 + int(0, 3)), "11:00")));
      addPayment(bal, weighted<s.PaymentMethod>([["spei", 50], ["external_transfer", 30], ["card", 20]]), balPaid, when);
    }
  }

  // ── regular appointments, day by day ──
  const priceFor = (artist: typeof s.artists.$inferSelect, service: typeof s.services.$inferSelect) =>
    servicePrices.find((p) => p.serviceId === service.id && p.artistId === artist.id)?.priceCents
    ?? servicePrices.find((p) => p.serviceId === service.id && p.artistLevel === artist.level)?.priceCents
    ?? service.priceCents;
  const perDay: Record<string, [number, number]> = { "Ana Paula": [0, 1], Carla: [1, 4], Daniela: [1, 3], Fernanda: [1, 3], Gabriela: [0, 3], "Héctor": [1, 3], Itzel: [0, 3] };
  const reasons = ["Cambio de planes", "Me enfermé", "Se cruzó con otro compromiso"];
  const regularAppts: { a: typeof s.appointments.$inferInsert & { id: string }; service: typeof s.services.$inferSelect }[] = [];
  for (let d = -84; d <= 21; d++) {
    const date = addDays(today, d);
    const wd = weekdayOf(date);
    if (wd === 1) continue; // closed on Mondays
    const open = wd === 0 ? "08:00" : "09:00", close = wd === 0 ? "15:00" : "19:00";
    for (const artist of artistRows) {
      const [lo, hi] = perDay[artist.name];
      // slower days further out: less is booked the further ahead
      const n = Math.max(0, int(lo, hi) - (d > 7 ? int(0, 2) : 0));
      let cursor = +at(date, open) + min(pick([0, 15, 30, 45, 60]));
      for (let k = 0; k < n; k++) {
        const service = artist.skills.includes("hair") && !artist.skills.includes("makeup") ? SV["Peinado"]
          : weighted([[SV["Maquillaje social"], 72], [SV["Diseño de cejas"], artist.skills.includes("brows") ? 20 : 0], [SV["Prueba de maquillaje novia"], 8], [SV["Peinado"], 0]] as [typeof SV[string], number][]);
        let from = new Date(cursor), to = new Date(+from + min(service.durationMin)), block = new Date(+to + min(service.bufferMin));
        while (!isFree(artist.id, from, block) && +block <= +at(date, close)) {
          from = new Date(+from + min(15)); to = new Date(+from + min(service.durationMin)); block = new Date(+to + min(service.bufferMin));
        }
        if (+block > +at(date, close)) break;
        const past = +to < +now;
        const roll = rnd();
        const status: s.AppointmentStatus = past ? (roll < 0.89 ? "completed" : roll < 0.95 ? "no_show" : "cancelled") : (roll < 0.96 ? "confirmed" : "cancelled");
        if (status === "confirmed") addBusy(artist.id, from, block);
        const booked = new Date(+from - int(1, 12) * 86_400_000 - min(int(0, 900)));
        const client = rnd() < 0.15 ? pick(regulars.filter((c) => c.tags?.includes("recurrente"))) : pick(regulars);
        const a = {
          id: uuid(), clientId: client.id, artistId: artist.id, serviceId: service.id, startsAt: from, endsAt: to, blockedUntil: block, status,
          priceCents: priceFor(artist, service), source: weighted([["online", 55], ["staff", 20], ["phone", 15], ["walk_in", 10]] as [string, number][]),
          cancelledReason: status === "cancelled" ? pick(reasons) : null, createdAt: booked < now ? booked : now, updatedAt: past ? to : booked,
        } satisfies typeof s.appointments.$inferInsert & { id: string };
        appts.push(a);
        regularAppts.push({ a, service });
        cursor = +block + min(pick([0, 15, 30, 60, 90, 120]));
      }
    }
  }

  // payments for them: deposit at booking, balance at the end of the service
  for (const { a, service } of regularAppts) {
    const price = a.priceCents ?? 0;
    if (!price) continue;
    const deposit = service.depositType === "percent" ? Math.round((price * service.depositValue) / 100) : service.depositType === "fixed" ? service.depositValue * 100 : 0;
    const date = localDate(a.startsAt);
    let depInst: ReturnType<typeof addInstallment> | null = null;
    if (deposit > 0) {
      const paid = a.status === "cancelled" ? 0 : deposit;
      depInst = addInstallment({ ownerType: "appointment", ownerId: a.id, clientId: a.clientId!, kind: "deposit", label: "Anticipo", cents: deposit, due: localDate(a.createdAt!), paid, created: a.createdAt!, void: a.status === "cancelled" });
      if (a.status !== "cancelled") addPayment(depInst, weighted<s.PaymentMethod>([["card", 60], ["spei", 40]]), deposit, new Date(+a.createdAt! + min(int(1, 20))));
    }
    const rest = price - deposit;
    if (rest <= 0 || a.status === "cancelled" || a.status === "no_show") continue;
    const settled = a.status === "completed" && rnd() > 0.05; // a few services end with money still owed
    const bal = addInstallment({ ownerType: "appointment", ownerId: a.id, clientId: a.clientId!, kind: "balance", label: deposit ? "Saldo" : "Pago", cents: rest, due: date, paid: settled ? rest : 0, created: a.createdAt! });
    if (settled) addPayment(bal, weighted<s.PaymentMethod>([["cash", 35], ["terminal", 40], ["card", 10], ["external_transfer", 15]]), rest, new Date(+a.endsAt! + min(int(0, 25))));
  }

  // ── bridal funnel: inquiries that did not (yet) turn into a wedding ──
  const lostReasons: [string, number][] = [["Precio fuera de presupuesto", 38], ["Eligió a otra maquillista", 27], ["Cambió la fecha de la boda", 12], ["Sin respuesta después de la cotización", 18], ["Se casan en otra ciudad", 5]];
  const leads = ["Ana Paula", "Carla", "Daniela", "Fernanda"];
  const destNames = ["Guadalajara", "Zapopan", "Chapala", "Tequila", "Puerto Vallarta", "CDMX", "Mérida", "Monterrey"];
  const brides = Array.from({ length: 62 }, () => newClient({ tags: ["demo-history", "novia"] }));
  await db.insert(s.clients).values(brides);
  for (const [i, bride] of brides.entries()) {
    const age = i < 9 ? int(0, 8) : int(9, 150); // days since she wrote
    const created = new Date(+now - age * 86_400_000 - min(int(0, 900)));
    const lead = pick(leads), dest = pick(destNames), extra = int(0, 6), hair = rnd() < 0.5;
    const stage: s.Stage = age < 9
      ? weighted<s.Stage>([["new_inquiry", 30], ["quote_drafted", 20], ["quote_sent", 40], ["lost", 10]])
      : weighted<s.Stage>([["quote_sent", 22], ["lost", 55], ["date_taken", 23]]);
    const quoted = stage === "quote_sent" || stage === "quote_drafted" || (stage === "lost" && rnd() < 0.75);
    const id = uuid();
    const wedding = addDays(localDate(created), int(70, 330));
    inquiries.push({
      id, clientId: bride.id, weddingDate: wedding, option: pkgPrice[lead].tier, artistId: A[lead].id, requestedArtistId: rnd() < 0.6 ? A[lead].id : null,
      destinationId: D[dest].id, readyByTime: pick(["13:00", "14:00", "15:00", "16:00", "17:00"]), extraSocials: extra, hairInterest: hair ? pick(["yes", "unsure"] as const) : "no",
      howFound: weighted([["Instagram", 45], ["Recomendación", 20], ["Wedding planner", 10], ["Google", 12], ["TikTok", 10], ["Otro", 3]] as [string, number][]),
      stage, lostReason: stage === "lost" ? weighted(lostReasons) : null, createdAt: created, updatedAt: stage === "new_inquiry" ? created : new Date(Math.min(+now, +created + int(1, 12) * 86_400_000)),
    });
    if (quoted) {
      const lines = buildLines(lead, dest, extra, hair);
      const total = totalOf(lines), qid = uuid();
      const sent = stage !== "quote_drafted";
      const sentAt = new Date(+created + int(1, 3) * 86_400_000);
      const stale = age > 20;
      quotes.push({
        id: qid, inquiryId: id, version: 1, status: !sent ? "draft" : stale ? "expired" : "sent", validUntil: sent ? addDays(localDate(sentAt), 14) : null,
        subtotalCents: total, totalCents: total, sentAt: sent ? sentAt : null, createdAt: created, updatedAt: sentAt,
      });
      lines.forEach((l, k) => quoteLines.push({ quoteId: qid, sort: k, ...l }));
    }
  }

  // ── chats: the response-time card needs inbound messages with answers ──
  const asks = ["Hola! ¿Tienen lugar este sábado para maquillaje?", "¿Cuánto cuesta el maquillaje social?", "Buenas tardes, me casaré en junio, ¿me pueden cotizar?", "¿Hacen peinado también?", "¿Dónde están ubicadas?", "Hola, quisiera reagendar mi cita", "¿Aceptan transferencia para el anticipo?", "¿Cuánto dura el maquillaje?", "¿Con quién puedo agendar cejas?"];
  const answers = ["¡Hola! Claro, te comparto los horarios disponibles 🤍", "Con gusto, el maquillaje social va desde $1,800. Aquí puedes agendar:", "¡Felicidades! Llena este formulario y te enviamos tu cotización.", "Sí, contamos con peinado. ¿Para qué fecha lo necesitas?", "Estamos en Guadalajara, te mando la ubicación al confirmar tu cita.", "Claro, ¿qué día te acomoda más?", "Sí, aceptamos transferencia SPEI y tarjeta.", "Aproximadamente 75 minutos."];
  const conversations: (typeof s.conversations.$inferInsert)[] = [];
  const msgs: (typeof s.messages.$inferInsert)[] = [];
  for (let i = 0; i < 70; i++) {
    const c = pick(regulars);
    const open = new Date(+now - Math.pow(rnd(), 1.4) * 40 * 86_400_000);
    const id = uuid();
    let t = +open, lastIn = open, lastOut: Date | null = null;
    const rounds = int(1, 3);
    for (let r = 0; r < rounds; r++) {
      const inAt = new Date(t);
      msgs.push({ conversationId: id, direction: "in", body: pick(asks), createdAt: inAt, updatedAt: inAt });
      lastIn = inAt;
      const wait = weighted<[number, number]>([[[2, 12], 45], [[13, 60], 30], [[61, 300], 18], [[301, 900], 7]]);
      const outAt = new Date(+inAt + min(int(wait[0], wait[1])));
      if (+outAt > +now) break;
      msgs.push({ conversationId: id, direction: "out", body: pick(answers), sentVia: "app", createdAt: outAt, updatedAt: outAt, authorId: admin.id });
      lastOut = outAt;
      t = +outAt + min(int(5, 240));
      if (t > +now) break;
    }
    conversations.push({
      id, clientId: c.id, channel: c.instagramHandle && rnd() < 0.4 ? "instagram" : "whatsapp", participantName: c.fullName, participantUsername: c.instagramHandle ?? null,
      status: lastOut && +lastOut > +lastIn ? (rnd() < 0.5 ? "closed" : "waiting_client") : "needs_reply", lastInboundAt: lastIn, lastOutboundAt: lastOut,
      lastMessagePreview: msgs[msgs.length - 1].body ?? null, createdAt: open, updatedAt: lastOut ?? lastIn,
    });
  }

  // ── payouts: computed the same way the page does, then past weeks marked paid ──
  type Pay = { artistId: string; week: string; lines: { priceCents: number | null; currency: string; wedding: boolean }[] };
  const byKey = new Map<string, Pay>();
  for (const a of appts) {
    if (a.status !== "completed" && a.status !== "confirmed") continue;
    const week = mondayOf(localDate(a.startsAt!));
    const key = `${a.artistId}|${week}`;
    const p = byKey.get(key) ?? byKey.set(key, { artistId: a.artistId!, week, lines: [] }).get(key)!;
    p.lines.push({ priceCents: a.priceCents ?? null, currency: a.currency ?? "MXN", wedding: !!a.bridalBookingId });
  }
  const payouts: (typeof s.artistPayouts.$inferInsert)[] = [];
  for (const p of byKey.values()) {
    if (p.week >= thisWeek) continue; // this week is still in progress
    const r = rateOf.get(p.artistId);
    const rate: CommissionRate = { percentBp: r?.percentBp ?? 0, currency: r?.currency ?? "MXN" };
    const t = computePayout(rate, p.lines);
    if (t.totalCents <= 0) continue;
    const name = artistRows.find((x) => x.id === p.artistId)!.name;
    const weeksAgo = (+dayStart(thisWeek) - +dayStart(p.week)) / (7 * 86_400_000);
    const leaveUnpaid = weeksAgo === 1 ? !["Carla", "Héctor"].includes(name) : weeksAgo === 2 ? name === "Gabriela" : false;
    if (leaveUnpaid) continue;
    // one week paid before a late correction: the page flags it as "Pagado, cambió"
    const changed = weeksAgo === 4 && name === "Daniela";
    payouts.push({
      artistId: p.artistId, weekStart: p.week, appointments: t.appointments, weddings: t.weddings, salesCents: t.salesCents,
      amountCents: changed ? Math.max(0, t.totalCents - 180_000) : t.totalCents, percentBp: rate.percentBp, weddingFeeCents: 0,
      paidAt: at(addDays(p.week, 7), pick(["10:30", "12:15", "17:40"])), paidBy: owner.id,
      note: changed ? "Se pagó antes de corregir el precio de una cita" : null,
    });
  }

  // ── tasks for Hoy ──
  const tasks: (typeof s.tasks.$inferInsert)[] = [
    { kind: "quote_followup", title: "Seguimiento a novia con cotización enviada hace 5 días", dueAt: new Date(+now - 3_600_000), link: "/brides" },
    { kind: "reminder_manual", title: "Recordar saldo por WhatsApp a una novia de Tequila", dueAt: new Date(+now + 4 * 3_600_000), link: "/payments" },
    { kind: "followup", title: "Confirmar hora de salida para la boda de Monterrey", dueAt: new Date(+now + 26 * 3_600_000), link: "/calendar" },
    { kind: "followup", title: "Pedir foto de inspiración a la clienta de las 4 pm", dueAt: new Date(+now + 8 * 3_600_000), link: "/calendar" },
  ];

  // ── write everything ──
  await db.transaction(async (tx) => {
    const put = async <T extends Record<string, unknown>>(table: Parameters<typeof tx.insert>[0], rows: T[]) => {
      for (const part of chunks(rows)) await tx.insert(table).values(part as never);
    };
    await put(s.bridalInquiries, inquiries);
    await put(s.bridalInquiryArtists, inquiryArtists);
    await put(s.quotes, quotes);
    await put(s.quoteLines, quoteLines);
    await put(s.bridalBookings, bookings);
    await put(s.bridalBookingArtists, bookingArtists);
    await put(s.appointments, appts);
    await put(s.paymentInstallments, installments);
    await put(s.payments, pays);
    await put(s.conversations, conversations);
    await put(s.messages, msgs);
    await put(s.artistPayouts, payouts);
    await put(s.tasks, tasks);
  });

  console.log(`demo history added: ${regulars.length + brides.length + weddings.length} clients, ${appts.length} appointments, ${weddings.length} weddings, ${inquiries.length} bridal inquiries, ${installments.length} installments, ${pays.length} payments, ${conversations.length} chats, ${payouts.length} payouts`);
  await client.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
