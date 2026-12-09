import { describe, it, expect } from "vitest";
import type { LineKind } from "@/db/schema";
import { quoteSections, sectionOf } from "@/lib/pricing/sections";
import { bridalIncludes, bridalPrices, tierFor, buildQuoteDraft, hotelNights, quoteTotals, seasonForDate, sortLines, type PricingArtist, type PricingExtra, type PricingHotelRule, type PricingInquiry, type PricingPackage } from "@/lib/pricing/quote";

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
const settings = { hairIncludesSocials: false };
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
  it("the bride's artist has her own price and names the package line", () => {
    const d = buildWith(carla, { extraSocials: 5 });
    expect(d.lines[0]).toMatchObject({ kind: "package", labelEs: "Paquete Equipo con Carla (incluye 2 socials)", unitCents: 1_500_000, sourceRuleId: "artist:carla" });
    expect(d.lines[1]).toMatchObject({ kind: "socials", qty: 5, unitCents: 200_000 });
  });
  it("an artist without her own prices uses her tier's package", () => {
    const d = buildWith({ ...carla, priceCents: null, socialPriceCents: null, includedSocials: null }, { extraSocials: 6 });
    expect(d.lines[0]).toMatchObject({ labelEs: "Paquete Equipo con Carla", unitCents: 1_000_000 });
    expect(d.lines[1]).toMatchObject({ qty: 6, unitCents: 150_000 });
  });
  it("no artist yet: the package price and its included socials", () => {
    expect(buildWith(null).lines[0]).toMatchObject({ labelEs: "Paquete Equipo", unitCents: 1_000_000 });
    expect(bridalPrices({ ...pkgTeam, includedSocials: 1 }, null)).toEqual({ basePriceCents: 1_000_000, extraSocialPriceCents: 150_000, includedSocials: 1 });
    expect(buildQuoteDraft({ inquiry: inq({ option: "team" }), pkg: { ...pkgTeam, includedSocials: 1 }, destination: gdl, seasons: [], travelRates: [], hotelRule: null, extras: [], settings, locale: "en" }).lines[0].labelEs)
      .toBe("Paquete Equipo (includes 1 guest makeup)");
  });
  it("hair for socials counts the included and the additional socials", () => {
    const d = buildQuoteDraft({ inquiry: inq({ option: "team", hairInterest: "yes", extraSocials: 5 }), pkg: pkgTeam, artist: carla, destination: gdl, seasons: [], travelRates: [], hotelRule: null, extras: [], settings: { hairIncludesSocials: true } });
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
  it("the socials and hair lines name the artists who do them", () => {
    const team = { socials: ["Daniela", "Fernanda"], hair: "Héctor" };
    const d = buildQuoteDraft({ inquiry: inq({ option: "team", hairInterest: "yes", extraSocials: 10 }), pkg: pkgTeam, artist: carla, team, destination: gdl, seasons: [], travelRates: [], hotelRule: null, extras: [], settings: { hairIncludesSocials: true } });
    expect(d.lines.map((l) => l.labelEs)).toEqual([
      "Paquete Equipo con Carla (incluye 2 socials)",
      "Maquillaje social adicional con Daniela y Fernanda",
      "Peinado novia con Héctor",
      "Peinado social con Héctor",
    ]);
    const en = buildQuoteDraft({ inquiry: inq({ option: "team", hairInterest: "unsure", extraSocials: 15 }), pkg: pkgTeam, artist: carla, team: { socials: ["Daniela", "Fernanda", "Gabriela"], hair: "Itzel" }, destination: gdl, seasons: [], travelRates: [], hotelRule: null, extras: [], settings, locale: "en" });
    expect(en.lines.map((l) => l.labelEs)).toEqual(["Paquete Equipo with Carla (includes 2 guest makeups)", "Additional guest makeup with Daniela, Fernanda, and Gabriela", "Bridal hair with Itzel"]);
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
  it("hair for socials when the setting is on", () => {
    const d = buildQuoteDraft({ inquiry: inq({ hairInterest: "yes", extraSocials: 2 }), pkg: pkgAP, destination: gdl, seasons: [], travelRates: [], hotelRule: null, extras: [], settings: { hairIncludesSocials: true } });
    expect(d.lines.filter((l) => l.kind === "hair").map((l) => [l.qty, l.unitCents])).toEqual([[1, 300_000], [2, 150_000]]);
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
      inquiry: inq({ destinationId: "mid", readyByTime: "10:00", extraSocials: 2, hairInterest: "yes" }),
      pkg: { ...pkgAP, nameEn: "Ana Paula package" }, destination: merida, seasons: [high, low], travelRates: rates, hotelRule: hotelMid,
      extras: extras.map((x) => (x.id === "bag" ? { ...x, nameEn: "Checked bag" } : x)), settings: { hairIncludesSocials: true }, locale: "en",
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
