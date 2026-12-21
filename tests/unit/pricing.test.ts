import { describe, it, expect } from "vitest";
import type { LineKind } from "@/db/schema";
import { quoteSections, sectionOf } from "@/lib/pricing/sections";
import { bridalIncludes, bridalPrices, tierFor, buildQuoteDraft, buildQuoteDraftBoth, hotelNights, locationOf, quoteTotals, seasonForDate, sortLines, weddingSocialPrice, type PricingArtist, type PricingExtra, type PricingHotelRule, type PricingInquiry, type PricingPackage, type PricingSettings } from "@/lib/pricing/quote";

const pkgAP: PricingPackage = { option: "ana_paula", nameEs: "Paquete Ana Paula", basePriceCents: 2_000_000, extraSocialPriceCents: 250_000, hairBridePriceCents: 300_000, hairSocialPriceCents: 150_000, currency: "MXN" };
const pkgTeam: PricingPackage = { ...pkgAP, option: "team", nameEs: "Paquete Equipo", basePriceCents: 1_000_000, extraSocialPriceCents: 150_000 };
const gdl = { id: "gdl", name: "Guadalajara", requiresTravel: false, needsFlight: false };
const tequila = { id: "teq", name: "Tequila", requiresTravel: true, needsFlight: false };
const merida = { id: "mid", name: "Mérida", requiresTravel: true, needsFlight: true };
const high = { id: "high", name: "Alta", ranges: [{ start: "11-15", end: "01-15" }, { start: "04-01", end: "05-31" }], priority: 10 };
const low = { id: "low", name: "Baja", ranges: [{ start: "01-01", end: "12-31" }], priority: 0 };
const rates = [
  { destinationId: "teq", option: "team" as const, seasonId: null, feeCents: 300_000 },
  { destinationId: "teq", option: "ana_paula" as const, seasonId: null, feeCents: 500_000 },
  { destinationId: "mid", option: "ana_paula" as const, seasonId: "high", feeCents: 1_500_000 },
  { destinationId: "mid", option: "ana_paula" as const, seasonId: "low", feeCents: 1_200_000 },
];
const hotelMid: PricingHotelRule = { destinationId: "mid", nightBeforeIfReadyBefore: "11:00", nightAfterMode: "if_ready_after", nightAfterIfReadyAfter: "15:00", hotelCentsAnaPaula: 400_000, hotelCentsTeam: 250_000 };
const extras: PricingExtra[] = [
  { id: "jose", nameEs: "Viáticos asistente José", option: "ana_paula", appliesWhen: "requires_travel", pricing: "fixed", amountCents: 350_000, optional: false, active: true, sort: 1, section: "travel" },
  { id: "bag", nameEs: "Maleta documentada", option: "ana_paula", appliesWhen: "needs_flight", pricing: "fixed", amountCents: 80_000, optional: false, active: true, sort: 2, section: "travel" },
  { id: "meals", nameEs: "Alimentos", option: "ana_paula", appliesWhen: "has_hotel", pricing: "per_night", amountCents: 60_000, optional: false, active: true, sort: 3, section: "travel" },
  { id: "off", nameEs: "Inactivo", option: "any", appliesWhen: "always", pricing: "fixed", amountCents: 1, optional: false, active: false, sort: 4, section: "extras" },
];
const inq = (o: Partial<PricingInquiry> = {}): PricingInquiry => ({ option: "ana_paula", weddingDate: "2027-05-15", destinationId: "gdl", readyByTime: "14:00", extraSocials: 0, hairInterest: "no", ...o });
const settings: PricingSettings = {};
const build = (o: Partial<PricingInquiry>, dest = gdl as typeof gdl | null, hotel: PricingHotelRule | null = null, pkg: PricingPackage | null = pkgAP) =>
  buildQuoteDraft({ inquiry: inq(o), pkg, destination: dest, seasons: [high, low], travelRates: rates, hotelRule: hotel, extras, settings });

