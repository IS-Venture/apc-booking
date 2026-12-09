import { describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { appointments, bridalBookings, bridalInquiries, paymentInstallments, quotes, tasks, destinations } from "@/db/schema";
import { submitInquiry } from "@/lib/bridal/inquiry";
import { sendQuote, acceptQuote, QuoteNotAcceptable } from "@/lib/bridal/quotes";
import { recordPayment } from "@/lib/payments/service";
import { daysAhead } from "./helpers";

async function inquiryToAccepted(date: string, name: string, option: "ana_paula" | "team" = "ana_paula", phone = `33${Math.floor(10_000_000 + Math.random() * 89_999_999)}`) {
  const [gdl] = await db.select().from(destinations).where(eq(destinations.name, "Guadalajara"));
  const { inquiry } = await db.transaction((tx) => submitInquiry(tx, { fullName: name, phone, email: `${name.replace(/\s/g, "")}@example.com`, weddingDate: date, option, destinationId: gdl.id, extraSocials: 2, hairInterest: "yes", readyByTime: "14:00" }));
  const [q] = await db.select().from(quotes).where(eq(quotes.inquiryId, inquiry.id));
  await db.transaction((tx) => sendQuote(tx, q.id, null, { email: false }));
  const acc = await db.transaction((tx) => acceptQuote(tx, q.publicToken, []));
  return { inquiry, quote: q, depositToken: acc.depositToken! };
}

async function payDeposit(token: string, pi: string) {
  const [inst] = await db.select().from(paymentInstallments).where(eq(paymentInstallments.publicToken, token));
  await db.transaction((tx) => recordPayment(tx, { installmentId: inst.id, method: "card", amountCents: inst.amountCents, stripePaymentIntentId: pi }));
}

describe("bridal flow", () => {
  it("form → draft quote with lines from the pricing rules", async () => {
    const date = daysAhead(200);
    const [gdl] = await db.select().from(destinations).where(eq(destinations.name, "Guadalajara"));
    const { inquiry } = await db.transaction((tx) => submitInquiry(tx, { fullName: "Novia Uno", phone: "3312000001", email: "uno@example.com", weddingDate: date, option: "team", destinationId: gdl.id, extraSocials: 3, hairInterest: "yes" }));
    expect(inquiry.stage).toBe("new_inquiry");
    const [q] = await db.select().from(quotes).where(eq(quotes.inquiryId, inquiry.id));
    expect(q.status).toBe("draft");
    expect(q.totalCents).toBeGreaterThan(0);
    const [i] = await db.select().from(bridalInquiries).where(eq(bridalInquiries.id, inquiry.id));
    expect(i.stage).toBe("quote_drafted");
  });

  it("sending the quote closes the 'new bride: review and send the quote' task", async () => {
    const [gdl] = await db.select().from(destinations).where(eq(destinations.name, "Guadalajara"));
    const { inquiry } = await db.transaction((tx) => submitInquiry(tx, { fullName: "Novia Tarea", phone: "3312000077", email: "tarea@example.com", weddingDate: daysAhead(210), option: "team", destinationId: gdl.id, extraSocials: 0, hairInterest: "no" }));
    const open = () => db.select().from(tasks).where(and(eq(tasks.ownerId, inquiry.id), eq(tasks.kind, "new_inquiry"), isNull(tasks.doneAt)));
    expect(await open()).toHaveLength(1);
    const [q] = await db.select().from(quotes).where(eq(quotes.inquiryId, inquiry.id));
    await db.transaction((tx) => sendQuote(tx, q.id, null, { email: false }));
    expect(await open()).toHaveLength(0);
  });

  it("accept creates deposit + balance; paying the deposit books the date, assigns artists and moves the installments", async () => {
    const { inquiry, quote, depositToken } = await inquiryToAccepted(daysAhead(240), "Novia Dos");
    const inst = await db.select().from(paymentInstallments).where(eq(paymentInstallments.ownerId, quote.id));
    expect(inst.map((x) => x.kind).sort()).toEqual(["balance", "deposit"]);
    expect(inst.reduce((s, x) => s + x.amountCents, 0)).toBe((await db.select().from(quotes).where(eq(quotes.id, quote.id)))[0].totalCents);
    await payDeposit(depositToken, `pi_test_${inquiry.id.slice(0, 8)}`);
    const [b] = await db.select().from(bridalBookings).where(eq(bridalBookings.inquiryId, inquiry.id));
    expect(b.status).toBe("confirmed");
    const appts = await db.select().from(appointments).where(eq(appointments.bridalBookingId, b.id));
    expect(appts.length).toBeGreaterThanOrEqual(2); // Ana Paula + hair (+ helpers for socials)
    const moved = await db.select().from(paymentInstallments).where(eq(paymentInstallments.ownerId, b.id));
    expect(moved).toHaveLength(2);
    const [i] = await db.select().from(bridalInquiries).where(eq(bridalInquiries.id, inquiry.id));
    expect(["deposit_paid", "balance_due"]).toContain(i.stage);
  });

  it("first deposit wins: the second Ana Paula bride on the same date gets a conflict task", async () => {
    const date = daysAhead(260);
    const a = await inquiryToAccepted(date, "Novia Tres");
    const b = await inquiryToAccepted(date, "Novia Cuatro");
    await payDeposit(a.depositToken, `pi_a_${a.inquiry.id.slice(0, 8)}`);
    // B was still open: marked date_taken with a task to tell her
    const [bi] = await db.select().from(bridalInquiries).where(eq(bridalInquiries.id, b.inquiry.id));
    expect(bi.stage).toBe("date_taken");
    // B pays anyway (link still open): no booking, a conflict task for staff
    await payDeposit(b.depositToken, `pi_b_${b.inquiry.id.slice(0, 8)}`);
    expect(await db.select().from(bridalBookings).where(eq(bridalBookings.inquiryId, b.inquiry.id))).toHaveLength(0);
    const t = await db.select().from(tasks).where(and(eq(tasks.ownerId, b.inquiry.id), eq(tasks.kind, "deposit_conflict")));
    expect(t).toHaveLength(1);
  });

  it("concurrent deposits for the same date and package: exactly one booking", async () => {
    const date = daysAhead(280);
    const a = await inquiryToAccepted(date, "Novia Cinco");
    const b = await inquiryToAccepted(date, "Novia Seis");
    await Promise.all([payDeposit(a.depositToken, `pi_c1_${a.inquiry.id.slice(0, 6)}`), payDeposit(b.depositToken, `pi_c2_${b.inquiry.id.slice(0, 6)}`)]);
    const booked = (await db.select().from(bridalBookings).where(eq(bridalBookings.weddingDate, date))).filter((x) => x.option === "ana_paula");
    expect(booked).toHaveLength(1);
  });

  it("a superseded or expired quote cannot be accepted", async () => {
    const [gdl] = await db.select().from(destinations).where(eq(destinations.name, "Guadalajara"));
    const { inquiry } = await db.transaction((tx) => submitInquiry(tx, { fullName: "Novia Siete", phone: "3312000007", email: "siete@example.com", weddingDate: daysAhead(300), option: "team", destinationId: gdl.id, extraSocials: 0, hairInterest: "no" }));
    const [q] = await db.select().from(quotes).where(eq(quotes.inquiryId, inquiry.id));
    await db.transaction((tx) => sendQuote(tx, q.id, null, { email: false }));
    await db.update(quotes).set({ validUntil: daysAhead(-3) }).where(eq(quotes.id, q.id));
    await expect(db.transaction((tx) => acceptQuote(tx, q.publicToken, []))).rejects.toBeInstanceOf(QuoteNotAcceptable);
  });
});
