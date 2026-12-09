import type { Metadata } from "next";
import { asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { destinations, packages } from "@/db/schema";
import { getSettings } from "@/lib/settings";
import { BridalForm } from "./form";
import { addDays, todayLocal } from "@/lib/time";

export const metadata: Metadata = { title: "Novias", robots: { index: true, follow: true } };

export default async function NoviasPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const s = await getSettings(db);
  const dests = await db.select({ id: destinations.id, name: destinations.name }).from(destinations).where(eq(destinations.active, true)).orderBy(asc(destinations.sort));
  const pkgs = await db.select({ option: packages.option, name: packages.nameEs, includes: packages.includesEs }).from(packages).where(eq(packages.active, true));
  const pre = sp.fecha && /^\d{4}-\d{2}-\d{2}$/.test(sp.fecha) ? sp.fecha : "";
  return (
    <div className="space-y-6">
      <div className="text-center">
        <h1 className="text-4xl">Novias</h1>
        <p className="mx-auto mt-2 max-w-xl text-muted">{s["bridal.inquiry_intro_es"]}</p>
      </div>
      <BridalForm destinations={dests} packages={pkgs} howFound={s["bridal.how_found_options"]} maxSocials={s["bridal.max_extra_socials"]} minDate={addDays(todayLocal(), 1)} initialDate={pre} privacyUrl={s["studio.privacy_url"]} />
    </div>
  );
}