describe("rule 1: fixed line order", () => {
  it("package, socials, hair, travel, hotel, extras, discount", () => {
    const d = build({ destinationId: "mid", readyByTime: "09:00", extraSocials: 2, hairInterest: "yes", option: "ana_paula" }, merida, hotelMid);
    expect(d.lines.map((l) => l.kind)).toEqual(["package", "socials", "hair", "travel", "hotel", "travel_expense", "travel_expense", "travel_expense"]);
    expect(sortLines([{ kind: "discount" }, { kind: "package" }, { kind: "extra" }, { kind: "travel_expense" }] as { kind: LineKind }[]).map((l) => l.kind)).toEqual(["package", "travel_expense", "extra", "discount"]);
  });
});

describe("package and socials", () => {
  it("uses the package for the chosen option", () => {
    expect(build({ option: "team" }, gdl, null, pkgTeam).lines[0]).toMatchObject({ kind: "package", unitCents: 1_000_000, qty: 1 });
  });
  it("adds extra socials at the package price", () => {
    expect(build({ extraSocials: 3 }).lines[1]).toMatchObject({ kind: "socials", qty: 3, unitCents: 250_000 });
  });
  it("flags a missing package", () => {
    expect(build({}, gdl, null, null).flags).toContain("no_package");
  });
});

