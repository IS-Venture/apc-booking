/* The studio's real team, services, prices and commissions (week of 27 Nov – 3 Dec 2026), for a
   database that is already deployed. Adds what is missing and updates the prices it owns; it never
   deletes anything, so it is safe to run again after a price change.

     pnpm db:migrate                        (needs 0015_location_prices.sql)
     pnpm db:seed:team                      → dry run: prints what it would do, changes nothing
     pnpm db:seed:team --apply              → writes it, in one transaction

   What it writes:
   - artists (matched by name, created if missing), Fri–Sat working hours for artists without any,
     and each artist's commission;
   - studio services (matched by Spanish name, created if missing) and each artist's price;
   - the two bridal packages (Ana Paula and team) with studio / Guadalajara / other-city prices and
     the bridal hair package, each makeup artist's bridal prices, and a studio destination;
   - the cancellation policy (deposit never refunded; full price for no-shows and for cancelling
     less than 3 days before).
   Not here: travel fees per destination, staff logins, photos (added in Ajustes).
   Money in integer cents (MXN). */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { and, eq, sql } from "drizzle-orm";
import * as s from "./schema";
import { loadEnv } from "./env";
import { settingCategory } from "../lib/settings";

loadEnv();

const MXN = (pesos: number) => Math.round(pesos * 100);
/** price at home: the artist's studio price plus 30% (what the studio charges for "a domicilio") */
const HOME_MARKUP_PCT = 30;
const atHome = (studio: number) => Math.round((studio * (100 + HOME_MARKUP_PCT)) / 100);

type Skill = "makeup" | "hair" | "brows";
type ArtistSeed = { name: string; level: s.ArtistLevel; skills: Skill[]; color: string; sort: number; commissionPct: number };

const ARTISTS: ArtistSeed[] = [
  { name: "Ana Paula Celis", level: "ana_paula", skills: ["makeup", "brows"], color: "#af52de", sort: 0, commissionPct: 60 },
  { name: "Regina", level: "team", skills: ["makeup"], color: "#ff9500", sort: 1, commissionPct: 60 },
  { name: "Ana Vale", level: "team", skills: ["makeup"], color: "#00c7be", sort: 2, commissionPct: 50 },
  { name: "Georgina", level: "team", skills: ["makeup"], color: "#f0509f", sort: 3, commissionPct: 50 },
  { name: "Isabella", level: "team", skills: ["makeup"], color: "#32ade6", sort: 4, commissionPct: 50 },
  { name: "Nayelli", level: "team", skills: ["hair"], color: "#34c759", sort: 5, commissionPct: 60 },
  { name: "Adriana", level: "team", skills: ["hair"], color: "#ffcc00", sort: 6, commissionPct: 60 },
];

/** Friday and Saturday from 09:00; the last appointment starts at 18:00, so makeup (75 min) ends 19:15, hair (60 min) 19:00. */
const HOURS: { weekday: number; start: string; makeupEnd: string; hairEnd: string }[] = [
  { weekday: 5, start: "09:00", makeupEnd: "19:15", hairEnd: "19:00" },
  { weekday: 6, start: "09:00", makeupEnd: "19:15", hairEnd: "19:00" },
];

const SOCIAL = { "Ana Paula Celis": 3_000, Regina: 1_400, "Ana Vale": 1_400, Georgina: 1_000, Isabella: 1_000 } as const;
const HAIR_STYLISTS = ["Nayelli", "Adriana"] as const;

type ServiceSeed = Omit<typeof s.services.$inferInsert, "priceCents"> & { prices: Record<string, number> };

