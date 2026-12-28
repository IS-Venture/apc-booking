import type { Metadata } from "next";
import { asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { destinations, packages } from "@/db/schema";
import { hairRuleOf, loadBridalArtists, socialRule, asPricingArtist } from "@/lib/bridal/service";
import { isAnaPaula } from "@/lib/availability/bridal";
import { bridalIncludes, bridalPrices, tierFor, weddingSocialPrice, type BridalLocation, type PricingArtist, type PricingPackage } from "@/lib/pricing/quote";
import { artistPhotoUrl } from "@/lib/booking";
import { getSettings } from "@/lib/settings";
import { getMessages } from "@/lib/locale";
import { privacyShort } from "@/lib/privacy";
import { pick, t } from "@/lib/i18n";
import { BridalForm } from "./form";
import { addDays, todayLocal } from "@/lib/time";
import { bridalMaxDate } from "@/lib/booking/window";
import { fmtFor, money } from "@/lib/format";

export async function generateMetadata(): Promise<Metadata> {
  const { m } = await getMessages();
  return { title: m.meta.bridal, robots: { index: true, follow: true }, alternates: { languages: { es: "/novias", en: "/novias?lang=en" } } };
}

export default async function NoviasPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const { locale, m, email } = await getMessages();
  const s = await getSettings(db);
  const dests = await db.select({ id: destinations.id, name: destinations.name, atStudio: destinations.atStudio, requiresTravel: destinations.requiresTravel })
    .from(destinations).where(eq(destinations.active, true)).orderBy(asc(destinations.sort));
  const pkgs = await db.select().from(packages).where(eq(packages.active, true));
  const pkgFor = (tier: string) => pkgs.find((p) => p.option === tier) ?? pkgs.find((p) => p.option === "team");
  // one card per artist offered to brides (her own prices, else her tier's package), then "any artist";
  // the price depends on where she gets ready: studio, Guadalajara or another city
  const card = (pkg: (typeof pkgs)[number], artist: PricingArtist | null) => {
    const at = (l: BridalLocation) => bridalPrices(pkg as PricingPackage, artist, l);
    const prices = { studio: at("studio").basePriceCents, local: at("local").basePriceCents, travel: at("travel").basePriceCents };
    return {
      from: money(Math.min(prices.studio, prices.local, prices.travel), pkg.currency),
      prices: { studio: money(prices.studio, pkg.currency), local: money(prices.local, pkg.currency), travel: money(prices.travel, pkg.currency) },
      includedSocials: at("local").includedSocials, includes: bridalIncludes(pkg, artist, locale),
    };
  };
  const all = await loadBridalArtists(db);
  const artistCards = all
    .filter((a) => a.active && a.bridal?.offered && a.skills.includes("makeup") && pkgFor(tierFor(a.level)))
    .map((a) => ({ id: a.id, name: a.name, color: a.color, photoUrl: artistPhotoUrl(a), ...card(pkgFor(tierFor(a.level))!, asPricingArtist(a)) }));
  const teamPkg = pkgs.find((p) => p.option === "team");
  const anyCard = s["bridal.offer_any_artist"] && teamPkg ? card(teamPkg, null) : null;
  // artists who can do additional socials (Ana Paula does not), at their price per social plus the wedding surcharge
  const helpers = teamPkg ? all.filter((a) => a.active && a.skills.includes("makeup") && !isAnaPaula(a)).map((a) => ({
    id: a.id, name: a.name, price: money(weddingSocialPrice(a.bridal?.socialPriceCents ?? teamPkg.extraSocialPriceCents, s["bridal.extra_social_markup_pct"]), teamPkg.currency),
  })) : [];
  // the bridal hair package is the same with every hairstylist
  const hairInfo = teamPkg ? {
    price: money(teamPkg.hairBridePriceCents, teamPkg.currency), socialPrice: money(teamPkg.hairSocialPriceCents, teamPkg.currency),
    included: teamPkg.hairIncludedSocials, includes: pick(locale, teamPkg.hairIncludesEs?.trim() ?? "", teamPkg.hairIncludesEn?.trim()) || null, rule: hairRuleOf(s, teamPkg),
  } : null;
  // the Spanish value is stored (reports stay in one language); English labels line up by position
  const esFound = s["bridal.how_found_options"];
  const enFound = s["bridal.how_found_options_en"];
  const howFound = esFound.map((v, i) => ({ value: v, label: locale === "en" && enFound[i] ? enFound[i] : v }));
  const hair = (["yes", "unsure", "no"] as const).map((v) => ({ value: v, label: t("hair", v, locale) }));
  const pre = sp.fecha && /^\d{4}-\d{2}-\d{2}$/.test(sp.fecha) ? sp.fecha : "";
  const maxDate = bridalMaxDate(todayLocal(), s["bridal.max_months_ahead"]);
  return (
    <div className="mx-auto max-w-xl space-y-6">
      <div className="text-center">
        <h1 className="text-3xl sm:text-4xl">{m.bridal.title}</h1>
        <p className="mx-auto mt-2 max-w-xl text-muted">{pick(locale, s["bridal.inquiry_intro_es"], s["bridal.inquiry_intro_en"])}</p>
      </div>
      <BridalForm locale={locale} t={m.bridal} common={m.common} destinations={dests} artists={artistCards} any={anyCard} rule={socialRule(s)} howFound={howFound} hair={hair}
        helpers={helpers} hairInfo={hairInfo}
        maxSocials={s["bridal.max_extra_socials"]} minDate={addDays(todayLocal(), 1)} maxDate={maxDate} maxDateLabel={maxDate ? fmtFor(maxDate, "long", locale) : ""} initialDate={pre} privacyShort={privacyShort(s, locale)} emailRequired={email} />
    </div>
  );
}
