import { connection } from "next/server";
import type { Metadata } from "next";
import { asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { artists } from "@/db/schema";
import { bookableServices } from "@/lib/booking";
import { getSettings } from "@/lib/settings";
import { addDays, todayLocal } from "@/lib/time";
import { BookingForm } from "./form";
import { getMessages } from "@/lib/locale";
import { pick } from "@/lib/i18n";

export async function generateMetadata(): Promise<Metadata> {
  const { m } = await getMessages();
  return { title: m.meta.book, robots: { index: true, follow: true }, alternates: { languages: { es: "/reservar", en: "/reservar?lang=en" } } };
}

export default async function ReservarPage() {
  await connection(); // settings, services and "today" must be read per request, not at build time
  const s = await getSettings(db);
  const { locale, m, email } = await getMessages();
  if (!s["booking.enabled"]) return <div className="card p-8 text-center">{m.book.paused}</div>;
  const svcs = await bookableServices(db);
  const team = (await db.select({ id: artists.id, name: artists.name, level: artists.level, skills: artists.skills }).from(artists).where(eq(artists.active, true)).orderBy(asc(artists.sort))).filter((a) => a.level !== "ana_paula");
  return (
    <div className="space-y-5">
      <h1 className="text-center text-4xl">{m.book.title}</h1>
      <BookingForm locale={locale} t={m.book}
        services={svcs.map((x) => ({ id: x.id, name: pick(locale, x.nameEs, x.nameEn), description: pick(locale, x.descriptionEs, x.descriptionEn), durationMin: x.durationMin, priceCents: x.priceCents, deposit: x.depositType === "none" ? 0 : x.depositType === "fixed" ? x.depositValue * 100 : Math.round((x.priceCents * x.depositValue) / 100), skill: x.skillRequired }))}
        artists={team} minDate={todayLocal()} maxDate={addDays(todayLocal(), s["booking.max_days_ahead"])} policy={pick(locale, s["booking.cancellation_policy_es"], s["booking.cancellation_policy_en"])} holdMinutes={s["booking.hold_minutes"]}
        emailRequired={email}
      />
    </div>
  );
}