describe("price per artist", () => {
  const carla: PricingArtist = { id: "carla", name: "Carla", priceCents: 1_500_000, socialPriceCents: 200_000, includedSocials: 2 };
  const buildWith = (artist: PricingArtist | null, o: Partial<PricingInquiry> = {}) =>
    buildQuoteDraft({ inquiry: inq({ option: "team", ...o }), pkg: pkgTeam, artist, destination: gdl, seasons: [], travelRates: [], hotelRule: null, extras: [], settings });
  it("the bride's artist has her own price, names the package line and earns it", () => {
    const d = buildWith(carla, { extraSocials: 5 });
    expect(d.lines[0]).toMatchObject({ kind: "package", labelEs: "Paquete Equipo con Carla (incluye 2 sociales)", unitCents: 1_500_000, sourceRuleId: "artist:carla", artistId: "carla" });
    // nobody chosen for the additional socials yet: the package's price per social, no artist
    expect(d.lines[1]).toMatchObject({ kind: "socials", qty: 5, unitCents: 150_000, artistId: null });
  });
  it("an artist without her own prices uses her tier's package", () => {
    const d = buildWith({ ...carla, priceCents: null, socialPriceCents: null, includedSocials: null }, { extraSocials: 6 });
    expect(d.lines[0]).toMatchObject({ labelEs: "Paquete Equipo con Carla", unitCents: 1_000_000 });
    expect(d.lines[1]).toMatchObject({ qty: 6, unitCents: 150_000 });
  });
  it("no artist yet: the package price and its included socials", () => {
    expect(buildWith(null).lines[0]).toMatchObject({ labelEs: "Paquete Equipo", unitCents: 1_000_000, artistId: null });
    expect(bridalPrices({ ...pkgTeam, includedSocials: 1 }, null)).toEqual({ basePriceCents: 1_000_000, includedSocials: 1 });
    expect(buildQuoteDraft({ inquiry: inq({ option: "team" }), pkg: { ...pkgTeam, includedSocials: 1 }, destination: gdl, seasons: [], travelRates: [], hotelRule: null, extras: [], settings, locale: "en" }).lines[0].labelEs)
      .toBe("Paquete Equipo (includes 1 guest makeup)");
  });
  it("hair for the guests who want it", () => {
    const d = buildQuoteDraft({ inquiry: inq({ option: "team", hairInterest: "yes", extraSocials: 5, hairSocials: 7 }), pkg: pkgTeam, artist: carla, destination: gdl, seasons: [], travelRates: [], hotelRule: null, extras: [], settings });
    expect(d.lines.filter((l) => l.kind === "hair").map((l) => l.qty)).toEqual([1, 7]);
  });
  it("what the package includes goes under the package line: the artist's own text, else the package's", () => {
    const pkg = { ...pkgTeam, includesEs: "Maquillaje, prueba y pestañas.", includesEn: "Makeup, trial and lashes." };
    const build = (artist: PricingArtist | null, locale: "es" | "en" = "es") =>
      buildQuoteDraft({ inquiry: inq({ option: "team", extraSocials: 5 }), pkg, artist, destination: gdl, seasons: [], travelRates: [], hotelRule: null, extras: [], settings, locale });
    const own = { ...carla, includesEs: "Maquillaje, prueba, pestañas y retoque en la fiesta.", includesEn: "Makeup, trial, lashes and touch-ups at the party." };
    expect(build(own).lines[0].description).toBe("Maquillaje, prueba, pestañas y retoque en la fiesta.");
    expect(build(own, "en").lines[0].description).toBe("Makeup, trial, lashes and touch-ups at the party.");
    // her own Spanish text wins over the package's English (it may describe a different service)
    expect(build({ ...own, includesEn: null }, "en").lines[0].description).toBe("Maquillaje, prueba, pestañas y retoque en la fiesta.");
    expect(build(carla).lines[0].description).toBe("Maquillaje, prueba y pestañas.");
    expect(build(null, "en").lines[0].description).toBe("Makeup, trial and lashes.");
    expect(build({ ...carla, includesEs: "  " }).lines[0].description).toBe("Maquillaje, prueba y pestañas.");
    expect(buildWith(carla).lines[0].description).toBeNull();
    expect(build(own).lines[1].description ?? null).toBeNull(); // only the package line
    expect(bridalIncludes(pkg, own, "es")).toBe(own.includesEs);
  });
  it("the socials and hair lines name the artists who do them and carry their ids", () => {
    const team = { socials: [{ id: "dan", name: "Daniela", socials: 6, socialPriceCents: 140_000 }, { id: "fer", name: "Fernanda", socials: 5, socialPriceCents: null }], hair: [{ id: "hec", name: "Héctor" }] };
    const d = buildQuoteDraft({ inquiry: inq({ option: "team", hairInterest: "yes", extraSocials: 11, hairSocials: 2 }), pkg: pkgTeam, artist: carla, team, destination: gdl, seasons: [], travelRates: [], hotelRule: null, extras: [], settings });
    expect(d.lines.map((l) => [l.labelEs, l.artistId])).toEqual([
      ["Paquete Equipo con Carla (incluye 2 sociales)", "carla"],
      ["Maquillaje social adicional con Daniela", "dan"],
      ["Maquillaje social adicional con Fernanda", "fer"],
      ["Peinado novia con Héctor", "hec"],
      ["Peinado social con Héctor", "hec"],
    ]);
    const en = buildQuoteDraft({ inquiry: inq({ option: "team", hairInterest: "unsure", extraSocials: 5 }), pkg: pkgTeam, artist: carla, team: { socials: [{ id: "gab", name: "Gabriela", socials: 5, socialPriceCents: null }], hair: [{ id: "itz", name: "Itzel" }] }, destination: gdl, seasons: [], travelRates: [], hotelRule: null, extras: [], settings, locale: "en" });
    expect(en.lines.map((l) => l.labelEs)).toEqual(["Paquete Equipo with Carla (includes 2 guest makeups)", "Additional guest makeup with Gabriela", "Bridal hair with Itzel"]);
    // nobody picked yet: the plain labels
    expect(buildWith(carla, { extraSocials: 5 }).lines[1].labelEs).toBe("Maquillaje social adicional");
  });
  it("Ana Paula's level is its own price tier; everyone else is the team tier", () => {
    expect([tierFor("ana_paula"), tierFor("senior"), tierFor("team"), tierFor(null)]).toEqual(["ana_paula", "team", "team", "team"]);
  });
});

describe("rule 5: hair", () => {
  it("yes → included", () => {
    expect(build({ hairInterest: "yes" }).lines.find((l) => l.kind === "hair")).toMatchObject({ optional: false, selected: true, unitCents: 300_000 });
  });
  it("not sure → optional line the bride can toggle", () => {
    expect(build({ hairInterest: "unsure" }).lines.find((l) => l.kind === "hair")).toMatchObject({ optional: true, selected: false });
  });
  it("no → no hair line", () => {
    expect(build({ hairInterest: "no" }).lines.some((l) => l.kind === "hair")).toBe(false);
  });
  it("hair for the guests the bride says want it", () => {
    const d = buildQuoteDraft({ inquiry: inq({ hairInterest: "yes", extraSocials: 2, hairSocials: 2 }), pkg: pkgAP, destination: gdl, seasons: [], travelRates: [], hotelRule: null, extras: [], settings });
    expect(d.lines.filter((l) => l.kind === "hair").map((l) => [l.qty, l.unitCents])).toEqual([[1, 300_000], [2, 150_000]]);
    expect(build({ hairInterest: "yes" }).lines.filter((l) => l.kind === "hair")).toHaveLength(1);
  });
});

