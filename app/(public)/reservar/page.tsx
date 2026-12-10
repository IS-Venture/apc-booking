import { connection } from "next/server";
import type { Metadata } from "next";
import { db } from "@/lib/db";
import { bookingCatalog } from "@/lib/booking";
import { getSettings } from "@/lib/settings";
import { todayLocal } from "@/lib/time";
import { bookingMaxDate } from "@/lib/booking/window";
import { fmtFor } from "@/lib/format";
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
  const svcs = await bookingCatalog(db);
  const today = todayLocal();
  return (
    <div className="mx-auto max-w-xl space-y-5">
      <h1 className="text-center text-3xl sm:text-4xl">{m.book.title}</h1>
      <BookingForm locale={locale} t={m.book} common={m.common}
        services={svcs.map(({ service: x, fromCents, toCents }) => ({
          id: x.id, name: pick(locale, x.nameEs, x.nameEn), description: pick(locale, x.descriptionEs, x.descriptionEn), durationMin: x.durationMin, fromCents, toCents,
          deposit: x.depositType === "none" || x.depositValue <= 0 ? null : x.depositType === "fixed" ? { fixedCents: x.depositValue * 100 } : { percent: x.depositValue },
          ...(() => { const max = bookingMaxDate(today, x.maxMonthsAhead, s["booking.max_days_ahead"]); return { maxDate: max, maxDateLabel: fmtFor(max, "long", locale) }; })(),
        }))}
        minDate={today} policy={pick(locale, s["booking.cancellation_policy_es"], s["booking.cancellation_policy_en"])} holdMinutes={s["booking.hold_minutes"]}
        emailRequired={email}
      />
    </div>
  );
}
