import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { asStaff, db } from "@/lib/db";
import { bridalInquiries, clients } from "@/db/schema";
import { submitInquiry } from "@/lib/bridal/inquiry";
import { bridesToAttend } from "@/lib/bridal/attention";
import { navBadges } from "@/lib/nav-badges";
import { artistId, daysAhead, staffId, uniq } from "./helpers";

const phone = () => `33${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;
const submit = async (n: number, artist: string | null, more: { phone?: string; instagram?: string; email?: string } = {}) =>
  db.transaction(async (tx) => submitInquiry(tx, {
    fullName: uniq("Novia "), phone: phone(), weddingDate: daysAhead(n), artistId: artist ? await artistId(artist) : null,
    extraSocials: 0, hairInterest: "no", ...more,
  }));
const badge = async () => {
  const id = await staffId("ines@example.com");
  return (await asStaff(id, (tx) => navBadges(tx, { permissions: ["brides"] }))).counts["/brides"];
};

describe("a new bridal inquiry reaches the staff screens", () => {
  it("counts in the sidebar whether or not its quote was drafted at once", async () => {
    const before = await badge();
    const a = await submit(800, null); // staff assign an artist: stays "new_inquiry"
    const b = await submit(801, "Carla"); // the quote is drafted at once
    const stage = async (id: string) => (await db.select().from(bridalInquiries).where(eq(bridalInquiries.id, id)))[0].stage;
    expect([await stage(a.inquiry.id), await stage(b.inquiry.id)]).toEqual(["new_inquiry", "quote_drafted"]);
    expect(await badge()).toBe(before + 2);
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
    await db.update(bridalInquiries).set({ nextAction: "Llamar", nextActionAt: new Date(Date.now() + 5 * 86_400_000) }).where(eq(bridalInquiries.id, inquiry.id));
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