const SERVICES: ServiceSeed[] = [
  {
    nameEs: "Maquillaje social", nameEn: "Guest makeup", category: "social", skillRequired: "makeup", durationMin: 75, bufferMin: 15,
    descriptionEs: "Maquillaje para tu evento en el estudio.", descriptionEn: "Makeup for your event, in the studio.",
    depositType: "percent", depositValue: 50, bookableOnline: true, sort: 1, prices: SOCIAL,
  },
  {
    // the price is per person; staff book it and set the appointment price to people × price
    nameEs: "Maquillaje social a domicilio", nameEn: "Guest makeup at home", category: "social", skillRequired: "makeup",
    durationMin: 45 + 5 * 60 + 30, bufferMin: 0,
    descriptionEs: "Mínimo 5 personas, aprox. 1 hora por persona, más 45 min para instalarse y 30 min para recoger. Precio por persona: el de la artista en el estudio + 30 %. El traslado (ida y vuelta) se agrega al agendar.",
    descriptionEn: "At least 5 people, about 1 hour each, plus 45 min to set up and 30 min to pack up. Price per person: the artist's studio price + 30%. Travel time (both ways) is added when booking.",
    depositType: "percent", depositValue: 50, bookableOnline: false, sort: 2,
    prices: Object.fromEntries(Object.entries(SOCIAL).map(([n, p]) => [n, atHome(p)])),
  },
  {
    nameEs: "Browshadowing", nameEn: "Browshadowing", category: "brows", skillRequired: "brows", durationMin: 120, bufferMin: 15,
    depositType: "percent", depositValue: 50, bookableOnline: true, sort: 3, prices: { "Ana Paula Celis": 8_000 },
  },
  {
    nameEs: "Diseño de ceja", nameEn: "Brow design", category: "brows", skillRequired: "brows", durationMin: 20, bufferMin: 10,
    depositType: "percent", depositValue: 50, bookableOnline: true, sort: 4, prices: { "Ana Paula Celis": 700 },
  },
  ...([
    ["Peinado: chongo o coletas", "Hair: updo or ponytail", 800, 60, 5],
    ["Peinado: moldeado", "Hair: set and style", 400, 60, 6],
    ["Peinado: medio recogido", "Hair: half-up", 700, 60, 7],
    ["Peinado: ondas", "Hair: waves", 600, 60, 8],
  ] as const).map(([nameEs, nameEn, price, durationMin, sort]): ServiceSeed => ({
    nameEs, nameEn, category: "hair", skillRequired: "hair", durationMin, bufferMin: 15,
    depositType: "percent", depositValue: 50, bookableOnline: true, sort, prices: Object.fromEntries(HAIR_STYLISTS.map((n) => [n, price])),
  })),
  {
    nameEs: "Secado", nameEn: "Blow-dry", category: "hair", skillRequired: "hair", durationMin: 45, bufferMin: 15,
    depositType: "percent", depositValue: 50, bookableOnline: true, sort: 9, prices: { Adriana: 350 },
  },
];

const HAIR_PACKAGE = {
  hairBridePriceCents: MXN(10_400), hairSocialPriceCents: MXN(1_200), hairIncludedSocials: 4,
  hairIncludesEs: "Incluye prueba de peinado, el peinado de la novia y 4 sociales el día de la boda.",
  hairIncludesEn: "Includes a hair trial, the bride's hair and 4 guests on the wedding day.",
};
const PACKAGES: (Partial<typeof s.packages.$inferInsert> & { option: s.Option })[] = [
  {
    option: "ana_paula", studioPriceCents: MXN(21_000), basePriceCents: MXN(45_000), travelPriceCents: MXN(45_000), includedSocials: 2,
    extraSocialPriceCents: MXN(1_400), ...HAIR_PACKAGE,
  },
  {
    option: "team", studioPriceCents: MXN(10_500), basePriceCents: MXN(17_500), travelPriceCents: MXN(23_000), includedSocials: 4,
    extraSocialPriceCents: MXN(1_400), ...HAIR_PACKAGE,
  },
];
const PACKAGE_TEXT = {
  nameEs: "Paquete de novia", nameEn: "Bridal package",
  includesEs: "Prueba de maquillaje y maquillaje de novia el día de la boda.",
  includesEn: "Makeup trial and bridal makeup on the wedding day.",
};

