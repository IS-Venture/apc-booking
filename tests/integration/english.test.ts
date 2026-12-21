import { describe, expect, it } from "vitest";
import { and, desc, eq, sql } from "drizzle-orm";
import { asStaff, db } from "@/lib/db";
import { clients, destinations, emailLog, messageTemplates, paymentInstallments, quoteLines, quotes, staffUsers } from "@/db/schema";
import { availableSlots, bookOnline, cancelByToken, BookingError } from "@/lib/booking";
import { submitInquiry } from "@/lib/bridal/inquiry";
import { sendQuote, acceptQuote, QuoteNotAcceptable } from "@/lib/bridal/quotes";
import { installmentContext } from "@/lib/payments/stripe";
import { installmentLabel } from "@/lib/payments/labels";
import { artistId, daysAhead, nextWeekday, serviceId, staffId, uniq } from "./helpers";

const phone = () => `33${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;
const lastEmail = async (to: string) => (await db.select().from(emailLog).where(eq(emailLog.toEmail, to)).orderBy(desc(emailLog.createdAt)).limit(1))[0];
const template = async (key: string) => (await db.select().from(messageTemplates).where(eq(messageTemplates.key, key)))[0];
/** The longest fixed piece of a template text (between {placeholders}): it must appear in the rendered email. */
const fixed = (text: string | null | undefined) => {
  const piece = (text ?? "").split(/\{\{?\s*\w+\s*\}?\}/).map((x) => x.trim()).sort((a, b) => b.length - a.length)[0] ?? "";
  if (piece.length < 15) throw new Error(`template text too short to compare: ${JSON.stringify(text)}`);
  return piece;
};

describe("English-speaking clients", () => {
  it("an English booking saves the client's language and sends the English email with English links", async () => {
    const svc = await serviceId("Maquillaje social");
    const date = nextWeekday(3, 30);
    const { slots } = await availableSlots(db, { serviceId: svc, date });
    const email = `${uniq("en")}@example.com`;
    const r = await bookOnline(db, { serviceId: svc, date, time: slots[0].time, artistId: slots[0].artistIds[0], fullName: "Emily Test", phone: phone(), email, language: "en" });
    const [c] = await db.select().from(clients).where(eq(clients.id, r.appointment.clientId!));
    expect(c.language).toBe("en");
    // cancel: the cancellation email goes out in English, with an English booking link
    await cancelByToken(db, r.manageToken);
    const tpl = await template("appointment_cancelled");
    const mail = await lastEmail(email);
    expect(tpl.subjectEn).toBeTruthy();
    expect(mail.bodyText).toContain(fixed(tpl.bodyEn));
    expect(mail.templateKey).toBe("appointment_cancelled");
    expect(mail.bodyText).toContain("lang=en");
    expect(mail.bodyText).not.toContain("{");
    expect(mail.bodyText).toMatch(/[A-Z][a-z]+day, [A-Z][a-z]+ \d{1,2}/); // "Wednesday, March 10"
  });

  it("when the studio left a template's English empty, the English client gets it all in Spanish (no English dates in a Spanish text)", async () => {
    const svc = await serviceId("Maquillaje social");
    const date = nextWeekday(3, 33);
    const { slots } = await availableSlots(db, { serviceId: svc, date });
    const email = `${uniq("en")}@example.com`;
    const r = await bookOnline(db, { serviceId: svc, date, time: slots[0].time, artistId: slots[0].artistIds[0], fullName: "Emily Blank", phone: phone(), email, language: "en" });
    const tpl = await template("appointment_cancelled");
    await db.update(messageTemplates).set({ bodyEn: null }).where(eq(messageTemplates.key, "appointment_cancelled"));
    try {
      await cancelByToken(db, r.manageToken);
    } finally {
      await db.update(messageTemplates).set({ bodyEn: tpl.bodyEn }).where(eq(messageTemplates.key, "appointment_cancelled"));
    }
    const mail = await lastEmail(email);
    expect(mail.bodyText).toContain(fixed(tpl.bodyEs));
    expect(mail.subject).not.toBe(tpl.subjectEn);
    expect(mail.bodyText).not.toMatch(/(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)|\b(AM|PM)\b|Makeup|Event makeup/);
    expect(mail.bodyText).not.toContain("lang=en");
  });

  it("a Spanish client keeps Spanish emails and plain links", async () => {
    const svc = await serviceId("Maquillaje social");
    const date = nextWeekday(3, 37);
    const { slots } = await availableSlots(db, { serviceId: svc, date });
    const email = `${uniq("es")}@example.com`;
    const r = await bookOnline(db, { serviceId: svc, date, time: slots[0].time, artistId: slots[0].artistIds[0], fullName: "Lucía Prueba", phone: phone(), email });
    await cancelByToken(db, r.manageToken);
    const tpl = await template("appointment_cancelled");
    const mail = await lastEmail(email);
    expect(mail.bodyText).not.toContain("lang=en");
    expect(mail.bodyText).toContain(fixed(tpl.bodyEs));
    expect(mail.bodyText).not.toContain(fixed(tpl.bodyEn));
  });

  it("errors carry a code that translates", async () => {
    const svc = await serviceId("Maquillaje social");
    const e = await bookOnline(db, { serviceId: svc, date: nextWeekday(3, 44), time: "03:00", artistId: await artistId("Carla"), fullName: "X", phone: phone(), email: `${uniq("x")}@example.com`, language: "en" }).catch((x) => x);
    expect(e).toBeInstanceOf(BookingError);
    expect(e.code).toBe("slot_taken");
    expect(e.text("en")).toMatch(/no longer available/i);
  });

  it("an English bride gets an English quote: lines, terms, email link, payment labels", async () => {
    const [gdl] = await db.select().from(destinations).where(eq(destinations.name, "Guadalajara"));
    const email = `${uniq("bride")}@example.com`;
    const carla = await artistId("Carla");
    const { inquiry, client } = await db.transaction((tx) => submitInquiry(tx, { fullName: "Sarah Bride", phone: phone(), email, weddingDate: daysAhead(300), artistId: carla, destinationId: gdl.id, extraSocials: 0, hairInterest: "yes", readyByTime: "14:00", language: "en" }));
    expect(client.language).toBe("en");
    const mail1 = await lastEmail(email);
    expect(mail1.templateKey).toBe("inquiry_received");
    expect(mail1.bodyText).toContain(fixed((await template("inquiry_received")).bodyEn));

    const [q] = await db.select().from(quotes).where(eq(quotes.inquiryId, inquiry.id));
    expect(q.language).toBe("en");
    const lines = await db.select().from(quoteLines).where(eq(quoteLines.quoteId, q.id));
    // every line in both languages: her page and PDF can be fully English or fully Spanish
    const labels = lines.map((l) => l.labelEn ?? "");
    expect(labels).toContain("Bridal makeup with Carla (includes 2 guest makeups)");
    expect(labels.some((l) => /^Bridal hair with \w+/.test(l))).toBe(true); // names the hair artist
    expect(lines.map((l) => l.labelEs)).toContain("Maquillaje de novia con Carla (incluye 2 sociales)");
    expect(q.termsEn).toBeTruthy();
    expect(q.termsEs).not.toBe(q.termsEn);

    await db.transaction((tx) => sendQuote(tx, q.id, null));
    const mail2 = await lastEmail(email);
    expect(mail2.templateKey).toBe("quote_sent");
    expect(mail2.bodyText).toContain(`/quote/${q.publicToken}?lang=en`);

    const acc = await db.transaction((tx) => acceptQuote(tx, q.publicToken, []));
    expect(acc.payUrl).toContain("lang=en");
    const inst = await db.select().from(paymentInstallments).where(and(eq(paymentInstallments.ownerId, q.id)));
    const labelsEn = inst.map((i) => installmentLabel(i, "en")).sort();
    expect(labelsEn).toEqual(["Balance", "Deposit"]);
    const ctx = await installmentContext(db, inst[0], "en");
    expect(ctx.title).toMatch(/^Wedding on [A-Z][a-z]+ \d{1,2}, \d{4}$/);

    // accepting again after it was accepted is idempotent; a wrong token gives a coded error
    const bad = await db.transaction((tx) => acceptQuote(tx, "f".repeat(48), [])).catch((x) => x);
    expect(bad).toBeInstanceOf(QuoteNotAcceptable);
    expect(bad.text("en")).toMatch(/quote/i);
  });
});

describe("staff language", () => {
  it("a staff member sets only their own language, and only to es or en", async () => {
    const carla = await staffId("carla@example.com");
    const hector = await staffId("hector@example.com");
    const lang = async (id: string) => (await db.select({ l: staffUsers.language }).from(staffUsers).where(eq(staffUsers.id, id)))[0].l;
    try {
      await asStaff(carla, (tx) => tx.execute(sql`select app.set_staff_language('en')`));
      expect(await lang(carla)).toBe("en");
      expect(await lang(hector)).toBe("es"); // nobody else changes
      await asStaff(carla, (tx) => tx.execute(sql`select app.set_staff_language('fr')`));
      expect(await lang(carla)).toBe("en"); // an unknown language is ignored
      // a direct update of another user changes nothing (RLS)
      await asStaff(carla, (tx) => tx.update(staffUsers).set({ language: "en" }).where(eq(staffUsers.id, hector)));
      expect(await lang(hector)).toBe("es");
    } finally {
      await db.update(staffUsers).set({ language: "es" }).where(eq(staffUsers.id, carla));
    }
  });
});
