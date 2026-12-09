import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { PageHeader, Flash, Card, Badge } from "@/components/ui";
import { SubmitButton, CopyButton } from "@/components/client";
import { saveQuote, sendQuoteAction, checkQuoteAction } from "../../../actions";
import { loadQuote, quoteUrl } from "@/lib/bridal/quotes";
import { quoteTotals } from "@/lib/pricing/quote";
import { centsToInput, fmtDate, fmtDateTime, money } from "@/lib/format";
import { t } from "@/lib/i18n";
import { aiConfigured } from "@/lib/ai/client";

const KINDS = ["package", "socials", "hair", "travel", "hotel", "extra", "discount", "other"] as const;

export default async function QuoteEditor({ params, searchParams }: { params: Promise<{ id: string; qid: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id, qid } = await params;
  const sp = await searchParams;
  const staff = await requireStaff("brides");
  const d = await asStaff(staff.id, (tx) => loadQuote(tx, { id: qid }));
  if (!d?.inq || d.inq.id !== id) notFound();
  const { q, lines, inq, client } = d;
  const editable = can(staff.role, "quotes") && ["draft", "sent"].includes(q.status);
  const totals = quoteTotals(lines);
  const optionalMax = quoteTotals(lines.map((l) => ({ ...l, selected: true })));
  const url = quoteUrl(q.publicToken);
  return (
    <>
      <PageHeader title={`Cotización v${q.version} · ${client?.fullName ?? ""}`}
        subtitle={<span className="flex flex-wrap items-center gap-2"><Badge tone={q.status === "accepted" ? "ok" : q.status === "sent" ? "accent" : "neutral"}>{t("quoteStatus", q.status)}</Badge>{fmtDate(inq.weddingDate, "d MMM yyyy")} · {t("option", inq.option)} · {inq.extraSocials} socials · peinado: {t("hair", inq.hairInterest)} · {d.dest?.name ?? inq.destinationOther ?? "destino por definir"}{inq.readyByTime ? ` · lista ${inq.readyByTime.slice(0, 5)}` : ""}</span>}
        actions={<><Link className="btn" href={`/brides/${id}`}>← Novia</Link><a className="btn" href={`/quote/${q.publicToken}`} target="_blank">Vista de la novia</a><a className="btn" href={`/quote/${q.publicToken}/pdf`} target="_blank">PDF</a></>} />
      <Flash sp={sp} />
      {q.flags.length > 0 && <div className="mb-4 space-y-1">{q.flags.map((f) => <div key={f} className="rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-warn">⚠ {t("flag", f)}</div>)}</div>}
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <form action={saveQuote} className="card space-y-3 p-4">
          <input type="hidden" name="inquiryId" value={id} /><input type="hidden" name="quoteId" value={q.id} />
          <div className="overflow-x-auto">
            <table className="table min-w-[720px]">
              <thead><tr><th>Tipo</th><th>Concepto</th><th className="w-16">Cant.</th><th className="w-32">Precio unit.</th><th className="w-28 text-right">Importe</th><th title="La novia puede quitarlo o agregarlo">Opcional</th><th title="Incluido por defecto">Incl.</th>{editable && <th>Quitar</th>}</tr></thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.id}>
                    <td><input type="hidden" name="lineId" value={l.id} />
                      <select name={`kind_${l.id}`} defaultValue={l.kind} disabled={!editable} className="input px-1">{KINDS.map((k) => <option key={k} value={k}>{t("lineKind", k)}</option>)}</select></td>
                    <td><input name={`label_${l.id}`} defaultValue={l.labelEs} disabled={!editable} className="input" /></td>
                    <td><input name={`qty_${l.id}`} type="number" min={0} defaultValue={l.qty} disabled={!editable} className="input px-1" /></td>
                    <td><input name={`unit_${l.id}`} defaultValue={centsToInput(Math.abs(l.unitCents))} disabled={!editable} className="input px-1" inputMode="decimal" /></td>
                    <td className="text-right">{money(l.qty * l.unitCents, q.currency)}</td>
                    <td className="text-center"><input type="checkbox" name={`opt_${l.id}`} defaultChecked={l.optional} disabled={!editable} /></td>
                    <td className="text-center"><input type="checkbox" name={`sel_${l.id}`} defaultChecked={l.selected} disabled={!editable} /></td>
                    {editable && <td className="text-center"><input type="checkbox" name={`del_${l.id}`} aria-label="Quitar línea" /></td>}
                  </tr>
                ))}
                {editable && (
                  <tr className="bg-sand/30">
                    <td><select name="new_kind" className="input px-1">{KINDS.map((k) => <option key={k} value={k}>{t("lineKind", k)}</option>)}</select></td>
                    <td><input name="new_label" placeholder="Agregar concepto (o descuento)…" className="input" /></td>
                    <td><input name="new_qty" type="number" min={1} defaultValue={1} className="input px-1" /></td>
                    <td><input name="new_unit" placeholder="0.00" className="input px-1" inputMode="decimal" /></td>
                    <td></td>
                    <td className="text-center"><input type="checkbox" name="new_opt" /></td>
                    <td className="text-center"><input type="checkbox" name="new_sel" defaultChecked /></td><td></td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="flex justify-end gap-6 text-sm">
            <span>Subtotal {money(totals.subtotalCents, q.currency)}</span>
            {totals.discountCents > 0 && <span>Descuento −{money(totals.discountCents, q.currency)}</span>}
            <span className="text-base font-semibold">Total {money(totals.totalCents, q.currency)}</span>
          </div>
          {optionalMax.totalCents !== totals.totalCents && <p className="text-right text-xs text-muted">Con todos los opcionales: {money(optionalMax.totalCents, q.currency)}</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <label><span className="label">Notas para la novia</span><textarea name="notesEs" rows={3} defaultValue={q.notesEs ?? ""} disabled={!editable} className="input" /></label>
            <label><span className="label">Términos</span><textarea name="termsEs" rows={3} defaultValue={q.termsEs ?? ""} disabled={!editable} className="input" /></label>
            <label><span className="label">Vigente hasta</span><input type="date" name="validUntil" defaultValue={q.validUntil ?? ""} disabled={!editable} className="input" /></label>
          </div>
          {editable && <SubmitButton className="btn-primary">Guardar cambios</SubmitButton>}
          {q.status === "sent" && editable && <p className="text-xs text-muted">Esta versión ya se envió: al guardar cambios se crea una versión nueva en borrador. La novia sigue viendo esta hasta que envíes la nueva; después, su mismo enlace abre la más reciente.</p>}
        </form>
        <div className="space-y-4">
          {can(staff.role, "quotes") && q.status !== "accepted" && (
            <Card title="Enviar">
              <form action={sendQuoteAction} className="space-y-2">
                <input type="hidden" name="inquiryId" value={id} /><input type="hidden" name="quoteId" value={q.id} />
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="email" defaultChecked={!!client?.email} disabled={!client?.email} /> Enviar por correo {client?.email ? `a ${client.email}` : "(sin correo)"}</label>
                <SubmitButton className="btn-primary" confirm={q.aiCheck?.issues.some((x) => x.severity === "error") ? "La revisión encontró errores. ¿Enviar de todos modos?" : undefined}>{q.status === "sent" ? "Reenviar" : "Marcar como enviada"}</SubmitButton>
              </form>
              <div className="mt-3 flex gap-2"><CopyButton text={url} label="Copiar enlace para WhatsApp" className="btn-sm" /></div>
              <p className="mt-2 text-xs text-muted">Al enviar, las versiones anteriores quedan como “reemplazadas”.</p>
            </Card>
          )}
          <Card title="Revisión antes de enviar" actions={can(staff.role, "quotes") && <form action={checkQuoteAction}><input type="hidden" name="inquiryId" value={id} /><input type="hidden" name="quoteId" value={q.id} /><SubmitButton className="btn-sm" pendingText="Revisando…">Revisar</SubmitButton></form>}>
            {q.aiCheck ? (
              q.aiCheck.issues.length ? (
                <ul className="space-y-1 text-sm">{q.aiCheck.issues.map((x, n) => <li key={n} className={x.severity === "error" ? "text-bad" : x.severity === "warning" ? "text-warn" : "text-muted"}>{x.severity === "error" ? "✖" : x.severity === "warning" ? "⚠" : "ℹ"} {x.message}</li>)}</ul>
              ) : <p className="text-sm text-ok">Todo se ve bien ✓</p>
            ) : <p className="text-sm text-muted">Revisa cantidades, peinado, traslado y disponibilidad{aiConfigured() ? " (reglas + IA)" : " (reglas; la IA se activa con la clave de Anthropic)"}.</p>}
            {q.aiCheck && <p className="mt-2 text-[11px] text-muted">Revisado {fmtDateTime(new Date(q.aiCheck.checkedAt))}</p>}
          </Card>
          {q.status === "accepted" && <Card title="Aceptada"><p className="text-sm">La novia aceptó el {q.acceptedAt ? fmtDateTime(q.acceptedAt) : ""}. Revisa los pagos en la ficha de la novia.</p></Card>}
        </div>
      </div>
    </>
  );
}
