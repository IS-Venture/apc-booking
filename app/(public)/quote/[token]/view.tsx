"use client";
import { useActionState, useMemo, useState } from "react";
import { submitKeepingValues } from "@/components/keep-values";
import { acceptQuoteAction } from "./actions";
import { fmt as fill, type PublicDict } from "@/messages/public";

type Line = { id: string; kind: string; label: string; qty: number; unitCents: number; optional: boolean; selected: boolean };
const fmt = (c: number, cur: string) => new Intl.NumberFormat("es-MX", { style: "currency", currency: cur, maximumFractionDigits: c % 100 === 0 ? 0 : 2 }).format(c / 100);
/** a line's amount; a discount always shows with a minus sign */
const lineAmount = (l: Line, cur: string) => (l.kind === "discount" || l.unitCents < 0 ? "−" : "") + fmt(Math.abs(l.qty * l.unitCents), cur);

export function QuoteView(p: {
  locale: "es" | "en"; t: PublicDict["quote"];
  token: string; currency: string; status: string; notes: string | null; terms: string | null; validUntil: string | null;
  lines: Line[]; deposit: { type: "fixed" | "percent"; value: number }; balanceMonths: number; payUrl: string | null; depositPaid: boolean;
}) {
  const L = p.t;
  const [sel, setSel] = useState<Record<string, boolean>>(() => Object.fromEntries(p.lines.filter((l) => l.optional).map((l) => [l.id, l.selected])));
  const [state, action, pending] = useActionState(acceptQuoteAction, {});
  const counts = (l: Line) => !l.optional || sel[l.id];
  const total = useMemo(() => p.lines.reduce((s, l) => s + (counts(l) ? l.qty * l.unitCents : 0), 0), [p.lines, sel]); // eslint-disable-line react-hooks/exhaustive-deps
  const deposit = Math.min(total, p.deposit.type === "fixed" ? p.deposit.value : Math.round((total * p.deposit.value) / 100));
  const canAccept = p.status === "sent";
  const required = p.lines.filter((l) => !l.optional);
  const optional = p.lines.filter((l) => l.optional);
  return (
    <form action={action} onSubmit={submitKeepingValues(action)} className="space-y-4">
      <input type="hidden" name="token" value={p.token} />
      <input type="hidden" name="lang" value={p.locale} />
      <div className="card divide-y divide-line">
        {required.map((l) => (
          <div key={l.id} className="flex items-baseline justify-between gap-4 px-5 py-3">
            <div>{l.label}{l.qty > 1 && <span className="text-muted"> × {l.qty}</span>}</div>
            <div className="whitespace-nowrap">{lineAmount(l, p.currency)}</div>
          </div>
        ))}
        {optional.length > 0 && <div className="bg-sand/40 px-5 py-2 text-xs font-medium uppercase tracking-wide text-muted">{L.optionalHeader}</div>}
        {optional.map((l) => (
          <label key={l.id} className="flex cursor-pointer items-baseline justify-between gap-4 px-5 py-3">
            <span className="flex items-center gap-2">
              <input type="checkbox" name="optional" value={l.id} checked={!!sel[l.id]} disabled={!canAccept} onChange={(e) => setSel((s) => ({ ...s, [l.id]: e.target.checked }))} />
              {l.label}{l.qty > 1 && <span className="text-muted"> × {l.qty}</span>}
            </span>
            <span className={sel[l.id] ? "" : "text-muted line-through"}>{lineAmount(l, p.currency)}</span>
          </label>
        ))}
        <div className="flex items-baseline justify-between px-5 py-4 text-lg font-semibold"><span>{L.total}</span><span>{fmt(total, p.currency)}</span></div>
      </div>
      <div className="card space-y-1 p-5 text-sm">
        <div className="flex justify-between"><span>{L.deposit}</span><strong>{fmt(deposit, p.currency)}</strong></div>
        <div className="flex justify-between text-muted"><span>{fill(L.balance, { months: p.balanceMonths })}</span><span>{fmt(total - deposit, p.currency)}</span></div>
        <p className="pt-2 text-xs text-muted">{L.methods}</p>
      </div>
      {p.notes && <div className="card whitespace-pre-wrap p-5 text-sm">{p.notes}</div>}
      {p.terms && <div className="whitespace-pre-wrap px-1 text-xs text-muted">{p.terms}</div>}
      {state.error && <p role="alert" className="rounded-md border border-bad/30 bg-bad/10 px-3 py-2 text-sm text-bad">{state.error}</p>}
      {canAccept && (
        <div className="text-center">
          <button className="btn btn-primary px-8 py-3 text-base" disabled={pending}>{pending ? L.wait : L.accept}</button>
          {p.validUntil && <p className="mt-2 text-xs text-muted">{fill(L.validUntil, { date: p.validUntil })}</p>}
        </div>
      )}
      {p.status === "accepted" && (
        <div className="card p-5 text-center">
          {p.depositPaid ? <p>{L.booked}</p> : <><p>{L.acceptedNoDeposit}</p>{p.payUrl && <a className="btn btn-primary mt-3" href={p.payUrl}>{L.payDeposit}</a>}</>}
        </div>
      )}
      {p.status === "expired" && <p className="card p-5 text-center">{L.expired}</p>}
      {p.status === "superseded" && <p className="card p-5 text-center">{L.superseded}</p>}
    </form>
  );
}