describe("rule 2: travel fee", () => {
  it("no travel line for the home city", () => {
    expect(build({}).lines.some((l) => l.kind === "travel")).toBe(false);
  });
  it("destination × option (any season)", () => {
    expect(build({ destinationId: "teq", option: "team" }, tequila, null, pkgTeam).lines.find((l) => l.kind === "travel")).toMatchObject({ unitCents: 300_000 });
  });
  it("season-specific rate wins over the any-season rate", () => {
    expect(build({ destinationId: "mid", weddingDate: "2027-12-20" }, merida).lines.find((l) => l.kind === "travel")?.unitCents).toBe(1_500_000);
    expect(build({ destinationId: "mid", weddingDate: "2027-08-20" }, merida).lines.find((l) => l.kind === "travel")?.unitCents).toBe(1_200_000);
  });
  it("unknown destination → flagged to price manually", () => {
    const d = build({ destinationId: null, destinationOther: "Tulum" }, null);
    expect(d.flags).toContain("travel_manual");
    expect(d.lines.find((l) => l.kind === "travel")).toMatchObject({ unitCents: 0, labelEs: "Traslado a Tulum (por cotizar)" });
  });
  it("known destination without a rate → flagged", () => {
    expect(build({ destinationId: "mid", option: "team" }, merida, null, pkgTeam).flags).toContain("travel_manual");
  });
});

describe("rule 3: hotel nights", () => {
  it("night before when ready earlier than the threshold", () => {
    expect(hotelNights(hotelMid, "09:00")).toMatchObject({ before: true, after: false });
    expect(hotelNights(hotelMid, "12:00")).toMatchObject({ before: false, after: false });
  });
  it("night after when ready later than the threshold", () => {
    expect(hotelNights(hotelMid, "17:00")).toMatchObject({ before: false, after: true });
  });
  it("always / never modes", () => {
    expect(hotelNights({ ...hotelMid, nightBeforeIfReadyBefore: null, nightAfterMode: "always" }, "12:00")).toMatchObject({ before: false, after: true });
    expect(hotelNights(null, "05:00")).toMatchObject({ before: false, after: false });
  });
  it("unknown ready time is flagged", () => {
    expect(build({ destinationId: "mid", readyByTime: null }, merida, hotelMid).flags).toContain("ready_time_unknown");
  });
  it("hotel line uses the option's nightly rate × nights", () => {
    const d = build({ destinationId: "mid", readyByTime: "08:00" }, merida, { ...hotelMid, nightAfterMode: "always" });
    expect(d.lines.find((l) => l.kind === "hotel")).toMatchObject({ qty: 2, unitCents: 400_000 });
    expect(d.nights).toEqual({ before: true, after: true });
  });
});

describe("rule 4: Ana Paula extras", () => {
  it("added only for Ana Paula when the destination needs travel", () => {
    const ap = build({ destinationId: "teq" }, tequila);
    expect(ap.lines.filter((l) => l.kind === "travel_expense").map((l) => l.labelEs)).toEqual(["Viáticos asistente José"]);
    const team = build({ destinationId: "teq", option: "team" }, tequila, null, pkgTeam);
    expect(team.lines.some((l) => l.kind === "travel_expense")).toBe(false);
    expect(build({}).lines.some((l) => l.kind === "travel_expense")).toBe(false);
  });
  it("flight extras and per-night extras", () => {
    const d = build({ destinationId: "mid", readyByTime: "09:00" }, merida, hotelMid);
    expect(d.lines.filter((l) => l.kind === "travel_expense").map((l) => [l.labelEs, l.qty])).toEqual([
      ["Viáticos asistente José", 1],
      ["Maleta documentada", 1],
      ["Alimentos", 1],
    ]);
  });
});

describe("seasons", () => {
  it("handles ranges that wrap the year end and priority", () => {
    expect(seasonForDate("2027-01-10", [high, low])?.id).toBe("high");
    expect(seasonForDate("2027-02-10", [high, low])?.id).toBe("low");
    expect(seasonForDate("2027-02-10", [high])).toBeNull();
  });
});