/** Bridal prices per artist: null = her tier's package. socialPriceCents = her price when she does extra socials (before +20%). */
const BRIDAL: Record<string, Partial<typeof s.artistBridal.$inferInsert>> = {
  "Ana Paula Celis": { offered: true, priceCents: null, studioPriceCents: null, travelPriceCents: null, socialPriceCents: null },
  Regina: { offered: true, priceCents: null, studioPriceCents: null, travelPriceCents: null, socialPriceCents: MXN(1_400) },
  "Ana Vale": { offered: true, priceCents: null, studioPriceCents: null, travelPriceCents: null, socialPriceCents: MXN(1_400) },
  Georgina: { offered: true, studioPriceCents: MXN(9_000), priceCents: MXN(16_000), travelPriceCents: MXN(21_000), socialPriceCents: MXN(1_000) },
  // does additional socials at weddings, not brides
  Isabella: { offered: false, priceCents: null, studioPriceCents: null, travelPriceCents: null, socialPriceCents: MXN(1_000) },
};

const SETTINGS: Record<string, unknown> = {
  "booking.cancel_cutoff_hours": 72,
  "booking.cancellation_policy_es": "El anticipo no es reembolsable. Puedes cambiar tu cita hasta 3 días (72 horas) antes. Si cancelas con menos de 3 días de anticipación o no te presentas, se cobra el precio completo del servicio.",
  "booking.cancellation_policy_en": "The deposit is non-refundable. You can change your appointment up to 3 days (72 hours) before. Cancelling less than 3 days before, or not showing up, is charged the full price of the service.",
};

