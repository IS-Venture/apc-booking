import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { loadByManageToken, canChangeAll } from "@/lib/booking";
import { bookedParts } from "@/lib/booking/group";
import { getSettings } from "@/lib/settings";
import { depositsOf, dueOn } from "@/lib/payments/service";
import { services } from "@/db/schema";
import { listNames } from "@/lib/pricing/quote";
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
  const list = row.live.length ? row.live : [a]; // everything booked together that is still on
  const parts = await bookedParts(db, list, locale);
  const together = parts.length > 1;
  const chk = canChangeAll(list, s["booking.cancel_cutoff_hours"]);
  const deposits = await depositsOf(db, list.map((x) => x.id));
  const open = deposits.find((i) => i.paidCents < i.amountCents);
  const sum = (k: "paidCents" | "amountCents") => money(deposits.reduce((n, i) => n + i[k], 0));
  const svcs = list.every((x) => x.serviceId) ? await db.select({ months: services.maxMonthsAhead }).from(services).where(inArray(services.id, list.map((x) => x.serviceId!))) : [];
  const maxDate = svcs.map((x) => bookingMaxDate(todayLocal(), x.months, s["booking.max_days_ahead"])).sort()[0];
  const first = list[0];
  return (
    <div className="card mx-auto max-w-lg space-y-4 p-5 sm:p-6">
      <div className="text-center">
        <p className="text-sm uppercase tracking-widest text-muted">{t("appointmentStatus", a.status, locale)}</p>
        <h1 className="text-3xl">{a.serviceId ? listNames(parts.map((x) => x.service), locale) : a.bridalBookingId ? L.wedding : L.appointment}</h1>
        <p className="text-lg">{fmtFor(first.startsAt, "dayMonth", locale)} · {fmtFor(first.startsAt, "time", locale)}</p>
        <p className="text-muted">{together ? "" : `${fmt(L.with, { artist: parts[0].artist })} · `}{a.location === "on_site" ? a.address ?? L.onSite : s["studio.address"]}</p>
      </div>
      {together && (
        <ul className="divide-y divide-line rounded-md border border-line text-sm">
          {parts.map((x) => (
            <li key={x.appointment.id} className="flex items-center gap-3 px-3 py-2.5">
              <span className="w-16 shrink-0 font-medium tabular-nums">{fmtFor(x.appointment.startsAt, "time", locale)}</span>
              <span className="min-w-0 flex-1">{x.service}<span className="block text-xs text-muted">{fmt(L.with, { artist: x.artist })}</span></span>
              {chk.ok && (
                <form action={cancelAction}>
                  <input type="hidden" name="token" value={token} />
                  <input type="hidden" name="only" value={x.appointment.manageToken} />
                  <input type="hidden" name="lang" value={locale} />
                  <SubmitButton className="btn-sm" confirm={fmt(L.removeConfirm, { service: x.service })} pendingText={L.cancelling}>{L.remove}</SubmitButton>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
      {sp.new && <p className="rounded-md bg-ok/10 p-3 text-center text-sm text-ok">{L.created}</p>}
      {sp.ok === "moved" && <p className="rounded-md bg-ok/10 p-3 text-center text-sm text-ok">{L.moved}</p>}
      {sp.ok === "cancelled" && <p className="rounded-md bg-sand p-3 text-center text-sm">{L.cancelled}</p>}
      {sp.ok === "removed" && <p className="rounded-md bg-sand p-3 text-center text-sm">{L.removed}</p>}
      {sp.error && <p role="alert" className="rounded-md bg-bad/10 p-3 text-center text-sm text-bad">{errorText(locale, sp.error, { hours: sp.h ?? s["booking.cancel_cutoff_hours"] })}</p>}
      {deposits.length > 0 && <p className="text-center text-sm">{fmt(L.deposit, { paid: sum("paidCents"), total: sum("amountCents") })} {!dueOn(deposits) ? "✓" : open && <a className="link" href={withLang(`/pay/${open.publicToken}`, locale)}>{L.pay}</a>}</p>}
      {chk.ok ? (
        <>
          {maxDate && <Reschedule token={token} currentDate={localDate(first.startsAt)} minDate={todayLocal()} maxDate={maxDate} action={rescheduleAction} locale={locale} t={L} />}
          <form action={cancelAction} className="text-center">
            <input type="hidden" name="token" value={token} />
            <input type="hidden" name="lang" value={locale} />
            <SubmitButton className="btn-danger" confirm={L.cancelConfirm} pendingText={L.cancelling}>{together ? L.cancelAll : L.cancel}</SubmitButton>
          </form>
          <p className="text-center text-xs text-muted">{pick(locale, s["booking.cancellation_policy_es"], s["booking.cancellation_policy_en"])}</p>
        </>
      ) : a.status !== "cancelled" && <p className="text-center text-sm text-muted">{errorText(locale, chk.code, chk.vars)}</p>}
    </div>
  );
}
