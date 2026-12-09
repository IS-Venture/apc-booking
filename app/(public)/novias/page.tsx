import type { Metadata } from "next";
import { asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { destinations, packages } from "@/db/schema";
import { getSettings } from "@/lib/settings";
import { getMessages } from "@/lib/locale";
import { pick, t } from "@/lib/i18n";
import { BridalForm } from "./form";
import { addDays, todayLocal } from "@/lib/time";

export async function generateMetadata(): Promise<Metadata> {
  const { m } = await getMessages();
  return { title: m.meta.bridal, robots: { index: true, follow: true }, alternates: { languages: { es: "/novias", en: "/novias?lang=en" } } };
}

export default async function NoviasPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const { locale, m, email } = await getMessages();
  const s = await getSettings(db);
  const dests = await db.select({ id: destinations.id, name: destinations.name }).from(destinations).where(eq(destinations.active, true)).orderBy(asc(destinations.sort));
  const pkgs = (await db.select().from(packages).where(eq(packages.active, true)))
    .map((p) => ({ option: p.option, name: pick(locale, p.nameEs, p.nameEn), includes: pick(locale, p.includesEs, p.includesEn) }));
  // the Spanish value is stored (reports stay in one language); English labels line up by position
  const esFound = s["bridal.how_found_options"];
  const enFound = s["bridal.how_found_options_en"];
  const howFound = esFound.map((v, i) => ({ value: v, label: locale === "en" && enFound[i] ? enFound[i] : v }));
  const hair = (["yes", "unsure", "no"] as const).map((v) => ({ value: v, label: t("hair", v, locale) }));
  const pre = sp.fecha && /^\d{4}-\d{2}-\d{2}$/.test(sp.fecha) ? sp.fecha : "";
  return (
    <div className="space-y-6">
      <div className="text-center">
        <h1 className="text-4xl">{m.bridal.title}</h1>
        <p className="mx-auto mt-2 max-w-xl text-muted">{pick(locale, s["bridal.inquiry_intro_es"], s["bridal.inquiry_intro_en"])}</p>
      </div>
      <BridalForm locale={locale} t={m.bridal} destinations={dests} packages={pkgs} howFound={howFound} hair={hair}
        maxSocials={s["bridal.max_extra_socials"]} minDate={addDays(todayLocal(), 1)} initialDate={pre} privacyUrl={s["studio.privacy_url"]} emailRequired={email} />
    </div>
  );
}
