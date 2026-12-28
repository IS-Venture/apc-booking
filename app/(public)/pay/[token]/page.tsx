import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { clients, paymentInstallments } from "@/db/schema";
import { isPlaceholderName } from "@/lib/clients/match";
import { installmentContext, payLines, stripeConfigured } from "@/lib/payments/stripe";
import { dueOn, paidTogether } from "@/lib/payments/service";
import { startCheckout, simulatePayment } from "./actions";
import { getSettings } from "@/lib/settings";
import { fmtFor, money } from "@/lib/format";
import { getMessages } from "@/lib/locale";
import { pick, withLang } from "@/lib/i18n";
import { installmentLabel } from "@/lib/payments/labels";
import { fmt } from "@/messages/public";

export async function generateMetadata(): Promise<Metadata> {
  const { m } = await getMessages();
  return { title: m.meta.pay, robots: { index: false, follow: false } };
}

export default async function PayPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string>> }) {
  const { token } = await params;
  const sp = await searchParams;
  if (!/^[a-f0-9]{32,}$/.test(token)) notFound();
  const [i] = await db.select().from(paymentInstallments).where(eq(paymentInstallments.publicToken, token));
  // an expired quote voids its payments: her link then says so instead of "not found"
  if (!i || (i.status === "void" && i.ownerType !== "quote")) notFound();
  const s = await getSettings(db);
  const { locale, m } = await getMessages();
  const L = m.pay;
  // deposits of services booked together are paid in one go
  const list = await paidTogether(db, i);
  const ctx = await installmentContext(db, list[0], locale);
  const lines = list.length > 1 ? await payLines(db, list, locale) : [];
  const [client] = i.clientId ? await db.select({ name: clients.fullName }).from(clients).where(eq(clients.id, i.clientId)) : [];
  const clientName = client && !isPlaceholderName(client.name) ? client.name : null;
  const bank = pick(locale, s["payments.bank_details_es"], s["payments.bank_details_en"]);
  const due = dueOn(list);
  const paidCents = list.reduce((n, x) => n + x.paidCents, 0);
  const holdGone = ctx.holdGone;
  const closed = i.status === "void" ? "quote_expired" as const : ctx.closed;
  return (
    <div className="card mx-auto max-w-md space-y-4 p-5 sm:p-6">
      <div className="text-center">
        <p className="text-sm uppercase tracking-widest text-muted">{installmentLabel(i, locale)}</p>
        {clientName && <p className="mt-1 text-lg break-words" data-testid="pay-client">{clientName}</p>}
        <h1 className="text-3xl sm:text-4xl">{money(due, i.currency)}</h1>
        <p className="text-muted">{ctx.title}</p>
        {due > 0 && !closed && <p className="text-xs text-muted">{fmt(L.dueBy, { date: fmtFor(i.dueDate, "short", locale) })}{paidCents > 0 ? ` · ${fmt(L.alreadyPaid, { amount: money(paidCents, i.currency) })}` : ""}</p>}
      </div>
      {lines.length > 0 && due > 0 && (
        <ul className="divide-y divide-line rounded-md border border-line text-sm">
          {lines.map((l, n) => (
            <li key={n} className="flex items-baseline gap-3 px-3 py-2">
              <span className="min-w-0 flex-1">{l.name}<span className="block text-xs text-muted">{fmtFor(l.startsAt, "time", locale)} · {fmt(m.manage.with, { artist: l.artist })}</span></span>
              <span className="tabular-nums">{money(l.amountCents, i.currency)}</span>
            </li>
          ))}
        </ul>
      )}
      {sp.status === "success" && due > 0 && <p className="rounded-md bg-ok/10 p-3 text-sm text-ok">{L.successPending}</p>}
      {sp.status === "cancel" && <p className="rounded-md bg-sand p-3 text-sm">{L.cancelled}</p>}
      {sp.status === "error" && !closed && <p className="rounded-md bg-bad/10 p-3 text-sm text-bad">{L.error}</p>}
      {due <= 0 ? (
        <>
          <p className="rounded-md bg-ok/10 p-4 text-center text-ok">{L.paid}</p>
          {ctx.appointment && ctx.appointment.status !== "cancelled" && <p className="text-center text-sm"><a className="underline" href={withLang(`/manage/${ctx.appointment.manageToken}`, locale)}>{L.manageLink}</a></p>}
        </>
      ) : closed ? (
        <p className="rounded-md bg-bad/10 p-4 text-center text-sm text-bad" data-testid="quote-closed">{closed === "date_taken" ? m.errors.date_taken : m.quote.expired}</p>
      ) : holdGone ? (
        <p className="rounded-md bg-bad/10 p-4 text-center text-sm text-bad">{L.holdGone} <a className="underline" href={withLang("/reservar", locale)}>{m.meta.book}</a></p>
      ) : (
        <>
          {ctx.appointment?.status === "held" && ctx.appointment.holdExpiresAt && <p className="text-center text-sm">{L.heldUntil} <strong>{fmtFor(ctx.appointment.holdExpiresAt, "time", locale)}</strong>.</p>}
          {stripeConfigured() ? (
            <form action={startCheckout}><input type="hidden" name="token" value={token} /><input type="hidden" name="lang" value={locale} />
              <button className="btn btn-primary w-full py-3 text-base">{L.payCard}{s["payments.allow_spei"] && !ctx.appointment ? L.orSpei : ""}</button>
              <p className="mt-2 text-center text-xs text-muted">{L.secure}{s["payments.allow_msi"] && due >= 30_000 ? L.msi : ""}</p>
            </form>
          ) : (
            <div className="space-y-2 rounded-md border border-dashed border-warn/50 p-3">
              <p className="text-xs text-warn">{L.testMode}</p>
              <form action={simulatePayment} className="flex gap-2"><input type="hidden" name="token" value={token} /><input type="hidden" name="lang" value={locale} />
                <button name="method" value="card" className="btn btn-primary flex-1">{L.simulateCard}</button>
                <button name="method" value="spei" className="btn flex-1">{L.simulateSpei}</button>
              </form>
            </div>
          )}
          {bank && <details className="text-sm"><summary className="cursor-pointer text-muted">{L.direct}</summary><p className="mt-2 whitespace-pre-wrap">{bank}</p><p className="mt-1 text-xs text-muted">{L.sendReceipt}</p></details>}
        </>
      )}
    </div>
  );
}
