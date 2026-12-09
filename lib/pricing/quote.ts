/**
 * Quote engine: builds a draft quote from a bridal inquiry and the pricing
 * tables. Pure functions; every rule here has a test in tests/unit/pricing.test.ts.
 *
 * Line order: package, extra socials, hair, travel, hotel, travel expenses, extras, discounts
 * (grouped for display by lib/pricing/sections.ts).
 */
import type { ArtistLevel, LineKind, Option } from "@/db/schema";
import { timeToMinutes } from "../time";
import { messages, fmt } from "@/messages/public";
import { pick, type Locale } from "../i18n";

export type PricingPackage = {
  option: Option; nameEs: string; nameEn?: string | null; basePriceCents: number; includesEs?: string | null; includesEn?: string | null;
  extraSocialPriceCents: number; hairBridePriceCents: number; hairSocialPriceCents: number; currency: string;
  /** socials included in the package price (default 0) */
  includedSocials?: number;
};
/** The bride's artist and her own bridal prices (artist_bridal); null prices fall back to her tier's package. */
export type PricingArtist = {
  id: string; name: string; priceCents: number | null; socialPriceCents: number | null; includedSocials: number | null;
  /** what her bridal service includes, shown under the package line; empty = the package's text */
  includesEs?: string | null; includesEn?: string | null;
};
export type PricingDestination = { id: string; name: string; requiresTravel: boolean; needsFlight: boolean };
export type PricingSeason = { id: string; name: string; ranges: { start: string; end: string }[]; priority: number };
export type PricingTravelRate = { destinationId: string; option: Option; seasonId: string | null; feeCents: number };
export type PricingHotelRule = {
  destinationId: string;
  nightBeforeIfReadyBefore: string | null;
  nightAfterMode: "never" | "always" | "if_ready_after";
  nightAfterIfReadyAfter: string | null;
  hotelCentsAnaPaula: number; hotelCentsTeam: number;
};
export type PricingExtra = {
  id: string; nameEs: string; nameEn?: string | null; option: Option | "any";
  appliesWhen: "always" | "requires_travel" | "needs_flight" | "has_hotel";
  pricing: "fixed" | "per_night" | "per_social"; amountCents: number; optional: boolean; active: boolean; sort: number;
  /** quote section; missing = travel fees */
  section?: "travel" | "extras";
};
export type PricingInquiry = {
  /** price tier of the bride's artist (lib/pricing/bridal-artist.ts tierFor) */
  option: Option; weddingDate: string; destinationId: string | null; destinationOther?: string | null;
  readyByTime: string | null;
  /** socials beyond those the package includes */
  extraSocials: number;
  hairInterest: "yes" | "unsure" | "no";
};
export type PricingSettings = { hairIncludesSocials: boolean };

export type DraftLine = {
  kind: LineKind; labelEs: string; qty: number; unitCents: number;
  optional: boolean; selected: boolean; sourceRuleId: string | null;
  /** lighter text under the label (what the package includes) */
  description: string | null;
};
export type QuoteFlag = "travel_manual" | "ready_time_unknown" | "no_package";

export type QuoteDraft = { lines: DraftLine[]; flags: QuoteFlag[]; nights: { before: boolean; after: boolean }; seasonId: string | null };

const KIND_ORDER: LineKind[] = ["package", "socials", "hair", "travel", "hotel", "travel_expense", "extra", "other", "discount"];

/** 'MM-DD' ranges, may wrap the year end (e.g. 12-01 → 01-15). */
export function seasonForDate(date: string, seasons: PricingSeason[]): PricingSeason | null {
  const md = date.slice(5);
  const hits = seasons.filter((s) =>
    s.ranges.some((r) => (r.start <= r.end ? md >= r.start && md <= r.end : md >= r.start || md <= r.end)),
  );
  return hits.sort((a, b) => b.priority - a.priority)[0] ?? null;
}

export function hotelNights(rule: PricingHotelRule | null, readyBy: string | null): { before: boolean; after: boolean; unknownReady: boolean } {
  if (!rule) return { before: false, after: false, unknownReady: false };
  let unknownReady = false;
  let before = false;
  if (rule.nightBeforeIfReadyBefore) {
    if (!readyBy) unknownReady = true;
    else before = timeToMinutes(readyBy) < timeToMinutes(rule.nightBeforeIfReadyBefore);
  }
  let after = false;
  if (rule.nightAfterMode === "always") after = true;
  if (rule.nightAfterMode === "if_ready_after" && rule.nightAfterIfReadyAfter) {
    if (!readyBy) unknownReady = true;
    else after = timeToMinutes(readyBy) > timeToMinutes(rule.nightAfterIfReadyAfter);
  }
  return { before, after, unknownReady };
}