describe("totals", () => {
  it("optional lines count only when selected; discounts subtract", () => {
    const t = quoteTotals([
      { kind: "package", qty: 1, unitCents: 1000, optional: false, selected: true },
      { kind: "hair", qty: 1, unitCents: 300, optional: true, selected: false },
      { kind: "hair", qty: 2, unitCents: 100, optional: true, selected: true },
      { kind: "discount", qty: 1, unitCents: -150, optional: false, selected: true },
    ]);
    expect(t).toEqual({ subtotalCents: 1200, discountCents: 150, totalCents: 1050 });
  });
});

describe("English quotes", () => {
  it("writes line labels in English and uses English names when written", () => {
    const d = buildQuoteDraft({
      inquiry: inq({ destinationId: "mid", readyByTime: "10:00", extraSocials: 2, hairInterest: "yes", hairSocials: 2 }),
      pkg: { ...pkgAP, nameEn: "Ana Paula package" }, destination: merida, seasons: [high, low], travelRates: rates, hotelRule: hotelMid,
      extras: extras.map((x) => (x.id === "bag" ? { ...x, nameEn: "Checked bag" } : x)), settings, locale: "en",
    });
    const labels = d.lines.map((l) => l.labelEs);
    expect(labels).toContain("Ana Paula package");
    expect(labels).toContain("Additional guest makeup");
    expect(labels).toContain("Bridal hair");
    expect(labels).toContain("Guest hair");
    expect(labels).toContain("Travel to Mérida");
    expect(labels).toContain("Hotel (night before)");
    expect(labels).toContain("Checked bag");
    expect(labels).toContain("Viáticos asistente José"); // no English name written → Spanish
  });
  it("marks an unknown destination as to be quoted in English", () => {
    const d = build({ destinationId: null, destinationOther: "Valle de Bravo" }, null);
    expect(d.lines.find((l) => l.kind === "travel")?.labelEs).toBe("Traslado a Valle de Bravo (por cotizar)");
    const e = buildQuoteDraft({ inquiry: inq({ destinationId: null, destinationOther: "Valle de Bravo" }), pkg: pkgAP, destination: null, seasons: [], travelRates: [], hotelRule: null, extras: [], settings, locale: "en" });
    expect(e.lines.find((l) => l.kind === "travel")?.labelEs).toBe("Travel to Valle de Bravo (to be quoted)");
  });
});

describe("quote sections", () => {
  it("an extra goes to the section set in Ajustes: travel expenses or other extras", () => {
    const lash: PricingExtra = { id: "lash", nameEs: "Pestañas de visón", option: "any", appliesWhen: "always", pricing: "fixed", amountCents: 50_000, optional: true, active: true, sort: 5, section: "extras" };
    const d = buildQuoteDraft({ inquiry: inq({ destinationId: "teq" }), pkg: pkgAP, destination: tequila, seasons: [high, low], travelRates: rates, hotelRule: null, extras: [...extras, lash], settings });
    expect(d.lines.map((l) => [l.kind, l.labelEs])).toContainEqual(["travel_expense", "Viáticos asistente José"]);
    expect(d.lines.map((l) => [l.kind, l.labelEs])).toContainEqual(["extra", "Pestañas de visón"]);
  });
  it("maps every line kind to a section", () => {
    expect((["package", "socials", "hair"] as LineKind[]).map(sectionOf)).toEqual(["services", "services", "services"]);
    expect((["travel", "hotel", "travel_expense"] as LineKind[]).map(sectionOf)).toEqual(["travel", "travel", "travel"]);
    expect((["extra", "other"] as LineKind[]).map(sectionOf)).toEqual(["extras", "extras"]);
    expect(sectionOf("discount")).toBe("discounts");
  });
  it("groups lines in section order with a subtotal of the lines that count", () => {
    const l = (kind: LineKind, qty: number, unitCents: number, optional = false, selected = true) => ({ kind, qty, unitCents, optional, selected });
    const lines = [l("travel_expense", 1, 350_000), l("package", 1, 2_000_000), l("discount", 1, -100_000), l("travel", 1, 500_000), l("hair", 1, 300_000, true, false), l("hotel", 2, 400_000), l("other", 1, 10_000)];
    const s = quoteSections(lines);
    expect(s.map((x) => [x.section, x.lines.map((y) => y.kind), x.subtotalCents])).toEqual([
      ["services", ["package", "hair"], 2_000_000],
      ["travel", ["travel_expense", "travel", "hotel"], 1_650_000],
      ["extras", ["other"], 10_000],
      ["discounts", ["discount"], -100_000],
    ]);
    // a caller can count optional lines by what the bride ticked on the page
    expect(quoteSections(lines, (x) => !x.optional || x.kind === "hair")[0].subtotalCents).toBe(2_300_000);
    expect(quoteSections([l("package", 1, 1)]).map((x) => x.section)).toEqual(["services"]);
  });
});

