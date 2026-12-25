"use client";
import { useActionState, useMemo, useState } from "react";
import { submitKeepingValues } from "@/components/keep-values";
import { acceptQuoteAction } from "./actions";
import { fmt as fill, type PublicDict } from "@/messages/public";
import { quoteSections } from "@/lib/pricing/sections";
import type { LineKind } from "@/db/schema";

type Line = { id: string; kind: LineKind; label: string; description: string | null; qty: number; unitCents: number; optional: boolean; selected: boolean };
const fmt = (c: number, cur: string) => new Intl.NumberFormat("es-MX", { style: "currency", currency: cur, maximumFractionDigits: c % 100 === 0 ? 0 : 2 }).format(c / 100);
/** a line's amount; a discount always shows with a minus sign */
const lineAmount = (l: Line, cur: string) => (l.kind === "discount" || l.unitCents < 0 ? "−" : "") + fmt(Math.abs(l.qty * l.unitCents), cur);

export function QuoteView(p: {
  locale: "es" | "en"; t: PublicDict["quote"]; sections: PublicDict["sections"];
  token: string; currency: string; status: string; notes: string | null; terms: string | null; validUntil: string | null;
  lines: Line[]; deposit: { type: "fixed" | "percent"; value: number }; balanceMonths: number; payUrl: string | null; depositPaid: boolean; takenText: string;
}) {
  const L = p.t;
  const [sel, setSel] = useState<Record<string, boolean>>(() => Object.fromEntries(p.lines.filter((l) => l.optional).map((l) => [l.id, l.selected])));
  const [state, action, pending] = useActionState(acceptQuoteAction, {});
  const counts = (l: Line) => !l.optional || sel[l.id];
  const total = useMemo(() => p.lines.reduce((s, l) => s + (counts(l) ? l.qty * l.unitCents : 0), 0), [p.lines, sel]); // eslint-disable-line react-hooks/exhaustive-deps
  const deposit = Math.min(total, p.deposit.type === "fixed" ? p.deposit.value : Math.round((total * p.deposit.value) / 100));
  const canAccept = p.status === "sent";
  // optional lines can be tried on any version (staff preview a draft the same way the bride sees it);
  // only an accepted quote keeps them fixed, as she chose them. Nothing is saved until she accepts.
  const canToggle = p.status !== "accepted" && p.status !== "date_taken";
  const hasOptional = p.lines.some((l) => l.optional);
  const sections = quoteSections(p.lines, counts);
  return (
    <form action={action} onSubmit={submitKeepingValues(action)} className="space-y-4">
      <input type="hidden" name="token" value={p.token} />
      <input type="hidden" name="lang" value={p.locale} />
      <div className="card divide-y divide-line">
        {hasOptional && <p className="px-5 py-2 text-xs text-muted">{L.optionalHeader}</p>}
        {sections.map((sec) => (
          <section key={sec.section} aria-label={p.sections[sec.section]} className="py-2">
            {sec.section !== "discounts" && (
              <div className="flex items-baseline justify-between gap-4 px-5 py-2 font-medium">
                <h3>{p.sections[sec.section]}</h3>
                <span className="whitespace-nowrap">{fmt(sec.subtotalCents, p.currency)}</span>
              </div>
            )}
            {sec.lines.map((l) => l.optional ? (
              <label key={l.id} className="flex cursor-pointer items-baseline justify-between gap-4 py-1.5 pl-8 pr-5 text-sm">
                <span className="flex items-center gap-2">
                  <input type="checkbox" name="optional" value={l.id} checked={!!sel[l.id]} disabled={!canToggle} onChange={(e) => setSel((s) => ({ ...s, [l.id]: e.target.checked }))} />
                  <span>{l.label}{l.qty > 1 && <span className="text-muted"> × {l.qty}</span>} <span className="text-xs text-muted">· {L.optionalTag}</span>{l.description && <span className="block whitespace-pre-line text-xs text-muted">{l.description}</span>}</span>
                </span>
                <span className={sel[l.id] ? "text-muted" : "text-muted line-through"}>{lineAmount(l, p.currency)}</span>
              </label>
            ) : (
              <div key={l.id} className={`flex items-baseline justify-between gap-4 py-1.5 pr-5 ${sec.section === "discounts" ? "pl-5" : "pl-8 text-sm"}`}>
                <div>{l.label}{l.qty > 1 && <span className="text-muted"> × {l.qty}</span>}{l.description && <p className="mt-0.5 whitespace-pre-line text-xs text-muted">{l.description}</p>}</div>
                <div className={`whitespace-nowrap ${sec.section === "discounts" ? "" : "text-muted"}`}>{lineAmount(l, p.currency)}</div>
              </div>
            ))}
          </section>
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
          <button className="btn btn-primary px-8 py-3 text-base max-sm:w-full" disabled={pending}>{pending ? L.wait : L.accept}</button>
          {p.validUntil && <p className="mt-2 text-xs text-muted">{fill(L.validUntil, { date: p.validUntil })}</p>}
        </div>
      )}
      {p.status === "accepted" && (
        <div className="card p-4 text-center sm:p-5">
          {p.depositPaid ? <p>{L.booked}</p> : <><p>{L.acceptedNoDeposit}</p>{p.payUrl && <a className="btn btn-primary mt-3" href={p.payUrl}>{L.payDeposit}</a>}</>}
        </div>
      )}
      {p.status === "date_taken" && <p className="card p-4 text-center text-bad sm:p-5" data-testid="quote-closed">{p.takenText}</p>}
      {p.status === "expired" && <p className="card p-4 text-center sm:p-5">{L.expired}</p>}
      {p.status === "superseded" && <p className="card p-4 text-center sm:p-5">{L.superseded}</p>}
    </form>
  );
}