/** Price tier of an artist: travel, hotel nights, extras and the deposit follow it. No artist yet = team. */
export const tierFor = (level: ArtistLevel | null | undefined): Option => (level === "ana_paula" ? "ana_paula" : "team");

/** Price of the bride with this artist: her own prices, else the package of her tier. */
export function bridalPrices(pkg: PricingPackage, artist: PricingArtist | null): { basePriceCents: number; extraSocialPriceCents: number; includedSocials: number } {
  return {
    basePriceCents: artist?.priceCents ?? pkg.basePriceCents,
    extraSocialPriceCents: artist?.socialPriceCents ?? pkg.extraSocialPriceCents,
    includedSocials: artist?.includedSocials ?? pkg.includedSocials ?? 0,
  };
}

/** "Daniela y Fernanda" / "Daniela, Fernanda, and Gabriela" */
export function listNames(names: string[], loc: Locale): string {
  return new Intl.ListFormat(loc === "en" ? "en" : "es", { style: "long", type: "conjunction" }).format(names);
}

/**
 * What the bride's service includes, in the quote's language: the artist's own text when she has one
 * (her Spanish text wins over the package's English, which may describe a different service), else the package's.
 */
export function bridalIncludes(pkg: Pick<PricingPackage, "includesEs" | "includesEn">, artist: PricingArtist | null, loc: Locale): string | null {
  const own = artist?.includesEs?.trim();
  if (own) return pick(loc, own, artist?.includesEn?.trim());
  const es = pkg.includesEs?.trim();
  return es ? pick(loc, es, pkg.includesEn?.trim()) : null;
}