describe("price by where the bride gets ready", () => {
  const studio = { id: "std", name: "Estudio", requiresTravel: false, needsFlight: false, atStudio: true };
  const team: PricingPackage = { ...pkgTeam, basePriceCents: 1_750_000, studioPriceCents: 1_050_000, travelPriceCents: 2_300_000, includedSocials: 4 };
  const georgina: PricingArtist = { id: "geo", name: "Georgina", priceCents: 1_600_000, studioPriceCents: 900_000, travelPriceCents: 2_100_000, socialPriceCents: 100_000, includedSocials: null };
  const at = (dest: typeof gdl | typeof studio | null, artist: PricingArtist | null = null, o: Partial<PricingInquiry> = {}, s: PricingSettings = settings) =>
    buildQuoteDraft({ inquiry: inq({ option: "team", destinationId: dest?.id ?? null, ...o }), pkg: team, artist, destination: dest, seasons: [], travelRates: [], hotelRule: null, extras: [], settings: s });
  it("the studio, another city, or the home city", () => {
    expect(locationOf(studio)).toBe("studio");
    expect(locationOf(tequila)).toBe("travel");
    expect(locationOf(gdl)).toBe("local");
    expect(locationOf(null, "Tulum")).toBe("travel");
    expect(locationOf(null, " ")).toBe("local");
    expect(locationOf(null)).toBe("local");
  });
  it("the package's price for the place; in the studio no socials are included", () => {
    expect(at(studio).lines[0]).toMatchObject({ labelEs: "Paquete Equipo (en el estudio)", unitCents: 1_050_000 });
    expect(at(gdl).lines[0]).toMatchObject({ labelEs: "Paquete Equipo (incluye 4 sociales)", unitCents: 1_750_000 });
    expect(at(tequila as typeof gdl).lines[0]).toMatchObject({ unitCents: 2_300_000 });
    expect(bridalPrices(team, null, "studio")).toEqual({ basePriceCents: 1_050_000, includedSocials: 0 });
  });
  it("the artist's own price for the place, else her home-city price, else the package's", () => {
    expect(["studio", "local", "travel"].map((l) => bridalPrices(team, georgina, l as "studio").basePriceCents)).toEqual([900_000, 1_600_000, 2_100_000]);
    const onlyLocal = { ...georgina, studioPriceCents: null, travelPriceCents: null };
    expect(bridalPrices(team, onlyLocal, "studio").basePriceCents).toBe(1_600_000);
    const none = { ...georgina, priceCents: null, studioPriceCents: null, travelPriceCents: null };
    expect(bridalPrices(team, none, "travel").basePriceCents).toBe(2_300_000);
    expect(bridalPrices({ ...team, travelPriceCents: null }, none, "travel").basePriceCents).toBe(1_750_000);
  });
  it("in the studio the package line says what it includes and no additional socials are quoted", () => {
    const d = at(studio, georgina, { extraSocials: 5 }, { studioIncludesEs: "Prueba y maquillaje de novia.", studioIncludesEn: "Trial and bridal makeup." });
    expect(d.lines.map((l) => [l.kind, l.labelEs, l.description])).toEqual([["package", "Paquete Equipo con Georgina (en el estudio)", "Prueba y maquillaje de novia."]]);
  });
});

