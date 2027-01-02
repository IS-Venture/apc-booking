import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { asStaff, db } from "@/lib/db";
import { auditLog, bridalInquiries, clients, quotes } from "@/db/schema";
import { duplicateQuote, generateQuote } from "@/lib/bridal/service";
import { submitInquiry } from "@/lib/bridal/inquiry";
import { bridesToAttend } from "@/lib/bridal/attention";
import { potentialBrides } from "@/lib/bridal/interest";
import { acceptQuote, loadQuote, sendQuote } from "@/lib/bridal/quotes";
import { navBadges } from "@/lib/nav-badges";
import { artistId, daysAhead, staffId, uniq } from "./helpers";

const phone = () => `33${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;
const submit = async (n: number, artist: string | null, more: { fullName?: string; phone?: string; instagram?: string; email?: string } = {}) =>
  db.transaction(async (tx) => submitInquiry(tx, {
    fullName: uniq("Novia "), phone: phone(), weddingDate: daysAhead(n), artistId: artist ? await artistId(artist) : null,
    extraSocials: 0, hairInterest: "no", ...more,
  }));
const stage = async (id: string) => (await db.select().from(bridalInquiries).where(eq(bridalInquiries.id, id)))[0].stage;
const quotesOf = (id: string) => db.select().from(quotes).where(eq(quotes.inquiryId, id));
const badge = async () => {
  const id = await staffId("ines@example.com");
  return (await asStaff(id, (tx) => navBadges(tx, { permissions: ["brides"] }))).counts["/brides"];
};

describe("a new bridal inquiry reaches the staff screens", () => {
  it("counts in the sidebar whether or not its quote was drafted at once", async () => {
    const before = await badge();
    const a = await submit(800, null); // staff assign an artist first
    const b = await submit(801, "Carla"); // the quote is drafted at once
    expect(await quotesOf(b.inquiry.id)).toHaveLength(1);
    expect([await stage(a.inquiry.id), await stage(b.inquiry.id)]).toEqual(["new_inquiry", "new_inquiry"]);
    expect(await badge()).toBe(before + 2);
  });

  it("moves to 'quote drafted' once staff work on the quote, and still counts until it is sent", async () => {
    const before = await badge();
    const me = await staffId("ines@example.com");
    const a = await submit(806, "Carla");
    await asStaff(me, (tx) => generateQuote(tx, a.inquiry.id, me));
    const b = await submit(807, "Carla");
    const [q] = await quotesOf(b.inquiry.id);
    await asStaff(me, (tx) => duplicateQuote(tx, q.id, me));
    expect([await stage(a.inquiry.id), await stage(b.inquiry.id)]).toEqual(["quote_drafted", "quote_drafted"]);
    expect(await badge()).toBe(before + 2);
  });
});

describe("migration 0025: brides the form moved to 'quote drafted' go back to new", () => {
  const migrate = () => db.transaction((tx) => tx.execute(sql.raw(fs.readFileSync("db/migrations/0025_auto_drafted_stage.sql", "utf8"))));
  const drafted = async (n: number) => {
    const { inquiry } = await submit(n, "Carla");
    await db.update(bridalInquiries).set({ stage: "quote_drafted" }).where(eq(bridalInquiries.id, inquiry.id));
    return inquiry.id;
  };

  it("only when staff never touched the quote or the stage", async () => {
    const me = await staffId("ines@example.com");
    const untouched = await drafted(810);
    const edited = await drafted(811);
    await db.update(quotes).set({ notesEs: "Nota" }).where(eq(quotes.inquiryId, edited));
    const byStaff = await drafted(812);
    await asStaff(me, (tx) => generateQuote(tx, byStaff, me));
    const moved = await drafted(813);
    await db.insert(auditLog).values({ staffUserId: me, action: "inquiry.stage", entity: "bridal_inquiries", entityId: moved });
    const sent = await drafted(814);
    await db.update(bridalInquiries).set({ stage: "quote_sent" }).where(eq(bridalInquiries.id, sent));
    await migrate();
    expect(await Promise.all([untouched, edited, byStaff, moved, sent].map(stage)))
      .toEqual(["new_inquiry", "quote_drafted", "quote_drafted", "quote_drafted", "quote_sent"]);
  });
});

describe("Hoy", () => {
  const ids = async (limit?: number) => (await asStaff(await staffId("ines@example.com"), (tx) => bridesToAttend(tx, new Date(Date.now() + 3_600_000), limit))).map((x) => x.i.id);

  it("lists new brides first, newest on top, also when the quote was drafted at once", async () => {
    const a = await submit(803, null);
    const b = await submit(804, "Carla");
    expect(await ids(2)).toEqual([b.inquiry.id, a.inquiry.id]);
  });

  it("leaves out a drafted quote that staff put off to a later day", async () => {
    const { inquiry } = await submit(805, "Carla");
    await db.update(bridalInquiries).set({ stage: "quote_drafted", nextAction: "Llamar", nextActionAt: new Date(Date.now() + 5 * 86_400_000) }).where(eq(bridalInquiries.id, inquiry.id));
    expect(await ids()).not.toContain(inquiry.id);
  });
});

describe("contact details that belong to two client records", () => {
  it("still saves the inquiry when her phone and her Instagram are on different clients", async () => {
    const p = phone();
    const ig = uniq("ig_");
    const [byPhone] = await db.insert(clients).values({ fullName: "Por teléfono", phoneE164: `+52${p}` }).returning();
    const [byIg] = await db.insert(clients).values({ fullName: "Por Instagram", instagramHandle: ig }).returning();
    const { inquiry, client } = await submit(802, "Carla", { phone: p, instagram: ig, email: `${ig}@example.com` });
    expect([byPhone.id, byIg.id]).toContain(client.id);
    expect(client.email).toBe(`${ig}@example.com`); // the details nobody else owns are kept
    expect(await db.select().from(bridalInquiries).where(eq(bridalInquiries.id, inquiry.id))).toHaveLength(1);
  });
});

describe("several requests for the same day", () => {
  const board = async (date: string) => (await potentialBrides(db, { from: date, to: date })).map((b) => b.name).sort();

  it("two brides with the same phone and email each get their own inquiry, under the name they typed", async () => {
    const shared = { phone: phone(), email: `${uniq("e")}@example.com` };
    const a = await submit(820, "Carla", { ...shared, fullName: "Lucía Ramos" });
    const b = await submit(820, "Carla", { ...shared, fullName: "Renata Solís" });
    expect(b.inquiry.id).not.toBe(a.inquiry.id);
    expect(await board(daysAhead(820))).toEqual(["Lucía Ramos", "Renata Solís"]);
    const [q] = await quotesOf(b.inquiry.id);
    expect((await loadQuote(db, { id: q.id }))?.client?.fullName).toBe("Renata Solís"); // her quote is addressed to her
    // each of them asking again updates her own
    const again = await submit(820, "Daniela", { ...shared, fullName: "renata solis" });
    expect(again.inquiry.id).toBe(b.inquiry.id);
    expect(await board(daysAhead(820))).toHaveLength(2);
  });

  it("the same email with another phone and name is another client, so no phone is lost", async () => {
    const email = `${uniq("e")}@example.com`;
    const a = await submit(821, "Carla", { email, fullName: "Elena Paz" });
    const b = await submit(821, "Carla", { email, fullName: "Irene Vega" });
    expect(b.client.id).not.toBe(a.client.id);
    expect(await board(daysAhead(821))).toEqual(["Elena Paz", "Irene Vega"]);
  });

  it("a bride who asks again after her quote was sent is back in 'Nueva solicitud'", async () => {
    const p = phone();
    const a = await submit(822, "Carla", { phone: p, fullName: "Olivia Cruz" });
    await db.transaction(async (tx) => sendQuote(tx, (await quotesOf(a.inquiry.id))[0].id, null, { email: false }));
    expect(await stage(a.inquiry.id)).toBe("quote_sent");
    await submit(822, "Daniela", { phone: p, fullName: "Olivia Cruz" });
    const [i] = await db.select().from(bridalInquiries).where(eq(bridalInquiries.id, a.inquiry.id));
    expect(i).toMatchObject({ stage: "new_inquiry", nextAction: null });
  });

  it("after she accepted, asking again keeps the stage and gives staff a next step", async () => {
    const p = phone();
    const a = await submit(823, "Carla", { phone: p, fullName: "Julia Mora" });
    const [q] = await quotesOf(a.inquiry.id);
    await db.transaction((tx) => sendQuote(tx, q.id, null, { email: false }));
    await db.transaction((tx) => acceptQuote(tx, q.publicToken, []));
    await submit(823, "Carla", { phone: p, fullName: "Julia Mora" });
    const [i] = await db.select().from(bridalInquiries).where(eq(bridalInquiries.id, a.inquiry.id));
    expect(i).toMatchObject({ stage: "accepted", nextAction: "Pidió otra cotización: revisa los cambios" });
  });
});