export function buildQuoteDraft(p: {
  inquiry: PricingInquiry;
  pkg: PricingPackage | null;
  /** the bride's artist; null = not assigned (package prices) */
  artist?: PricingArtist | null;
  /** names of the artists for the additional socials and for hair, shown on their lines */
  team?: { socials: string[]; hair: string | null };
  destination: PricingDestination | null;
  seasons: PricingSeason[];
  travelRates: PricingTravelRate[];
  hotelRule: PricingHotelRule | null;
  extras: PricingExtra[];
  settings: PricingSettings;
  /** Language of the line labels (the client's language). Default Spanish. */
  locale?: Locale;
}): QuoteDraft {
  const { inquiry: q, pkg, destination: dest } = p;
  const loc = p.locale ?? "es";
  const L = messages(loc).lines;
  const lines: DraftLine[] = [];
  const flags: QuoteFlag[] = [];
  const add = (l: Omit<DraftLine, "optional" | "selected" | "sourceRuleId" | "description"> & Partial<DraftLine>) =>
    lines.push({ optional: false, selected: true, sourceRuleId: null, description: null, ...l });

  if (!pkg) flags.push("no_package");
  else {
    const artist = p.artist ?? null;
    const price = bridalPrices(pkg, artist);
    const src = artist ? `artist:${artist.id}` : `package:${pkg.option}`;
    let label = pick(loc, pkg.nameEs, pkg.nameEn);
    if (artist) label = fmt(L.withArtist, { package: label, artist: artist.name });
    if (price.includedSocials > 0) label = `${label} ${fmt(price.includedSocials === 1 ? L.includesSocial : L.includesSocials, { n: price.includedSocials })}`;
    add({ kind: "package", labelEs: label, description: bridalIncludes(pkg, artist, loc), qty: 1, unitCents: price.basePriceCents, sourceRuleId: src });
    // the artists doing the socials and hair are named on their lines (once staff picked them)
    const named = (label: string, names: string[]) => (names.length ? fmt(L.withArtist, { package: label, artist: listNames(names, loc) }) : label);
    const hairBy = p.team?.hair ? [p.team.hair] : [];
    if (q.extraSocials > 0) {
      add({ kind: "socials", labelEs: named(L.socials, p.team?.socials ?? []), qty: q.extraSocials, unitCents: price.extraSocialPriceCents, sourceRuleId: `${src}:socials` });
    }
    if (q.hairInterest !== "no") {
      const optional = q.hairInterest === "unsure";
      add({ kind: "hair", labelEs: named(L.hairBride, hairBy), qty: 1, unitCents: pkg.hairBridePriceCents, optional, selected: !optional, sourceRuleId: `package:${pkg.option}:hair_bride` });
      const socials = price.includedSocials + q.extraSocials;
      if (p.settings.hairIncludesSocials && socials > 0) {
        add({ kind: "hair", labelEs: named(L.hairSocial, hairBy), qty: socials, unitCents: pkg.hairSocialPriceCents, optional, selected: !optional, sourceRuleId: `package:${pkg.option}:hair_social` });
      }
    }
  }

  const season = seasonForDate(q.weddingDate, p.seasons);
  let nights = { before: false, after: false };

  if (!dest) {
    if (q.destinationOther) {
      flags.push("travel_manual");
      add({ kind: "travel", labelEs: `${fmt(L.travelTo, { place: q.destinationOther })} ${L.toBeQuoted}`, qty: 1, unitCents: 0, sourceRuleId: "travel:manual" });
    }
  } else {
    if (dest.requiresTravel) {
      const rate =
        p.travelRates.find((r) => r.destinationId === dest.id && r.option === q.option && season && r.seasonId === season.id) ??
        p.travelRates.find((r) => r.destinationId === dest.id && r.option === q.option && r.seasonId === null);
      if (rate) add({ kind: "travel", labelEs: fmt(L.travelTo, { place: dest.name }), qty: 1, unitCents: rate.feeCents, sourceRuleId: `travel:${dest.id}:${q.option}:${rate.seasonId ?? "any"}` });
      else {
        flags.push("travel_manual");
        add({ kind: "travel", labelEs: `${fmt(L.travelTo, { place: dest.name })} ${L.toBeQuoted}`, qty: 1, unitCents: 0, sourceRuleId: "travel:manual" });
      }
    }
    const h = hotelNights(p.hotelRule, q.readyByTime);
    if (h.unknownReady) flags.push("ready_time_unknown");
    nights = { before: h.before, after: h.after };
    const n = Number(h.before) + Number(h.after);
    if (n > 0 && p.hotelRule) {
      const rate = q.option === "ana_paula" ? p.hotelRule.hotelCentsAnaPaula : p.hotelRule.hotelCentsTeam;
      const which = h.before && h.after ? L.nightBoth : h.before ? L.nightBefore : L.nightAfter;
      add({ kind: "hotel", labelEs: fmt(L.hotel, { which }), qty: n, unitCents: rate, sourceRuleId: `hotel:${dest.id}` });
    }
  }

  const nightCount = Number(nights.before) + Number(nights.after);
  for (const x of [...p.extras].filter((e) => e.active).sort((a, b) => a.sort - b.sort)) {
    if (x.option !== "any" && x.option !== q.option) continue;
    const applies =
      x.appliesWhen === "always" ||
      (x.appliesWhen === "requires_travel" && !!dest?.requiresTravel) ||
      (x.appliesWhen === "needs_flight" && !!dest?.needsFlight) ||
      (x.appliesWhen === "has_hotel" && nightCount > 0);
    if (!applies) continue;
    const qty = x.pricing === "fixed" ? 1 : x.pricing === "per_night" ? nightCount : q.extraSocials;
    if (qty <= 0) continue;
    add({ kind: x.section === "extras" ? "extra" : "travel_expense", labelEs: pick(loc, x.nameEs, x.nameEn), qty, unitCents: x.amountCents, optional: x.optional, selected: !x.optional, sourceRuleId: `extra:${x.id}` });
  }

  return { lines: sortLines(lines), flags, nights, seasonId: season?.id ?? null };
}

export function sortLines<T extends { kind: LineKind }>(lines: T[]): T[] {
  return lines
    .map((l, i) => ({ l, i }))
    .sort((a, b) => KIND_ORDER.indexOf(a.l.kind) - KIND_ORDER.indexOf(b.l.kind) || a.i - b.i)
    .map((x) => x.l);
}

export type TotalLine = { kind: LineKind; qty: number; unitCents: number; optional: boolean; selected: boolean };

/** A line counts when it is not optional, or optional and selected. Discounts carry negative unit prices. */
export function lineCounts(l: TotalLine): boolean {
  return !l.optional || l.selected;
}

export function quoteTotals(lines: TotalLine[]): { subtotalCents: number; discountCents: number; totalCents: number } {
  let subtotal = 0;
  let discount = 0;
  for (const l of lines) {
    if (!lineCounts(l)) continue;
    const amount = l.qty * l.unitCents;
    if (l.kind === "discount") discount += Math.abs(amount);
    else subtotal += amount;
  }
  return { subtotalCents: subtotal, discountCents: discount, totalCents: Math.max(0, subtotal - discount) };
}
