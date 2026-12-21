/**
 * Quote engine: builds a draft quote from a bridal inquiry and the pricing
 * tables. Pure functions; every rule here has a test in tests/unit/pricing.test.ts.
 *
 * Line order: package, extra socials, hair, travel, hotel, travel expenses, extras, discounts
 * (grouped for display by lib/pricing/sections.ts). Lines done by an artist carry her id: her
 * commission is a percent of them (lib/payouts).
 */
import type { ArtistLevel, LineKind, Option } from "@/db/schema";
import { timeToMinutes } from "../time";
import { messages, fmt } from "@/messages/public";
import { pick, type Locale } from "../i18n";
import { hairGuests, hairPlan, hairRuleFor, type HairFor, type SocialArtistRule } from "../availability/bridal";

/** Where the bride gets ready: the studio, the home city (no travel) or another city (travel fees on top). */
export type BridalLocation = "studio" | "local" | "travel";

export type PricingPackage = {
  option: Option; nameEs: string; nameEn?: string | null; basePriceCents: number; includesEs?: string | null; includesEn?: string | null;
  /** price per additional social when the artist doing it has no price of her own, before the wedding surcharge */
  extraSocialPriceCents: number; hairBridePriceCents: number; hairSocialPriceCents: number; currency: string;
  /** socials included in the package price outside the studio (default 0) */
  includedSocials?: number;
  /** prices in the studio and in another city; empty = basePriceCents (the home-city price) */
  studioPriceCents?: number | null; travelPriceCents?: number | null;
  /** hair socials the bridal hair package includes, and what it includes */
  hairIncludedSocials?: number; hairIncludesEs?: string | null; hairIncludesEn?: string | null;
};
/** An artist's own bridal prices (artist_bridal); null prices fall back to her tier's package. */
export type PricingArtist = {
  id: string; name: string; priceCents: number | null; includedSocials: number | null;
  /** her price per social when she does additional socials at a wedding, before the surcharge */
  socialPriceCents: number | null;
  /** her prices in the studio and in another city; empty = her home-city price, else the package's */
  studioPriceCents?: number | null; travelPriceCents?: number | null;
  /** what her bridal service includes, shown under the package line; empty = the package's text */
  includesEs?: string | null; includesEn?: string | null;
};
export type PricingDestination = { id: string; name: string; requiresTravel: boolean; needsFlight: boolean; atStudio?: boolean };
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
  /** guests who want hair besides the bride */
  hairSocials?: number;
  /** whose hair: the bride and guests (default), only the bride, or only the guests */
  hairFor?: HairFor;
};
export type PricingSettings = {
  /** surcharge on the price per social of an additional artist at a wedding, in percent */
  extraSocialMarkupPct?: number;
  /** most socials the bride's hairstylist does (included ones too), and the range of each additional hairstylist */
  hairRule?: { leadMax: number; helper: SocialArtistRule };
  /** what a bridal package in the studio includes (studio text, per language) */
  studioIncludesEs?: string | null; studioIncludesEn?: string | null;
};

/** The other artists on the wedding, once chosen. */
export type QuoteTeam = {
  /** additional makeup artists and how many socials each does */
  socials: { id: string; name: string; socials: number; socialPriceCents: number | null }[];
  /** the bride's hairstylist first, then the additional hairstylists */
  hair: { id: string; name: string }[];
};

export type DraftLine = {
  kind: LineKind; labelEs: string; qty: number; unitCents: number;
  optional: boolean; selected: boolean; sourceRuleId: string | null;
  /** lighter text under the label (what the package includes) */
  description: string | null;
  /** the artist who does the line (her commission is a percent of it); null = nobody */
  artistId: string | null;
};
export type QuoteFlag = "travel_manual" | "ready_time_unknown" | "no_package" | "hair_manual";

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

/** The studio, another city (needs travel, or a place not in the list) or the home city. */
export function locationOf(dest: Pick<PricingDestination, "requiresTravel" | "atStudio"> | null | undefined, other?: string | null): BridalLocation {
  if (dest?.atStudio) return "studio";
  if (dest?.requiresTravel || (!dest && other?.trim())) return "travel";
  return "local";
}

/**
 * Price of the bride with this artist in this place: her own price for the place, else her home-city
 * price, else the package's price for the place, else the package's. In the studio no socials are
 * included (they are booked separately as studio appointments).
 */