describe("additional socials at a wedding", () => {
  it("the price per social of the artist doing them plus the wedding surcharge", () => {
    expect(weddingSocialPrice(140_000, 20)).toBe(168_000);
    expect(weddingSocialPrice(100_000, 30)).toBe(130_000);
    expect(weddingSocialPrice(33_333, 20)).toBe(40_000); // 39_999.6
    expect(weddingSocialPrice(100_000)).toBe(100_000);
    const team = { socials: [{ id: "reg", name: "Regina", socials: 5, socialPriceCents: 140_000 }, { id: "isa", name: "Isabella", socials: 6, socialPriceCents: 100_000 }, { id: "nob", name: "Nadie", socials: 0, socialPriceCents: 1 }], hair: [] };
    const d = buildQuoteDraft({ inquiry: inq({ option: "team", extraSocials: 11 }), pkg: pkgTeam, team, destination: gdl, seasons: [], travelRates: [], hotelRule: null, extras: [], settings: { extraSocialMarkupPct: 20 } });
    expect(d.lines.filter((l) => l.kind === "socials").map((l) => [l.qty, l.unitCents, l.artistId])).toEqual([[5, 168_000, "reg"], [6, 120_000, "isa"]]);
    // nobody chosen yet: the package's price per social plus the surcharge
    expect(build({ extraSocials: 5 }, gdl).lines[1].unitCents).toBe(250_000);
    expect(buildQuoteDraft({ inquiry: inq({ extraSocials: 5 }), pkg: pkgAP, destination: gdl, seasons: [], travelRates: [], hotelRule: null, extras: [], settings: { extraSocialMarkupPct: 20 } }).lines[1].unitCents).toBe(300_000);
  });
});

describe("bridal hair package", () => {
  const pkg: PricingPackage = { ...pkgTeam, hairBridePriceCents: 1_040_000, hairSocialPriceCents: 120_000, hairIncludedSocials: 4, hairIncludesEs: "Prueba, novia y 4 socials.", hairIncludesEn: "Trial, bride and 4 guests." };
  const s: PricingSettings = { hairRule: { leadMax: 7, helper: { min: 5, max: 7 } } };
  const hair = (hairSocials: number, team = [{ id: "nay", name: "Nayelli" }, { id: "adr", name: "Adriana" }], locale: "es" | "en" = "es") =>
    buildQuoteDraft({ inquiry: inq({ option: "team", hairInterest: "yes", hairSocials }), pkg, team: { socials: [], hair: team }, destination: gdl, seasons: [], travelRates: [], hotelRule: null, extras: [], settings: s, locale })
      .lines.filter((l) => l.kind === "hair").map((l) => [l.labelEs, l.qty, l.unitCents, l.artistId]);
  it("the package includes the bride and 4 socials, with what it includes under the line", () => {
    expect(hair(3)).toEqual([["Peinado novia con Nayelli (incluye 4 sociales)", 1, 1_040_000, "nay"]]);
    const line = buildQuoteDraft({ inquiry: inq({ option: "team", hairInterest: "yes" }), pkg, destination: gdl, seasons: [], travelRates: [], hotelRule: null, extras: [], settings: s, locale: "en" }).lines.find((l) => l.kind === "hair");
    expect(line).toMatchObject({ labelEs: "Bridal hair (includes 4 guests)", description: "Trial, bride and 4 guests.", artistId: null });
  });
  it("up to 3 more with the bride's hairstylist", () => {
    expect(hair(7)).toEqual([["Peinado novia con Nayelli (incluye 4 sociales)", 1, 1_040_000, "nay"], ["Peinado social con Nayelli", 3, 120_000, "nay"]]);
  });
  it("beyond that, an additional hairstylist does all the extra ones", () => {
    expect(hair(9)).toEqual([["Peinado novia con Nayelli (incluye 4 sociales)", 1, 1_040_000, "nay"], ["Peinado social con Adriana", 5, 120_000, "adr"]]);
    expect(hair(9, [{ id: "nay", name: "Nayelli" }]).at(-1)).toEqual(["Peinado social", 5, 120_000, null]);
  });
  const hairFor = (hairFor: "both" | "bride" | "guests", hairSocials: number, team = [{ id: "nay", name: "Nayelli" }, { id: "adr", name: "Adriana" }]) =>
    buildQuoteDraft({ inquiry: inq({ option: "team", hairInterest: "yes", hairSocials, hairFor }), pkg, team: { socials: [], hair: team }, destination: gdl, seasons: [], travelRates: [], hotelRule: null, extras: [], settings: s });
  it("bride + guests is the package and the guests beyond it", () => {
    expect(hairFor("both", 7).lines.filter((l) => l.kind === "hair").map((l) => [l.qty, l.unitCents])).toEqual([[1, 1_040_000], [3, 120_000]]);
  });
  it("bride only: just the bridal hair package, whatever the number of guests says", () => {
    const d = hairFor("bride", 5);
    expect(d.lines.filter((l) => l.kind === "hair").map((l) => [l.labelEs, l.qty, l.unitCents])).toEqual([["Peinado novia con Nayelli (incluye 4 sociales)", 1, 1_040_000]]);
    expect(d.flags).not.toContain("hair_manual");
  });
  it("guests only: no bridal package, guest lines at 0 for staff to price by hand", () => {
    const d = hairFor("guests", 5);
    expect(d.lines.filter((l) => l.kind === "hair").map((l) => [l.labelEs, l.qty, l.unitCents, l.artistId])).toEqual([["Peinado social con Nayelli", 5, 0, "nay"]]);
    expect(d.flags).toContain("hair_manual");
  });
  it("guests only: the main hairstylist does up to her maximum, then another one does the rest", () => {
    expect(hairFor("guests", 7).lines.filter((l) => l.kind === "hair").map((l) => [l.qty, l.artistId])).toEqual([[7, "nay"]]);
    expect(hairFor("guests", 12).lines.filter((l) => l.kind === "hair").map((l) => [l.qty, l.artistId])).toEqual([[6, "nay"], [6, "adr"]]);
  });
  it("guests only with no guests: no hair line", () => {
    expect(hairFor("guests", 0).lines.some((l) => l.kind === "hair")).toBe(false);
  });
});

