import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { asc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { destinations, quoteExtras, quoteLines, quotes } from "@/db/schema";
import { submitInquiry, type InquiryForm } from "@/lib/bridal/inquiry";
import { artistId, daysAhead } from "./helpers";

const MIGRATION = fs.readFileSync("db/migrations/0023_quote_text_backfill.sql", "utf8");
const migrate = () => db.transaction((tx) => tx.execute(sql.raw(MIGRATION)));
const phone = () => `33${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;

async function newQuote(day: number, language: "es" | "en", dest: string, more: Partial<InquiryForm> = {}) {
  const [d] = await db.select().from(destinations).where(eq(destinations.name, dest));
  const { inquiry } = await db.transaction((tx) => submitInquiry(tx, {
    fullName: "Backfill Test", phone: phone(), email: `backfill.${day}@example.com`, weddingDate: daysAhead(day), destinationId: d.id,
    extraSocials: 0, hairInterest: "yes", readyByTime: "08:00", language, ...more,
  } as InquiryForm));
  const [q] = await db.select().from(quotes).where(eq(quotes.inquiryId, inquiry.id));
  return q;
}
const linesOf = (id: string) => db.select({ id: quoteLines.id, kind: quoteLines.kind, labelEs: quoteLines.labelEs, labelEn: quoteLines.labelEn, description: quoteLines.description, descriptionEn: quoteLines.descriptionEn })
  .from(quoteLines).where(eq(quoteLines.quoteId, id)).orderBy(asc(quoteLines.sort));
const termsOf = async (id: string) => (await db.select({ es: quotes.termsEs, en: quotes.termsEn }).from(quotes).where(eq(quotes.id, id)))[0];

/** Quotes made before 0022 had their text in one language: 0023 writes the other one, exactly as a new quote has it. */
describe("migration 0023: old quotes in both languages", () => {
  it("an old English quote gets its Spanish back: package, hair, travel, hotel, extras, descriptions, terms", async () => {
    const q = await newQuote(500, "en", "Puerto Vallarta", { artistId: await artistId("Ana Paula") });
    const [want, terms] = [await linesOf(q.id), await termsOf(q.id)];
    expect(want.map((l) => l.kind)).toEqual(expect.arrayContaining(["package", "hair", "travel", "hotel", "travel_expense"]));
    // as 0022 left them: the English in both columns
    await db.update(quoteLines).set({ labelEs: sql`label_en`, description: sql`description_en` }).where(eq(quoteLines.quoteId, q.id));
    await db.update(quotes).set({ termsEs: sql`terms_en` }).where(eq(quotes.id, q.id));
    await migrate();
    expect(await linesOf(q.id)).toEqual(want);
    expect(await termsOf(q.id)).toEqual(terms);
    await migrate(); // running it again changes nothing
    expect(await linesOf(q.id)).toEqual(want);
  });

  it("an old Spanish quote gets its English (included socials in the plural or not)", async () => {
    const q = await newQuote(506, "es", "Guadalajara", { artistId: await artistId("Carla"), hairSocials: 2 });
    const [want, terms] = [await linesOf(q.id), await termsOf(q.id)];
    expect(want[0].labelEs).toBe("Maquillaje de novia con Carla (incluye 2 sociales)");
    await db.update(quoteLines).set({ labelEn: null, descriptionEn: null }).where(eq(quoteLines.quoteId, q.id));
    await db.update(quotes).set({ termsEn: null }).where(eq(quotes.id, q.id));
    await migrate();
    expect(await linesOf(q.id)).toEqual(want);
    expect(await termsOf(q.id)).toEqual(terms);
  });

  it("names with accents, the studio, one guest, places to be quoted; a text typed by hand is left alone", async () => {
    const q = await newQuote(512, "en", "Guadalajara", { artistId: await artistId("Daniela") });
    const [extra] = await db.select().from(quoteExtras).limit(1);
    const cases: [(typeof quoteLines.$inferInsert)["kind"], string, string, string?][] = [
      ["package", "Bridal package with Daniela (includes 1 guest makeup)", "Paquete de novia con Daniela (incluye 1 social)"],
      ["package", "Bridal makeup with Carla (in the studio)", "Maquillaje de novia con Carla (en el estudio)"],
      ["socials", "Additional guest makeup with Fernanda", "Maquillaje social adicional con Fernanda"],
      ["hair", "Bridal hair with Héctor (includes 2 guests)", "Peinado novia con Héctor (incluye 2 sociales)"],
      ["travel", "Travel to San José del Cabo (to be quoted)", "Traslado a San José del Cabo (por cotizar)"],
      ["travel", "Travel fee", "Traslado"],
      ["travel_expense", extra.nameEn!, extra.nameEs, `extra:${extra.id}`],
      ["package", "Bridal makeup with lashes", "Bridal makeup with lashes"],
      ["package", "Bridal makeup with Carla, second look", "Bridal makeup with Carla, second look"],
      ["other", "Welcome dinner look", "Welcome dinner look"],
    ];
    await db.delete(quoteLines).where(eq(quoteLines.quoteId, q.id));
    await db.insert(quoteLines).values(cases.map(([kind, en, , sourceRuleId], sort) => ({ quoteId: q.id, sort, kind, labelEs: en, labelEn: en, qty: 1, unitCents: 100, sourceRuleId })));
    await migrate();
    const got = await linesOf(q.id);
    expect(got.map((l) => l.labelEs)).toEqual(cases.map((c) => c[2]));
    expect(got.map((l) => l.labelEn)).toEqual(cases.map((c) => c[1])); // what the bride read never changes
  });
});