export function bridalPrices(pkg: PricingPackage, artist: PricingArtist | null, location: BridalLocation = "local"): { basePriceCents: number; includedSocials: number } {
  const at = (x: { studioPriceCents?: number | null; travelPriceCents?: number | null } | null | undefined) =>
    location === "studio" ? x?.studioPriceCents : location === "travel" ? x?.travelPriceCents : null;
  return {
    basePriceCents: at(artist) ?? artist?.priceCents ?? at(pkg) ?? pkg.basePriceCents,
    includedSocials: location === "studio" ? 0 : artist?.includedSocials ?? pkg.includedSocials ?? 0,
  };
}

/** Price per additional social at a wedding: the artist's price plus the wedding surcharge, to the cent. */
export function weddingSocialPrice(baseCents: number, markupPct = 0): number {
  return Math.round((baseCents * (100 + markupPct)) / 100);
}

/** "Daniela y Fernanda" / "Daniela, Fernanda, and Gabriela" */
export function listNames(names: string[], loc: Locale): string {
  return new Intl.ListFormat(loc === "en" ? "en" : "es", { style: "long", type: "conjunction" }).format(names);
}

/**
 * What the bride's service includes, in the quote's language: the artist's own text when she has one
 * (her Spanish text wins over the package's English, which may describe a different service), else the package's.
 */
export function bridalIncludes(pkg: Pick<PricingPackage, "includesEs" | "includesEn">, artist: PricingArtist | null, loc: Locale, strict = false): string | null {
  const own = artist?.includesEs?.trim();
  if (own) return strictPick(loc, own, artist?.includesEn?.trim(), strict);
  const es = pkg.includesEs?.trim();
  return es ? strictPick(loc, es, pkg.includesEn?.trim(), strict) : null;
}

/** Marks a text that has Spanish in Ajustes but no English (buildQuoteDraftBoth turns it into null). */
const NO_EN = "\u0000";
const strictPick = (loc: Locale, es: string, en: string | null | undefined, strict: boolean) =>
  strict && loc === "en" && es.trim() && !en?.trim() ? NO_EN : pick(loc, es, en);