describe("quote text in both languages", () => {
  const pkg: PricingPackage = { ...pkgAP, nameEn: "Ana Paula package", includesEs: "Prueba y maquillaje", includesEn: "Trial and makeup", hairIncludesEs: "Peinado y prueba", hairIncludesEn: "Hair and trial" };
  const both = () => buildQuoteDraftBoth({
    inquiry: inq({ destinationId: "mid", readyByTime: "10:00", hairInterest: "yes", extraSocials: 2, hairSocials: 2 }), pkg, destination: merida, seasons: [high, low], travelRates: rates, hotelRule: hotelMid,
    extras: extras.map((x) => (x.id === "bag" ? { ...x, nameEn: "Checked bag" } : x)), settings,
  });

  it("gives every line its Spanish and English text, with the same amounts as either language alone", () => {
    const d = both();
    const es = buildQuoteDraft({ inquiry: inq({ destinationId: "mid", readyByTime: "10:00", hairInterest: "yes", extraSocials: 2, hairSocials: 2 }), pkg, destination: merida, seasons: [high, low], travelRates: rates, hotelRule: hotelMid, extras: extras.map((x) => (x.id === "bag" ? { ...x, nameEn: "Checked bag" } : x)), settings });
    expect(d.lines.map(({ labelEn: _l, descriptionEn: _d, ...l }) => l)).toEqual(es.lines);
    const pkgLine = d.lines.find((l) => l.kind === "package")!;
    expect(pkgLine).toMatchObject({ labelEs: "Paquete Ana Paula", labelEn: "Ana Paula package", description: "Prueba y maquillaje", descriptionEn: "Trial and makeup" });
    expect(d.lines.find((l) => l.sourceRuleId === "extra:bag")).toMatchObject({ labelEs: "Maleta documentada", labelEn: "Checked bag" });
    expect(d.lines.find((l) => l.kind === "hotel")!.labelEn).toMatch(/night/i);
  });

  it("leaves English empty where Ajustes has no English text (shown as missing, not as Spanish)", () => {
    const d = both();
    // the assistant's travel expenses have no English name: no English text rather than the Spanish one
    expect(d.lines.find((l) => l.sourceRuleId === "extra:jose")).toMatchObject({ labelEs: "Viáticos asistente José", labelEn: null });
  });
});
