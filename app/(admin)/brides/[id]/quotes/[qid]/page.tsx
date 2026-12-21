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
import { quoteSections, type QuoteSection } from "@/lib/pricing/sections";
import { centsToInput, money } from "@/lib/format";
import { withLang } from "@/lib/i18n";
import { aiConfigured } from "@/lib/ai/client";
import { getSettings } from "@/lib/settings";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";

const KINDS = ["package", "socials", "hair", "travel", "hotel", "travel_expense", "extra", "other", "discount"] as const;
const SECTION_TITLE: Record<QuoteSection, string> = { services: "Servicios", travel: "Gastos de viaje", extras: "Extras", discounts: "Descuentos" };

export default async function QuoteEditor({ params, searchParams }: { params: Promise<{ id: string; qid: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id, qid } = await params;
  const sp = await searchParams;
  const staff = await requireStaff("brides");
  const { tr, te, fd, fdt } = await getStaffI18n();
  const [d, emailOn] = await asStaff(staff.id, async (tx) => [await loadQuote(tx, { id: qid }), (await getSettings(tx))["notifications.email_enabled"]] as const);
  if (!d?.inq || d.inq.id !== id) notFound();
  const { q, lines, inq, client } = d;
  const editable = can(staff, "quotes") && ["draft", "sent"].includes(q.status);
  const totals = quoteTotals(lines);
  const optionalMax = quoteTotals(lines.map((l) => ({ ...l, selected: true })));
  const url = quoteUrl(q.publicToken);
  return (
    <>
      <PageHeader title={tr("Cotización v{n} · {name}", { n: q.version, name: client?.fullName ?? "" })}
        subtitle={<span className="flex flex-wrap items-center gap-2"><Badge tone={q.status === "accepted" ? "ok" : q.status === "sent" ? "accent" : "neutral"}>{te("quoteStatus", q.status)}</Badge>{fd(inq.weddingDate, "d MMM yyyy")} · {d.artist?.name ?? tr("artista por asignar")} · {inq.extraSocials} <T>sociales adicionales · peinado:</T> {te("hair", inq.hairInterest)}{inq.hairInterest !== "no" && ` (${te("hairFor", inq.hairFor)})`} · {d.dest?.name ?? inq.destinationOther ?? <T>destino por definir</T>}{inq.readyByTime ? ` · ${tr("lista {time}", { time: inq.readyByTime.slice(0, 5) })}` : ""}</span>}
        actions={<><Link className="btn" href={`/brides/${id}`}><T>← Novia</T></Link><a className="btn" href={withLang(`/quote/${q.publicToken}`, q.language)} target="_blank"><T>Vista de la novia</T></a><a className="btn" href={withLang(`/quote/${q.publicToken}/pdf`, q.language)} download>PDF{q.language === "en" ? <T> (inglés)</T> : ""}</a></>} />
      <Flash sp={sp} />
      {q.flags.length > 0 && <div className="mb-4 space-y-1">{q.flags.map((f) => <div key={f} className="rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-warn">⚠ {te("flag", f)}</div>)}</div>}
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <form action={saveQuote} className="card space-y-3 p-4">
          <input type="hidden" name="inquiryId" value={id} /><input type="hidden" name="quoteId" value={q.id} />
          <div className="overflow-x-auto">
            <table className="table min-w-[860px]">
              <thead><tr><th className="w-32"><T>Tipo</T></th><th className="min-w-[280px]"><T>Concepto</T></th><th className="w-16"><T>Cant.</T></th><th className="w-32"><T>Precio unit.</T></th><th className="w-28 text-right"><T>Importe</T></th><th title={tr("La novia puede quitarlo o agregarlo")}><T>Opcional</T></th><th title={tr("Incluido por defecto")}><T>Incl.</T></th>{editable && <th><T>Quitar</T></th>}</tr></thead>
              <tbody>
                {quoteSections(lines).map((sec) => [
                  <tr key={sec.section} className="bg-sand/30">
                    <th colSpan={4} scope="rowgroup" className="text-left font-medium"><T>{SECTION_TITLE[sec.section]}</T></th>
                    <td className="text-right font-medium">{money(sec.subtotalCents, q.currency)}</td>
                    <td colSpan={editable ? 3 : 2}></td>
                  </tr>,
                  ...sec.lines.map((l) => (
                  <tr key={l.id}>
                    <td><input type="hidden" name="lineId" value={l.id} />
                      <select name={`kind_${l.id}`} defaultValue={l.kind} disabled={!editable} className="input w-full px-1">{KINDS.map((k) => <option key={k} value={k}>{te("lineKind", k)}</option>)}</select></td>
                    <td><input name={`label_${l.id}`} defaultValue={l.labelEs} disabled={!editable} className="input" />
                      <textarea name={`desc_${l.id}`} defaultValue={l.description ?? ""} disabled={!editable} rows={l.description ? 3 : 1} placeholder={tr("Descripción (opcional)")} aria-label={tr("Descripción")} className="input mt-1 text-xs text-muted" /></td>
                    <td><input name={`qty_${l.id}`} type="number" min={0} defaultValue={l.qty} disabled={!editable} className="input px-1" /></td>
                    <td><input name={`unit_${l.id}`} defaultValue={centsToInput(l.unitCents)} disabled={!editable} className="input px-1" inputMode="decimal" /></td>
                    <td className="text-right">{money(l.qty * l.unitCents, q.currency)}</td>
                    <td className="text-center"><input type="checkbox" name={`opt_${l.id}`} defaultChecked={l.optional} disabled={!editable} /></td>
                    <td className="text-center"><input type="checkbox" name={`sel_${l.id}`} defaultChecked={l.selected} disabled={!editable} /></td>
                    {editable && <td className="text-center"><input type="checkbox" name={`del_${l.id}`} aria-label={tr("Quitar línea")} /></td>}
                  </tr>
                  )),
                ])}
                {editable && (
                  <tr className="border-t-2 border-line">
                    <td><select name="new_kind" className="input w-full px-1">{KINDS.map((k) => <option key={k} value={k}>{te("lineKind", k)}</option>)}</select></td>
                    <td><input name="new_label" placeholder={tr("Agregar concepto (o descuento)…")} className="input" />
                      <textarea name="new_desc" rows={1} placeholder={tr("Descripción (opcional)")} aria-label={tr("Descripción")} className="input mt-1 text-xs text-muted" /></td>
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
            <span><T>Subtotal</T> {money(totals.subtotalCents, q.currency)}</span>
            {totals.discountCents > 0 && <span><T>Descuento −</T>{money(totals.discountCents, q.currency)}</span>}
            <span className="text-base font-semibold"><T>Total</T> {money(totals.totalCents, q.currency)}</span>
          </div>
          {optionalMax.totalCents !== totals.totalCents && <p className="text-right text-xs text-muted"><T>Con todos los opcionales:</T> {money(optionalMax.totalCents, q.currency)}</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <label><span className="label"><T>Notas para la novia</T></span><textarea name="notesEs" rows={3} defaultValue={q.notesEs ?? ""} disabled={!editable} className="input" /></label>
            <label><span className="label"><T>Términos</T></span><textarea name="termsEs" rows={3} defaultValue={q.termsEs ?? ""} disabled={!editable} className="input" /></label>
            <label><span className="label"><T>Vigente hasta</T></span><input type="date" name="validUntil" defaultValue={q.validUntil ?? ""} disabled={!editable} className="input" /></label>
          </div>
          {editable && <SubmitButton className="btn-primary"><T>Guardar cambios</T></SubmitButton>}
          {q.status === "sent" && editable && <p className="text-xs text-muted"><T>Esta versión ya se envió: al guardar cambios se crea una versión nueva en borrador. La novia sigue viendo esta hasta que envíes la nueva; después, su mismo enlace abre la más reciente.</T></p>}
        </form>
        <div className="space-y-4">
          {can(staff, "quotes") && q.status !== "accepted" && (
            <Card title="Enviar">
              <form action={sendQuoteAction} className="space-y-2">
                <input type="hidden" name="inquiryId" value={id} /><input type="hidden" name="quoteId" value={q.id} />
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="email" defaultChecked /> <T>Avisar a la clienta</T> {emailOn && client?.email ? tr("por correo a {email}", { email: client.email }) : <T>por WhatsApp o Instagram</T>}</label>
                <SubmitButton className="btn-primary" confirm={q.aiCheck?.issues.some((x) => x.severity === "error") ? "La revisión encontró errores. ¿Enviar de todos modos?" : undefined}>{q.status === "sent" ? <T>Reenviar</T> : <T>Marcar como enviada</T>}</SubmitButton>
              </form>
              <div className="mt-3 flex gap-2"><CopyButton text={url} label="Copiar enlace para WhatsApp" className="btn-sm" /></div>
              <p className="mt-2 text-xs text-muted"><T>Al enviar, las versiones anteriores quedan como “reemplazadas”.</T></p>
            </Card>
          )}
          <Card title="Revisión antes de enviar" actions={can(staff, "quotes") && <form action={checkQuoteAction}><input type="hidden" name="inquiryId" value={id} /><input type="hidden" name="quoteId" value={q.id} /><SubmitButton className="btn-sm" pendingText="Revisando…"><T>Revisar</T></SubmitButton></form>}>
            {q.aiCheck ? (
              q.aiCheck.issues.length ? (
                <ul className="space-y-1 text-sm">{q.aiCheck.issues.map((x, n) => <li key={n} className={x.severity === "error" ? "text-bad" : x.severity === "warning" ? "text-warn" : "text-muted"}>{x.severity === "error" ? "✖" : x.severity === "warning" ? "⚠" : "ℹ"} <T>{x.message}</T></li>)}</ul>
              ) : <p className="text-sm text-ok"><T>Todo se ve bien ✓</T></p>
            ) : <p className="text-sm text-muted"><T>Revisa cantidades, peinado, traslado y disponibilidad</T>{aiConfigured() ? <T> (reglas + IA)</T> : <T> (reglas; la IA se activa con la clave de Anthropic)</T>}.</p>}
            {q.aiCheck && <p className="mt-2 text-[11px] text-muted"><T>Revisado</T> {fdt(new Date(q.aiCheck.checkedAt))}</p>}
          </Card>
          {q.status === "accepted" && <Card title="Aceptada"><p className="text-sm"><T>La novia aceptó el</T> {q.acceptedAt ? fdt(q.acceptedAt) : ""}<T>. Revisa los pagos en la ficha de la novia.</T></p></Card>}
        </div>
      </div>
    </>
  );
}