export function buildQuoteDraft(p: {
  inquiry: PricingInquiry;
  pkg: PricingPackage | null;
  /** the bride's artist; null = not assigned (package prices) */
  artist?: PricingArtist | null;
  /** the artists for the additional socials and for hair, named on their lines */
  team?: QuoteTeam;
  destination: PricingDestination | null;
  seasons: PricingSeason[];
  travelRates: PricingTravelRate[];
  hotelRule: PricingHotelRule | null;
  extras: PricingExtra[];
  settings: PricingSettings;
  /** Language of the line labels (the client's language). Default Spanish. */
  locale?: Locale;
  /** English only: a studio text with no English in Ajustes is marked missing instead of falling back to Spanish */
  strict?: boolean;
}): QuoteDraft {
  const { inquiry: q, pkg, destination: dest } = p;
  const loc = p.locale ?? "es";
  const L = messages(loc).lines;
  const strict = !!p.strict;
  const lines: DraftLine[] = [];
  const flags: QuoteFlag[] = [];
  const add = (l: Omit<DraftLine, "optional" | "selected" | "sourceRuleId" | "description" | "artistId"> & Partial<DraftLine>) =>
    lines.push({ optional: false, selected: true, sourceRuleId: null, description: null, artistId: null, ...l });
  const location = locationOf(dest, q.destinationOther);
  const includes = (n: number) => fmt(n === 1 ? L.includesSocial : L.includesSocials, { n });

  if (!pkg) flags.push("no_package");
  else {
    const artist = p.artist ?? null;
    const price = bridalPrices(pkg, artist, location);
    const src = artist ? `artist:${artist.id}` : `package:${pkg.option}`;
    let label = strictPick(loc, pkg.nameEs, pkg.nameEn, strict);
    if (artist) label = fmt(L.withArtist, { package: label, artist: artist.name });
    if (location === "studio") label = `${label} ${L.atStudio}`;
    if (price.includedSocials > 0) label = `${label} ${includes(price.includedSocials)}`;
    const studioText = location === "studio" ? strictPick(loc, p.settings.studioIncludesEs?.trim() ?? "", p.settings.studioIncludesEn?.trim(), strict) : "";
    add({ kind: "package", labelEs: label, description: studioText || bridalIncludes(pkg, artist, loc, strict), qty: 1, unitCents: price.basePriceCents, sourceRuleId: src, artistId: artist?.id ?? null });
    // the artists doing the socials and hair are named on their lines (once chosen)
    const named = (label: string, names: string[]) => (names.length ? fmt(L.withArtist, { package: label, artist: listNames(names, loc) }) : label);
    // additional socials: each artist at her own price plus the wedding surcharge (never in the studio:
    // socials there are booked separately at studio prices)
    const socialUnit = (own: number | null) => weddingSocialPrice(own ?? pkg.extraSocialPriceCents, p.settings.extraSocialMarkupPct ?? 0);
    const helpers = (p.team?.socials ?? []).filter((h) => h.socials > 0);
    if (location !== "studio" && helpers.length) {
      for (const h of helpers) add({ kind: "socials", labelEs: named(L.socials, [h.name]), qty: h.socials, unitCents: socialUnit(h.socialPriceCents), sourceRuleId: `social:${h.id}`, artistId: h.id });
    } else if (location !== "studio" && q.extraSocials > 0) {
      add({ kind: "socials", labelEs: L.socials, qty: q.extraSocials, unitCents: socialUnit(null), sourceRuleId: `${src}:socials` });
    }
    // hair: the bride's hairstylist's package (with the socials it includes), her extra socials, then
    // the additional hairstylists' socials. Only the bride: the package alone. Only the guests: no
    // package; the guest lines go at 0 and staff type the price (flag hair_manual).
    const hairFor = q.hairFor ?? "both";
    const guests = hairGuests(hairFor, q.hairSocials ?? 0);
    if (q.hairInterest !== "no" && !(hairFor === "guests" && guests === 0)) {
      const optional = q.hairInterest === "unsure";
      const opt = { optional, selected: !optional };
      const included = pkg.hairIncludedSocials ?? 0;
      const rule = p.settings.hairRule ?? { leadMax: Number.MAX_SAFE_INTEGER, helper: { min: 1, max: Number.MAX_SAFE_INTEGER } };
      const plan = hairPlan(guests, hairRuleFor({ included, leadMax: rule.leadMax, helper: rule.helper }, hairFor));
      const [lead, ...others] = p.team?.hair ?? [];
      const by = (a: { name: string } | undefined) => (a ? [a.name] : []);
      const guestUnit = hairFor === "guests" ? 0 : pkg.hairSocialPriceCents;
      if (hairFor === "guests") flags.push("hair_manual");
      else {
        const hairDesc = strictPick(loc, pkg.hairIncludesEs?.trim() ?? "", pkg.hairIncludesEn?.trim(), strict) || null;
        add({ kind: "hair", labelEs: `${named(L.hairBride, by(lead))}${included > 0 ? ` ${fmt(L.hairIncludes, { n: included })}` : ""}`, description: hairDesc, qty: 1, unitCents: pkg.hairBridePriceCents, ...opt, sourceRuleId: `package:${pkg.option}:hair_bride`, artistId: lead?.id ?? null });
      }
      if (plan.leadExtra > 0) {
        add({ kind: "hair", labelEs: named(L.hairSocial, by(lead)), qty: plan.leadExtra, unitCents: guestUnit, ...opt, sourceRuleId: `package:${pkg.option}:hair_social`, artistId: lead?.id ?? null });
      }
      plan.helpers.forEach((n, i) => {
        add({ kind: "hair", labelEs: named(L.hairSocial, by(others[i])), qty: n, unitCents: guestUnit, ...opt, sourceRuleId: `package:${pkg.option}:hair_social:${i + 1}`, artistId: others[i]?.id ?? null });
      });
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
    add({ kind: x.section === "extras" ? "extra" : "travel_expense", labelEs: strictPick(loc, x.nameEs, x.nameEn, strict), qty, unitCents: x.amountCents, optional: x.optional, selected: !x.optional, sourceRuleId: `extra:${x.id}` });
  }

  return { lines: sortLines(lines), flags, nights, seasonId: season?.id ?? null };
}

/** A draft line with its text in both languages (the English is null where Ajustes has none). */
export type BilingualLine = DraftLine & { labelEn: string | null; descriptionEn: string | null };

/**
 * The quote in both languages at once, so the bride's page and PDF can be shown fully in Spanish or
 * fully in English. Builds the Spanish and the English draft (same rules, same order: only the texts
 * differ) and puts the English text next to each Spanish line.
 */
export function buildQuoteDraftBoth(p: Omit<Parameters<typeof buildQuoteDraft>[0], "locale" | "strict">): Omit<QuoteDraft, "lines"> & { lines: BilingualLine[] } {
  const es = buildQuoteDraft({ ...p, locale: "es" });
  const en = buildQuoteDraft({ ...p, locale: "en", strict: true });
  const text = (v: string | null | undefined) => (v && !v.includes(NO_EN) ? v : null);
  return { ...es, lines: es.lines.map((l, i) => ({ ...l, labelEn: text(en.lines[i]?.labelEs), descriptionEn: text(en.lines[i]?.description) })) };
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