class DryRun extends Error {}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const apply = process.argv.includes("--apply");
  const client = postgres(url, { max: 1, onnotice: () => {} });
  const db = drizzle(client, { schema: s });
  const log: string[] = [];
  const say = (line: string) => log.push(line);

  try {
    const [migrated] = await db.execute(sql`select 1 from schema_migrations where name = '0015_location_prices.sql'`);
    if (!migrated) throw new Error("Run pnpm db:migrate first (0015_location_prices.sql is not applied)");

    await db.transaction(async (tx) => {
      // ── artists ──
      const existing = await tx.select().from(s.artists);
      const A: Record<string, typeof s.artists.$inferSelect> = {};
      for (const a of ARTISTS) {
        const found = existing.find((x) => x.name.trim().toLowerCase() === a.name.toLowerCase());
        if (found) {
          const skills = [...new Set([...found.skills, ...a.skills])];
          if (skills.length !== found.skills.length) {
            await tx.update(s.artists).set({ skills }).where(eq(s.artists.id, found.id));
            say(`artist ${a.name}: added skills ${a.skills.filter((k) => !found.skills.includes(k)).join(", ")}`);
          } else say(`artist ${a.name}: already there`);
          A[a.name] = { ...found, skills };
        } else {
          const [row] = await tx.insert(s.artists).values({ name: a.name, level: a.level, skills: a.skills, color: a.color, sort: a.sort }).returning();
          A[a.name] = row;
          say(`artist ${a.name}: created (${a.level}, ${a.skills.join(" + ")})`);
        }
      }

      // ── working hours: only for artists who have none yet ──
      for (const a of ARTISTS) {
        const id = A[a.name].id;
        const [has] = await tx.select({ id: s.workingHours.id }).from(s.workingHours).where(eq(s.workingHours.artistId, id)).limit(1);
        if (has) { say(`hours ${a.name}: kept her existing hours`); continue; }
        const hair = a.skills.includes("hair") && !a.skills.includes("makeup");
        await tx.insert(s.workingHours).values(HOURS.map((h) => ({ artistId: id, weekday: h.weekday, startTime: h.start, endTime: hair ? h.hairEnd : h.makeupEnd })));
        say(`hours ${a.name}: Fri–Sat ${HOURS[0].start}–${hair ? HOURS[0].hairEnd : HOURS[0].makeupEnd}`);
      }

      // ── commissions (percent of her appointments and of her lines on wedding quotes) ──
      for (const a of ARTISTS) {
        const percentBp = a.commissionPct * 100;
        await tx.insert(s.artistCommissions).values({ artistId: A[a.name].id, percentBp, weddingFeeCents: 0 })
          .onConflictDoUpdate({ target: s.artistCommissions.artistId, set: { percentBp, weddingFeeCents: 0 } });
        say(`commission ${a.name}: ${a.commissionPct}%`);
      }

      // ── services and the price of each artist ──
      const services = await tx.select().from(s.services);
      for (const { prices, ...svc } of SERVICES) {
        const cents = Object.fromEntries(Object.entries(prices).map(([n, p]) => [n, MXN(p)]));
        const base = Math.min(...Object.values(cents)); // "desde" on the booking page
        let row = services.find((x) => x.nameEs.trim().toLowerCase() === svc.nameEs!.toLowerCase());
        if (row) say(`service ${svc.nameEs}: already there (kept its settings)`);
        else {
          [row] = await tx.insert(s.services).values({ ...svc, priceCents: base }).returning();
          say(`service ${svc.nameEs}: created, ${svc.durationMin} min, from $${base / 100}${svc.bookableOnline ? ", online" : ", staff only"}`);
        }
        for (const [name, priceCents] of Object.entries(cents)) {
          const artistId = A[name].id;
          const [p] = await tx.select().from(s.servicePrices).where(and(eq(s.servicePrices.serviceId, row.id), eq(s.servicePrices.artistId, artistId)));
          if (p) await tx.update(s.servicePrices).set({ priceCents }).where(eq(s.servicePrices.id, p.id));
          else await tx.insert(s.servicePrices).values({ serviceId: row.id, artistId, priceCents });
          say(`  price ${svc.nameEs} · ${name}: $${priceCents / 100}`);
        }
      }

      // ── bridal packages (one per tier) ──
      for (const p of PACKAGES) {
        const [row] = await tx.select().from(s.packages).where(eq(s.packages.option, p.option)).limit(1);
        if (row) await tx.update(s.packages).set({ ...p, active: true }).where(eq(s.packages.id, row.id));
        else await tx.insert(s.packages).values({ ...PACKAGE_TEXT, ...p, basePriceCents: p.basePriceCents! });
        say(`package ${p.option}: studio $${p.studioPriceCents! / 100} · Guadalajara $${p.basePriceCents! / 100} · other city $${p.travelPriceCents! / 100} · ${p.includedSocials} socials · hair $${HAIR_PACKAGE.hairBridePriceCents / 100} incl. ${HAIR_PACKAGE.hairIncludedSocials}${row ? " (updated)" : " (created)"}`);
      }

      // ── bridal prices per artist ──
      for (const [name, b] of Object.entries(BRIDAL)) {
        await tx.insert(s.artistBridal).values({ artistId: A[name].id, ...b }).onConflictDoUpdate({ target: s.artistBridal.artistId, set: b });
        say(`bridal ${name}: ${b.offered ? "offered to brides" : "extra socials only"}${b.priceCents ? `, own prices $${b.studioPriceCents! / 100} / $${b.priceCents / 100} / $${b.travelPriceCents! / 100}` : ", package prices"}${b.socialPriceCents ? `, $${b.socialPriceCents / 100} per social (+ surcharge)` : ""}`);
      }

      // ── destinations: the studio and the home city (other cities and their travel fees: Ajustes) ──
      const dests = await tx.select().from(s.destinations);
      if (!dests.some((d) => d.atStudio)) {
        await tx.insert(s.destinations).values({ name: "En el estudio (Guadalajara)", zone: "Estudio", atStudio: true, sort: 0 });
        say("destination En el estudio (Guadalajara): created");
      } else say("destination studio: already there");
      if (!dests.some((d) => d.name.trim().toLowerCase() === "guadalajara")) {
        await tx.insert(s.destinations).values({ name: "Guadalajara", zone: "Local", sort: 1 });
        say("destination Guadalajara: created");
      } else say("destination Guadalajara: already there");

      // ── cancellation policy ──
      for (const [key, value] of Object.entries(SETTINGS)) {
        await tx.execute(sql`insert into settings (key, value, category) values (${key}, ${JSON.stringify(value)}::jsonb, ${settingCategory(key)})
          on conflict (key) do update set value = excluded.value`);
        say(`setting ${key}: ${typeof value === "string" ? `${value.slice(0, 60)}…` : value}`);
      }

      if (!apply) throw new DryRun();
    });
    console.log(log.join("\n"));
    console.log("\nteam seed applied.");
  } catch (e) {
    if (!(e instanceof DryRun)) throw e;
    console.log(log.join("\n"));
    console.log("\nDry run: nothing was written. Run again with --apply to write it.");
  } finally {
    await client.end();
  }
}

if (process.argv[1]?.endsWith("seed-team.ts")) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
