import { beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { bridalBookings, bridalInquiries, destinations, paymentInstallments, quotes, settings, tasks } from "@/db/schema";
import { submitInquiry } from "@/lib/bridal/inquiry";
import { acceptQuote, sendQuote } from "@/lib/bridal/quotes";
import { otherBrideInterested, potentialBrides, quoteClosed } from "@/lib/bridal/interest";
import { calendarVersion } from "@/lib/calendar";
import { jobQuotes } from "@/lib/cron/jobs";
import { recordPayment } from "@/lib/payments/service";
import { addDays, todayLocal, zonedDateTime } from "@/lib/time";
import { artistId, daysAhead } from "./helpers";

// Checkout with a fake Stripe: what matters is whether a page is opened, and until when
const sessions = vi.hoisted(() => ({ create: vi.fn(async (p: { expires_at?: number }) => ({ id: "cs_test", url: "https://stripe.test/pay", expires_at: p.expires_at })) }));
vi.mock("stripe", () => ({ default: class { checkout = { sessions }; customers = { create: async () => ({ id: `cus_${Math.random().toString(36).slice(2)}` }) }; } }));

const phone = () => `33${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;

async function bride(date: string, name: string, artist: string | null, step: "draft" | "sent" | "accepted" = "sent", tel = phone()) {
  const [gdl] = await db.select().from(destinations).where(eq(destinations.name, "Guadalajara"));
  const { inquiry } = await db.transaction(async (tx) => submitInquiry(tx, {
    fullName: name, phone: tel, email: `${name.replace(/\s/g, "")}@example.com`, weddingDate: date, artistId: artist ? await artistId(artist) : null,
    destinationId: gdl.id, extraSocials: 0, hairInterest: "no", readyByTime: "14:00",
  }));
  const [q] = await db.select().from(quotes).where(eq(quotes.inquiryId, inquiry.id));
  if (step !== "draft") await db.transaction((tx) => sendQuote(tx, q.id, null, { email: false }));
  const token = step === "accepted" ? (await db.transaction((tx) => acceptQuote(tx, q.publicToken, []))).depositToken! : "";
  return { inquiry, quoteId: q?.id, token };
}
const deposit = async (token: string) => (await db.select().from(paymentInstallments).where(eq(paymentInstallments.publicToken, token)))[0];
const pay = async (token: string) => {
  const i = await deposit(token);
  await db.transaction((tx) => recordPayment(tx, { installmentId: i.id, method: "card", amountCents: i.amountCents, stripePaymentIntentId: `pi_${i.id.slice(0, 12)}` }));
};
const inquiryOf = async (id: string) => (await db.select().from(bridalInquiries).where(eq(bridalInquiries.id, id)))[0];

describe("potential brides on the calendar", () => {
  it("shows every bride without a deposit under her artist, closest to booking first, and drops those who booked or lost the date", async () => {
    const date = daysAhead(610);
    const a = await bride(date, "Posible Borrador", "Carla", "draft");
    const b = await bride(date, "Posible Aceptada", "Carla", "accepted");
    const c = await bride(date, "Posible Enviada", "Carla");
    const any = await bride(date, "Posible Sin Artista", null, "draft").catch(() => null);
    const list = await potentialBrides(db, { from: date, to: date });
    expect(list.filter((x) => x.hasLead).map((x) => x.name)).toEqual(["Posible Aceptada", "Posible Enviada", "Posible Borrador"]);
    expect(list[0].artists).toEqual([{ artistId: await artistId("Carla"), role: "lead" }]);
    expect(list.find((x) => x.inquiryId === any?.inquiry.id)).toMatchObject({ hasLead: false, artists: [] });
    await pay(b.token);
    const after = (await potentialBrides(db, { from: date, to: date })).map((x) => x.inquiryId);
    for (const gone of [a, b, c]) expect(after).not.toContain(gone.inquiry.id);
    expect(after).toContain(any?.inquiry.id); // other artists are free
  });

  it("an open calendar notices a new bride", async () => {
    const date = daysAhead(612);
    const range = { from: zonedDateTime(date, "00:00"), to: zonedDateTime(addDays(date, 1), "00:00") };
    const before = await calendarVersion(db, range);
    await bride(date, "Posible Nueva", "Carla", "draft");
    expect(await calendarVersion(db, range)).not.toBe(before);
  });
});

describe("notice on the quote: another bride wants the same date and artist", () => {
  it("only for a sent quote of another client with the same artist", async () => {
    const date = daysAhead(615);
    const tel = phone();
    const me = await bride(date, "Aviso Yo", "Carla", "sent", tel);
    await bride(date, "Aviso Otra Artista", "Fernanda");
    expect(await otherBrideInterested(db, me.inquiry)).toBe(false);
    const draft = await bride(date, "Aviso Borrador", "Carla", "draft");
    expect(await otherBrideInterested(db, me.inquiry)).toBe(false); // nobody has been quoted yet
    await db.transaction((tx) => sendQuote(tx, draft.quoteId, null, { email: false }));
    expect(await otherBrideInterested(db, me.inquiry)).toBe(true);
    await db.update(quotes).set({ validUntil: addDays(todayLocal(), -1) }).where(eq(quotes.id, draft.quoteId));
    expect(await otherBrideInterested(db, me.inquiry)).toBe(false); // hers ran out
    // a second request of the same client is not "another bride"
    await db.update(quotes).set({ validUntil: addDays(todayLocal(), 5) }).where(eq(quotes.id, draft.quoteId));
    await db.update(bridalInquiries).set({ clientId: me.inquiry.clientId }).where(eq(bridalInquiries.id, draft.inquiry.id));
    expect(await otherBrideInterested(db, me.inquiry)).toBe(false);
  });
});

describe("a taken date is never charged", () => {
  beforeEach(() => { sessions.create.mockClear(); vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x"); });

  it("the second bride's link closes once the first pays; before that, Checkout opens for a short time only", async () => {
    const { createCheckout } = await import("@/lib/payments/stripe");
    const date = daysAhead(620);
    const a = await bride(date, "Cobro Uno", "Carla", "accepted");
    const b = await bride(date, "Cobro Dos", "Carla", "accepted");
    expect(await quoteClosed(db, b.quoteId)).toBeNull();
    await db.transaction((tx) => createCheckout(tx, b.token));
    const minutes = (sessions.create.mock.calls[0][0].expires_at! - Date.now() / 1000) / 60;
    expect(minutes).toBeGreaterThan(30); // Stripe's minimum
    expect(minutes).toBeLessThanOrEqual(41);

    await pay(a.token);
    expect(await quoteClosed(db, a.quoteId)).toBeNull(); // hers: booked
    expect(await quoteClosed(db, b.quoteId)).toBe("date_taken");
    sessions.create.mockClear();
    await expect(db.transaction((tx) => createCheckout(tx, b.token))).rejects.toThrow(/date_taken/);
    expect(sessions.create).not.toHaveBeenCalled();
  });
});

describe("accepted quotes without a deposit expire", () => {
  it("after the validity and the days to pay: lost, link closed, a task for staff, and a late transfer still books her", async () => {
    const date = daysAhead(625);
    const a = await bride(date, "Vence Uno", "Carla", "accepted");
    await db.update(quotes).set({ validUntil: todayLocal() }).where(eq(quotes.id, a.quoteId));
    // default: 3 days after accepting, later than the validity
    await db.transaction((tx) => jobQuotes(tx, addDays(todayLocal(), 3)));
    expect((await inquiryOf(a.inquiry.id)).stage).toBe("accepted");
    await db.transaction((tx) => jobQuotes(tx, addDays(todayLocal(), 4)));
    expect(await inquiryOf(a.inquiry.id)).toMatchObject({ stage: "lost", lostReason: "No pagó el anticipo" });
    expect((await deposit(a.token)).status).toBe("void");
    expect(await quoteClosed(db, a.quoteId)).toBe("quote_expired");
    const open = () => db.select().from(tasks).where(and(eq(tasks.ownerId, a.inquiry.id), eq(tasks.kind, "deposit_expired")));
    expect(await open()).toMatchObject([{ doneAt: null }]);
    expect((await potentialBrides(db, { from: date, to: date })).map((x) => x.inquiryId)).not.toContain(a.inquiry.id);

    await pay(a.token);
    const [b] = await db.select().from(bridalBookings).where(eq(bridalBookings.inquiryId, a.inquiry.id));
    const schedule = await db.select().from(paymentInstallments).where(eq(paymentInstallments.ownerId, b.id));
    expect(schedule.map((x) => [x.kind, x.status]).sort()).toEqual([["balance", "open"], ["deposit", "paid"]]);
    expect((await inquiryOf(a.inquiry.id)).lostReason).toBeNull();
    expect((await open())[0].doneAt).not.toBeNull();
  });

  it("with 'expired quotes move to Lost' off she stays in her stage but leaves the calendar", async () => {
    const date = daysAhead(630);
    const a = await bride(date, "Vence Dos", "Carla", "accepted");
    await db.update(quotes).set({ validUntil: todayLocal() }).where(eq(quotes.id, a.quoteId));
    await db.insert(settings).values({ key: "quotes.expire_to_lost", value: false }).onConflictDoUpdate({ target: settings.key, set: { value: false } });
    try {
      await db.transaction((tx) => jobQuotes(tx, addDays(todayLocal(), 4)));
    } finally {
      await db.update(settings).set({ value: true }).where(eq(settings.key, "quotes.expire_to_lost"));
    }
    expect((await inquiryOf(a.inquiry.id)).stage).toBe("accepted");
    expect(await potentialBrides(db, { from: date, to: date })).toEqual([]);
  });
});
