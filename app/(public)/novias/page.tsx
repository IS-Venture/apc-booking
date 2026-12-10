import type { Metadata } from "next";
import { asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { destinations, packages } from "@/db/schema";
import { loadBridalArtists, socialRule } from "@/lib/bridal/service";
import { bridalIncludes, bridalPrices, tierFor, type PricingPackage } from "@/lib/pricing/quote";
import { artistPhotoUrl } from "@/lib/booking";
import { getSettings } from "@/lib/settings";
import { getMessages } from "@/lib/locale";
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
  const dests = await db.select({ id: destinations.id, name: destinations.name }).from(destinations).where(eq(destinations.active, true)).orderBy(asc(destinations.sort));
  const pkgs = await db.select().from(packages).where(eq(packages.active, true));
  const pkgFor = (tier: string) => pkgs.find((p) => p.option === tier) ?? pkgs.find((p) => p.option === "team");
  // one card per artist offered to brides (her own price, else her tier's package), then "any artist"
  const card = (pkg: (typeof pkgs)[number], artist: Parameters<typeof bridalPrices>[1]) => {
    const pr = bridalPrices(pkg as PricingPackage, artist);
    return { price: money(pr.basePriceCents, pkg.currency), socialPrice: money(pr.extraSocialPriceCents, pkg.currency), includedSocials: pr.includedSocials, includes: bridalIncludes(pkg, artist, locale) };
  };
  const artistCards = (await loadBridalArtists(db))
    .filter((a) => a.active && a.bridal?.offered && a.skills.includes("makeup") && pkgFor(tierFor(a.level)))
    .map((a) => ({
      id: a.id, name: a.name, color: a.color, photoUrl: artistPhotoUrl(a),
      ...card(pkgFor(tierFor(a.level))!, { id: a.id, name: a.name, priceCents: a.bridal?.priceCents ?? null, socialPriceCents: a.bridal?.socialPriceCents ?? null, includedSocials: a.bridal?.includedSocials ?? null, includesEs: a.bridal?.includesEs ?? null, includesEn: a.bridal?.includesEn ?? null }),
    }));
  const teamPkg = pkgs.find((p) => p.option === "team");
  const anyCard = s["bridal.offer_any_artist"] && teamPkg ? card(teamPkg, null) : null;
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
        maxSocials={s["bridal.max_extra_socials"]} minDate={addDays(todayLocal(), 1)} maxDate={maxDate} maxDateLabel={maxDate ? fmtFor(maxDate, "long", locale) : ""} initialDate={pre} privacyUrl={s["studio.privacy_url"]} emailRequired={email} />
    </div>
  );
}
