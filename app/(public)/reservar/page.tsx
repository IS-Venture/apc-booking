import { connection } from "next/server";
import type { Metadata } from "next";
import { db } from "@/lib/db";
import { activeCombos, bookingCatalog } from "@/lib/booking";
import { comboParts, suggestedServices } from "@/lib/booking/combos";
import { getSettings } from "@/lib/settings";
import { todayLocal } from "@/lib/time";
import { bookingMaxDate } from "@/lib/booking/window";
import { fmtFor } from "@/lib/format";
import { BookingForm } from "./form";
import { getMessages } from "@/lib/locale";
import { privacyShort } from "@/lib/privacy";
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
  const combos = await activeCombos(db);
  const online = svcs.map((x) => x.service);
  const onlineIds = new Set(online.map((x) => x.id));
  const today = todayLocal();
  return (
    <div className="mx-auto max-w-xl space-y-5">
      <h1 className="text-center text-3xl sm:text-4xl">{m.book.title}</h1>
      <BookingForm locale={locale} t={m.book} common={m.common}
        services={svcs.map(({ service: x, fromCents, toCents }) => ({
          id: x.id, name: pick(locale, x.nameEs, x.nameEn), description: pick(locale, x.descriptionEs, x.descriptionEn), durationMin: x.durationMin, fromCents, toCents,
          suggests: suggestedServices([x.id], online, combos).length > 0,
          deposit: x.depositType === "none" || x.depositValue <= 0 ? null : x.depositType === "fixed" ? { fixedCents: x.depositValue * 100 } : { percent: x.depositValue },
          ...(() => { const max = bookingMaxDate(today, x.maxMonthsAhead, s["booking.max_days_ahead"]); return { maxDate: max, maxDateLabel: fmtFor(max, "long", locale) }; })(),
        }))}
        combos={combos.flatMap((c) => {
          const parts = comboParts(c, onlineIds);
          return parts ? [{ id: c.id, name: pick(locale, c.nameEs, c.nameEn), description: pick(locale, c.descriptionEs, c.descriptionEn), parts }] : [];
        })}
        sameTime={s["booking.together_timing"] === "same_time"}
        minDate={today} policy={pick(locale, s["booking.cancellation_policy_es"], s["booking.cancellation_policy_en"])} holdMinutes={s["booking.hold_minutes"]}
        emailRequired={email} privacyShort={privacyShort(s, locale)}
      />
    </div>
  );
}
