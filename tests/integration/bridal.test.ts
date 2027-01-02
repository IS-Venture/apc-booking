import { describe, expect, it } from "vitest";
import { and, eq, isNull, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { appointments, bridalBookingArtists, bridalBookings, bridalInquiries, paymentInstallments, quoteLines, quotes, tasks, destinations } from "@/db/schema";
import { submitInquiry, type InquiryForm } from "@/lib/bridal/inquiry";
import { sendQuote, acceptQuote, QuoteNotAcceptable } from "@/lib/bridal/quotes";
import { assignmentOf, bridalDayFor, generateQuote, QuoteNotReady, setAssignment, AssignmentError } from "@/lib/bridal/service";
import { recordPayment } from "@/lib/payments/service";
import { quoteSections } from "@/lib/pricing/sections";
import { artistId, daysAhead } from "./helpers";

const phone = () => `33${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;

async function submit(date: string, name: string, artist: string | null, more: Partial<InquiryForm> = {}) {
  const [gdl] = await db.select().from(destinations).where(eq(destinations.name, "Guadalajara"));
  return db.transaction(async (tx) => submitInquiry(tx, {
    fullName: name, phone: phone(), email: `${name.replace(/\s/g, "")}@example.com`, weddingDate: date, artistId: artist ? await artistId(artist) : null,
    destinationId: gdl.id, extraSocials: 0, hairInterest: "yes", readyByTime: "14:00", ...more,
  }));
}

async function quoteOf(inquiryId: string) {
  const [q] = await db.select().from(quotes).where(eq(quotes.inquiryId, inquiryId));
  return q;
}

async function inquiryToAccepted(date: string, name: string, artist = "Ana Paula") {
  const { inquiry } = await submit(date, name, artist);
  const q = await quoteOf(inquiry.id);
  await db.transaction((tx) => sendQuote(tx, q.id, null, { email: false }));
  const acc = await db.transaction((tx) => acceptQuote(tx, q.publicToken, []));
  return { inquiry, quote: q, depositToken: acc.depositToken! };
}

async function payDeposit(token: string, pi: string) {
  const [inst] = await db.select().from(paymentInstallments).where(eq(paymentInstallments.publicToken, token));
  await db.transaction((tx) => recordPayment(tx, { installmentId: inst.id, method: "card", amountCents: inst.amountCents, stripePaymentIntentId: pi }));
}

/** hair left out = keep the hair artist already picked (the bride page keeps it prefilled) */
const assign = async (inquiryId: string, lead: string | null, socials: string[] = [], hair?: string | null) =>
  db.transaction(async (tx) => {
    const [inq] = await tx.select().from(bridalInquiries).where(eq(bridalInquiries.id, inquiryId));
    const hairId = hair === undefined ? (await assignmentOf(tx, inq)).hairId : hair ? await artistId(hair) : null;
    return setAssignment(tx, inquiryId, { leadId: lead ? await artistId(lead) : null, socialIds: await Promise.all(socials.map(artistId)), hairId });
  });

describe("bridal flow with a specific artist", () => {
  it("the bride chooses an artist: a draft quote at her own price, named after her", async () => {
    const { inquiry } = await submit(daysAhead(200), "Novia Uno", "Carla");
    expect(inquiry.artistId).toBe(await artistId("Carla"));
    expect(inquiry.requestedArtistId).toBe(await artistId("Carla"));
    expect(inquiry.option).toBe("team");
    const q = await quoteOf(inquiry.id);
    expect(q.status).toBe("draft");
    const lines = await db.select().from(quoteLines).where(eq(quoteLines.quoteId, q.id));
    expect(lines.find((l) => l.kind === "package")).toMatchObject({
      labelEs: "Maquillaje de novia con Carla (incluye 2 sociales)", unitCents: 2_200_000,
      description: "Maquillaje de novia con prueba previa, pestañas de visón y retoque durante la fiesta.", // her own text, set in Ajustes
    });
    const [i] = await db.select().from(bridalInquiries).where(eq(bridalInquiries.id, inquiry.id));
    expect(i.stage).toBe("new_inquiry"); // until staff work on her quote
  });

  it("an artist with no price of her own uses her level's package; Ana Paula is her own tier", async () => {
    const { inquiry } = await submit(daysAhead(201), "Novia AP", "Ana Paula");
    expect(inquiry.option).toBe("ana_paula");
    const lines = await db.select().from(quoteLines).where(eq(quoteLines.quoteId, (await quoteOf(inquiry.id)).id));
    const ap = lines.find((l) => l.kind === "package");
    expect(ap).toMatchObject({ labelEs: "Maquillaje de novia con Ana Paula", unitCents: 4_500_000 });
    expect(ap?.description).toBeTruthy(); // no text of her own: the package's
  });

  it("travel fees: the location fee, hotel and the assistant's expenses are grouped under 'Gastos de viaje'", async () => {
    const [pv] = await db.select().from(destinations).where(eq(destinations.name, "Puerto Vallarta"));
    const { inquiry } = await submit(daysAhead(203), "Novia Viaje", "Ana Paula", { destinationId: pv.id, readyByTime: "09:00", hairInterest: "no" });
    const lines = await db.select().from(quoteLines).where(eq(quoteLines.quoteId, (await quoteOf(inquiry.id)).id)).orderBy(quoteLines.sort);
    const travel = quoteSections(lines).find((x) => x.section === "travel")!;
    expect(travel.lines.map((l) => l.kind)).toEqual(expect.arrayContaining(["travel", "hotel", "travel_expense"]));
    expect(travel.lines.find((l) => l.kind === "travel_expense")?.labelEs).toBe("Viáticos de asistente (José)");
    expect(travel.subtotalCents).toBe(travel.lines.reduce((sum, l) => sum + l.qty * l.unitCents, 0));
    expect(quoteSections(lines)[0]).toMatchObject({ section: "services" });
  });

  it("an artist who is not offered to brides cannot be chosen on the form", async () => {
    await expect(submit(daysAhead(202), "Novia Gabi", "Gabriela")).rejects.toThrow();
  });

  it("sending the quote closes the 'new bride: review and send the quote' task", async () => {
    const { inquiry } = await submit(daysAhead(210), "Novia Tarea", "Daniela", { hairInterest: "no" });
    const open = () => db.select().from(tasks).where(and(eq(tasks.ownerId, inquiry.id), eq(tasks.kind, "new_inquiry"), isNull(tasks.doneAt)));
    expect(await open()).toHaveLength(1);
    await db.transaction(async (tx) => sendQuote(tx, (await quoteOf(inquiry.id)).id, null, { email: false }));
    expect(await open()).toHaveLength(0);
  });
});

describe("any artist and additional socials: staff pick the artists before the quote", () => {
  it("'any artist': no quote until staff assign a free artist", async () => {
    const { inquiry } = await submit(daysAhead(215), "Novia Cualquiera", null);
    expect(inquiry.artistId).toBeNull();
    expect(await quoteOf(inquiry.id)).toBeUndefined();
    const [t] = await db.select().from(tasks).where(and(eq(tasks.ownerId, inquiry.id), eq(tasks.kind, "new_inquiry")));
    expect(t.title).toMatch(/Asigna las artistas/);
    await expect(db.transaction((tx) => generateQuote(tx, inquiry.id, null))).rejects.toBeInstanceOf(QuoteNotReady);

    await assign(inquiry.id, "Fernanda");
    const q = await db.transaction((tx) => generateQuote(tx, inquiry.id, null));
    const lines = await db.select().from(quoteLines).where(eq(quoteLines.quoteId, q.id));
    expect(lines.find((l) => l.kind === "package")).toMatchObject({ labelEs: "Maquillaje de novia con Fernanda", unitCents: 1_500_000 });
    const [i] = await db.select().from(bridalInquiries).where(eq(bridalInquiries.id, inquiry.id));
    expect(i).toMatchObject({ requestedArtistId: null, option: "team" });
  });

  it("5 additional socials need one more artist: the quote waits until she is picked", async () => {
    const { inquiry } = await submit(daysAhead(220), "Novia Socials", "Ana Paula", { extraSocials: 5 });
    expect(await quoteOf(inquiry.id)).toBeUndefined();
    await expect(db.transaction((tx) => generateQuote(tx, inquiry.id, null))).rejects.toThrow(/Faltan sociales adicionales por asignar/);
    await assign(inquiry.id, "Ana Paula", ["Gabriela"]);
    const q = await db.transaction((tx) => generateQuote(tx, inquiry.id, null));
    const lines = await db.select().from(quoteLines).where(eq(quoteLines.quoteId, q.id));
    // Gabriela has no price of her own: the package's 2,500 plus the 20% wedding surcharge; the line is hers
    expect(lines.find((l) => l.kind === "socials")).toMatchObject({ qty: 5, unitCents: 300_000, artistId: await artistId("Gabriela") });
    expect(lines.find((l) => l.kind === "package")?.artistId).toBe(await artistId("Ana Paula"));
  });

  it("refuses an artist on another wedding that day, or the same artist twice", async () => {
    const date = daysAhead(225);
    const a = await inquiryToAccepted(date, "Novia Reservada", "Daniela");
    await payDeposit(a.depositToken, `pi_busy_${a.inquiry.id.slice(0, 8)}`);
    const { inquiry } = await submit(date, "Novia Otra", null, { extraSocials: 12 });
    await expect(assign(inquiry.id, "Daniela")).rejects.toBeInstanceOf(AssignmentError);
    await expect(assign(inquiry.id, "Carla", [], "Itzel")).resolves.toBeTruthy();
    await expect(assign(inquiry.id, "Carla", ["Fernanda", "Fernanda"])).rejects.toThrow(/Fernanda ya tiene otra función en esta boda/);
    await expect(assign(inquiry.id, "Carla", ["Fernanda", "Gabriela", "Daniela"])).rejects.toThrow(/Daniela no está libre/);
    await expect(assign(inquiry.id, "Héctor")).rejects.toThrow(/maquillaje/);
  });

  it("an open quote does not block the date but shows as pending for her artists", async () => {
    const date = daysAhead(228);
    const { inquiry } = await submit(date, "Novia Pendiente", "Carla");
    const r = await bridalDayFor(db, { date });
    const carla = await artistId("Carla");
    expect(r.day.status[carla]).toMatchObject({ free: true, pending: [inquiry.id] });
    expect(r.pendingNames[inquiry.id]).toBe("Novia Pendiente");
    // the second bride may still pick Carla; staff are told about the clash
    const other = await submit(date, "Novia Segunda", null);
    const { clashes } = await assign(other.inquiry.id, "Carla");
    expect(clashes).toEqual([{ artist: "Carla", bride: "Novia Pendiente" }]);
  });
});

describe("the quote names the artists; one artist does one thing", () => {
  it("hair wanted: a free hair artist is picked when the bride sends the form, and the lines name the artists", async () => {
    const { inquiry } = await submit(daysAhead(232), "Novia Nombres", "Carla", { extraSocials: 5, hairInterest: "yes" });
    const a = await assignmentOf(db, inquiry);
    expect(a.hairId).toBe(await artistId("Héctor"));
    // the quote waits for the social artist; then it names her and the hair artist
    await assign(inquiry.id, "Carla", ["Daniela"]);
    const q = await db.transaction((tx) => generateQuote(tx, inquiry.id, null));
    const labels = (await db.select().from(quoteLines).where(eq(quoteLines.quoteId, q.id))).map((l) => l.labelEs);
    expect(labels).toContain("Maquillaje social adicional con Daniela");
    expect(labels).toContain("Peinado novia con Héctor");
  });

  it("without a hair artist the quote waits; hair 'no' needs nobody", async () => {
    const { inquiry } = await submit(daysAhead(233), "Novia Sin Estilista", "Daniela", { hairInterest: "yes" });
    await assign(inquiry.id, "Daniela", [], null);
    await expect(db.transaction((tx) => generateQuote(tx, inquiry.id, null))).rejects.toThrow(/peinado/);
    const { inquiry: no } = await submit(daysAhead(233), "Novia Sin Peinado", "Fernanda", { hairInterest: "no" });
    expect((await assignmentOf(db, no)).hairId).toBeNull();
    expect(await quoteOf(no.id)).toBeTruthy();
  });

  it("the same artist cannot be the bride's artist and do socials", async () => {
    const { inquiry } = await submit(daysAhead(234), "Novia Doble", "Carla", { extraSocials: 5 });
    await expect(assign(inquiry.id, "Carla", ["Carla"])).rejects.toThrow(/Carla ya tiene otra función en esta boda/);
  });

  it("hair was optional and the bride left it out: the hair artist is not booked", async () => {
    const { inquiry } = await submit(daysAhead(235), "Novia Quizas", "Daniela", { hairInterest: "unsure" });
    expect((await assignmentOf(db, inquiry)).hairId).toBeTruthy();
    const q = await quoteOf(inquiry.id);
    await db.transaction((tx) => sendQuote(tx, q.id, null, { email: false }));
    const acc = await db.transaction((tx) => acceptQuote(tx, q.publicToken, [])); // no optional lines ticked
    await payDeposit(acc.depositToken!, `pi_test_${inquiry.id.slice(0, 8)}`);
    const [b] = await db.select().from(bridalBookings).where(eq(bridalBookings.inquiryId, inquiry.id));
    const team = await db.select().from(bridalBookingArtists).where(eq(bridalBookingArtists.bridalBookingId, b.id));
    expect(team.map((t) => t.role)).toEqual(["lead"]);
  });
});

describe("deposit: the artists' calendars are blocked", () => {
  it("accept creates deposit + balance; paying the deposit books her artist, the social artist and hair", async () => {
    const { inquiry } = await submit(daysAhead(240), "Novia Dos", "Carla", { extraSocials: 6 });
    await assign(inquiry.id, "Carla", ["Fernanda"]);
    const q = await db.transaction((tx) => generateQuote(tx, inquiry.id, null));
    await db.transaction((tx) => sendQuote(tx, q.id, null, { email: false }));
    const acc = await db.transaction((tx) => acceptQuote(tx, q.publicToken, []));
    const inst = await db.select().from(paymentInstallments).where(eq(paymentInstallments.ownerId, q.id));
    expect(inst.map((x) => x.kind).sort()).toEqual(["balance", "deposit"]);
    expect(inst.reduce((s, x) => s + x.amountCents, 0)).toBe((await db.select().from(quotes).where(eq(quotes.id, q.id)))[0].totalCents);

    await payDeposit(acc.depositToken!, `pi_test_${inquiry.id.slice(0, 8)}`);
    const [b] = await db.select().from(bridalBookings).where(eq(bridalBookings.inquiryId, inquiry.id));
    expect(b).toMatchObject({ status: "confirmed", option: "team" });
    const team = await db.select().from(bridalBookingArtists).where(eq(bridalBookingArtists.bridalBookingId, b.id));
    expect(team.map((t) => [t.artistId, t.role]).sort()).toEqual([
      [await artistId("Carla"), "lead"], [await artistId("Fernanda"), "makeup"], [await artistId("Héctor"), "hair"],
    ].sort());
    const appts = await db.select().from(appointments).where(and(eq(appointments.bridalBookingId, b.id), eq(appointments.status, "confirmed")));
    expect(appts.map((a) => a.artistId).sort()).toEqual(team.map((t) => t.artistId).sort());
    const moved = await db.select().from(paymentInstallments).where(eq(paymentInstallments.ownerId, b.id));
    expect(moved).toHaveLength(2);
    const [i] = await db.select().from(bridalInquiries).where(eq(bridalInquiries.id, inquiry.id));
    expect(["deposit_paid", "balance_due"]).toContain(i.stage);

    // changing an artist after the deposit moves the calendar with it
    await assign(inquiry.id, "Carla", ["Daniela"], "Héctor");
    const after = await db.select().from(appointments).where(and(eq(appointments.bridalBookingId, b.id), ne(appointments.status, "cancelled")));
    expect(after.map((a) => a.artistId).sort()).toEqual([await artistId("Carla"), await artistId("Daniela"), await artistId("Héctor")].sort());
  });

  it("first deposit wins: the other bride with the same artist gets 'date taken'; a different artist stays open", async () => {
    const date = daysAhead(260);
    const a = await inquiryToAccepted(date, "Novia Tres");
    const b = await inquiryToAccepted(date, "Novia Cuatro");
    const c = await inquiryToAccepted(date, "Novia Cinco Otra", "Carla");
    await payDeposit(a.depositToken, `pi_a_${a.inquiry.id.slice(0, 8)}`);
    const [bi] = await db.select().from(bridalInquiries).where(eq(bridalInquiries.id, b.inquiry.id));
    expect(bi.stage).toBe("date_taken");
    const [ci] = await db.select().from(bridalInquiries).where(eq(bridalInquiries.id, c.inquiry.id));
    expect(ci.stage).toBe("accepted");
    // B pays anyway (link still open): no booking, a conflict task for staff
    await payDeposit(b.depositToken, `pi_b_${b.inquiry.id.slice(0, 8)}`);
    expect(await db.select().from(bridalBookings).where(eq(bridalBookings.inquiryId, b.inquiry.id))).toHaveLength(0);
    expect(await db.select().from(tasks).where(and(eq(tasks.ownerId, b.inquiry.id), eq(tasks.kind, "deposit_conflict")))).toHaveLength(1);
  });

  it("when only a social artist clashes, the other bride keeps her date and staff get a task to pick someone else", async () => {
    const date = daysAhead(270);
    const one = await submit(date, "Novia Seis", "Carla", { extraSocials: 5, hairInterest: "no" });
    await assign(one.inquiry.id, "Carla", ["Gabriela"]);
    const two = await submit(date, "Novia Siete", "Daniela", { extraSocials: 5, hairInterest: "no" });
    await assign(two.inquiry.id, "Daniela", ["Gabriela"]);
    const q = await db.transaction((tx) => generateQuote(tx, one.inquiry.id, null));
    await db.transaction((tx) => sendQuote(tx, q.id, null, { email: false }));
    const acc = await db.transaction((tx) => acceptQuote(tx, q.publicToken, []));
    await payDeposit(acc.depositToken!, `pi_s_${one.inquiry.id.slice(0, 8)}`);
    const [ti] = await db.select().from(bridalInquiries).where(eq(bridalInquiries.id, two.inquiry.id));
    expect(ti.stage).not.toBe("date_taken");
    const [t] = await db.select().from(tasks).where(and(eq(tasks.ownerId, two.inquiry.id), eq(tasks.kind, "reassign_artists")));
    expect(t.title).toMatch(/Gabriela/);
  });

  it("concurrent deposits for the same artist and date: exactly one booking", async () => {
    const date = daysAhead(280);
    const a = await inquiryToAccepted(date, "Novia Ocho");
    const b = await inquiryToAccepted(date, "Novia Nueve");
    await Promise.all([payDeposit(a.depositToken, `pi_c1_${a.inquiry.id.slice(0, 6)}`), payDeposit(b.depositToken, `pi_c2_${b.inquiry.id.slice(0, 6)}`)]);
    const booked = (await db.select().from(bridalBookings).where(eq(bridalBookings.weddingDate, date))).filter((x) => x.option === "ana_paula");
    expect(booked).toHaveLength(1);
  });

  it("a superseded or expired quote cannot be accepted", async () => {
    const { inquiry } = await submit(daysAhead(300), "Novia Diez", "Daniela", { hairInterest: "no" });
    const q = await quoteOf(inquiry.id);
    await db.transaction((tx) => sendQuote(tx, q.id, null, { email: false }));
    await db.update(quotes).set({ validUntil: daysAhead(-3) }).where(eq(quotes.id, q.id));
    await expect(db.transaction((tx) => acceptQuote(tx, q.publicToken, []))).rejects.toBeInstanceOf(QuoteNotAcceptable);
  });
});
