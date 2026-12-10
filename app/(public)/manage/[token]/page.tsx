import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { loadByManageToken, canChange } from "@/lib/booking";
import { getSettings } from "@/lib/settings";
import { installmentsFor } from "@/lib/payments/service";
import { fmtFor, money } from "@/lib/format";
import { todayLocal, localDate } from "@/lib/time";
import { bookingMaxDate } from "@/lib/booking/window";
import { pick, t, withLang } from "@/lib/i18n";
import { getMessages } from "@/lib/locale";
import { errorText } from "@/lib/errors";
import { fmt } from "@/messages/public";
import { cancelAction, rescheduleAction } from "./actions";
import { Reschedule } from "./reschedule";
import { SubmitButton } from "@/components/client";

export async function generateMetadata(): Promise<Metadata> {
  const { m } = await getMessages();
  return { title: m.meta.manage, robots: { index: false, follow: false } };
}

export default async function ManagePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string>> }) {
  const { token } = await params;
  const sp = await searchParams;
  if (!/^[a-f0-9]{32,}$/.test(token)) notFound();
  const row = await loadByManageToken(db, token);
  if (!row) notFound();
  const s = await getSettings(db);
  const { locale, m } = await getMessages();
  const L = m.manage;
  const { a } = row;
  const chk = canChange(a, s["booking.cancel_cutoff_hours"]);
  const inst = await installmentsFor(db, "appointment", a.id);
  const dep = inst.find((i) => i.kind === "deposit");
  return (
    <div className="card mx-auto max-w-lg space-y-4 p-5 sm:p-6">
      <div className="text-center">
        <p className="text-sm uppercase tracking-widest text-muted">{t("appointmentStatus", a.status, locale)}</p>
        <h1 className="text-3xl">{row.s ? pick(locale, row.s.nameEs, row.s.nameEn) : a.bridalBookingId ? L.wedding : L.appointment}</h1>
        <p className="text-lg">{fmtFor(a.startsAt, "dayMonth", locale)} · {fmtFor(a.startsAt, "time", locale)}</p>
        <p className="text-muted">{fmt(L.with, { artist: row.artist ?? "" })} · {a.location === "on_site" ? a.address ?? L.onSite : s["studio.address"]}</p>
      </div>
      {sp.new && <p className="rounded-md bg-ok/10 p-3 text-center text-sm text-ok">{L.created}</p>}
      {sp.ok === "moved" && <p className="rounded-md bg-ok/10 p-3 text-center text-sm text-ok">{L.moved}</p>}
      {sp.ok === "cancelled" && <p className="rounded-md bg-sand p-3 text-center text-sm">{L.cancelled}</p>}
      {sp.error && <p role="alert" className="rounded-md bg-bad/10 p-3 text-center text-sm text-bad">{errorText(locale, sp.error, { hours: sp.h ?? s["booking.cancel_cutoff_hours"] })}</p>}
      {dep && <p className="text-center text-sm">{fmt(L.deposit, { paid: money(dep.paidCents), total: money(dep.amountCents) })} {dep.status === "paid" ? "✓" : <a className="link" href={withLang(`/pay/${dep.publicToken}`, locale)}>{L.pay}</a>}</p>}
      {chk.ok ? (
        <>
          {a.serviceId && <Reschedule token={token} serviceId={a.serviceId} currentDate={localDate(a.startsAt)} minDate={todayLocal()} maxDate={bookingMaxDate(todayLocal(), row.s?.maxMonthsAhead, s["booking.max_days_ahead"])} action={rescheduleAction} locale={locale} t={L} />}
          <form action={cancelAction} className="text-center">
            <input type="hidden" name="token" value={token} />
            <input type="hidden" name="lang" value={locale} />
            <SubmitButton className="btn-danger" confirm={L.cancelConfirm} pendingText={L.cancelling}>{L.cancel}</SubmitButton>
          </form>
          <p className="text-center text-xs text-muted">{pick(locale, s["booking.cancellation_policy_es"], s["booking.cancellation_policy_en"])}</p>
        </>
      ) : a.status !== "cancelled" && <p className="text-center text-sm text-muted">{errorText(locale, chk.code, chk.vars)}</p>}
    </div>
  );
}
