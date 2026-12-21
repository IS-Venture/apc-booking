"use client";
import { useRef, useState } from "react";
import type { LineKind } from "@/db/schema";
import { Modal } from "@/components/modal";
import { Icon } from "@/components/icons";
import { SubmitButton } from "@/components/client";
import { T, useTr } from "@/components/staff-lang";
import { clsx } from "@/components/ui";
import { SECTION_ORDER, sectionOf, type QuoteSection } from "@/lib/pricing/sections";
import { centsToInput, money, parseMoneyToCents } from "@/lib/format";

export const KINDS: LineKind[] = ["package", "socials", "hair", "travel", "hotel", "travel_expense", "extra", "other", "discount"];
const SECTION_TITLE: Record<QuoteSection, string> = { services: "Servicios", travel: "Gastos de viaje", extras: "Extras", discounts: "Descuentos" };
/** the type a line added in a section starts with (staff can change it; the line then moves to that type's section) */
const NEW_KIND: Record<QuoteSection, LineKind> = { services: "package", travel: "travel_expense", extras: "other", discounts: "discount" };

export type EditorLine = { id: string; kind: LineKind; labelEs: string; description: string | null; labelEn: string | null; descriptionEn: string | null; qty: number; unitCents: number; optional: boolean; selected: boolean };
type Lang = "es" | "en";
/** always counted / optional and ticked (counted until the bride removes it) / optional and not ticked (she can add it) */
type Incl = "always" | "on" | "off";
type Row = { key: string; id?: string; kind: LineKind; label: string; desc: string; labelEn: string; descEn: string; qty: string; unit: string; incl: Incl };

const toRow = (l: EditorLine): Row => ({
  key: l.id, id: l.id, kind: l.kind, label: l.labelEs, desc: l.description ?? "", labelEn: l.labelEn ?? "", descEn: l.descriptionEn ?? "", qty: String(l.qty), unit: centsToInput(l.unitCents),
  incl: !l.optional ? "always" : l.selected ? "on" : "off",
});
const same = (a: Row, b: Row) => a.kind === b.kind && a.label === b.label && a.desc === b.desc && a.labelEn === b.labelEn && a.descEn === b.descEn && a.qty === b.qty && a.unit === b.unit && a.incl === b.incl;
const cents = (s: string) => { try { return parseMoneyToCents(s); } catch { return NaN; } };
/** what the line adds to the total, as the server stores it (a discount always subtracts) */
/** a Spanish text with no English: the English page and PDF show the Spanish there */
const missingEn = (r: Row) => (!!r.label.trim() && !r.labelEn.trim()) || (!!r.desc.trim() && !r.descEn.trim());
const amountOf = (r: Row) => {
  const v = Math.max(0, Math.round(Number(r.qty) || 0)) * cents(r.unit);
  return r.kind === "discount" ? -Math.abs(v) : v;
};

/**
 * The line editor of a quote: lines grouped by section, each with its concept and amount large and
 * its details below; the totals follow every keystroke. The fields keep the names the save action
 * reads (label_<id>, new_label_<n>…). While something is unsaved, `aside` (sending, review) is
 * disabled so a quote is never sent without the changes on screen. Every text has a Spanish and an
 * English version (the bride's page and PDF show one language fully); the switch at the top picks
 * which one is being edited, and both are sent with the form.
 */
export function QuoteEditor({ action, inquiryId, quoteId, lines, currency, editable, notes, terms, notesEn, termsEn, validUntil, quoteLang, hairManual, sentNote, aside }: {
  action: (fd: FormData) => Promise<void>; inquiryId: string; quoteId: string; lines: EditorLine[]; currency: string; editable: boolean;
  notes: string; terms: string; notesEn: string; termsEn: string; validUntil: string; quoteLang: Lang; hairManual: boolean; sentNote: boolean; aside: React.ReactNode;
}) {
  const { tr, te } = useTr();
  const [initial] = useState(() => lines.map(toRow));
  const [rows, setRows] = useState<Row[]>(initial);
  const start = { notes, terms, notesEn, termsEn, validUntil };
  const [text, setText] = useState(start);
  // which language's texts are on screen (both are always sent)
  const [lang, setLang] = useState<Lang>("es");
  // numbers the new lines; the newest one gets the focus
  const [seq, setSeq] = useState(0);
  const set = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const add = (section: QuoteSection) => {
    setRows((rs) => [...rs, { key: `n${seq}`, kind: NEW_KIND[section], label: "", desc: "", labelEn: "", descEn: "", qty: "1", unit: "", incl: "always" }]);
    setSeq(seq + 1);
  };

  const counts = (r: Row) => r.incl !== "off";
  // a new line counts once it has a concept in either language
  const named = (r: Row) => !!(r.id || r.label.trim() || r.labelEn.trim());
  const live = rows.filter(named);
  const subtotal = live.filter((r) => counts(r) && r.kind !== "discount").reduce((s, r) => s + (amountOf(r) || 0), 0);
  const discount = live.filter((r) => counts(r) && r.kind === "discount").reduce((s, r) => s - (amountOf(r) || 0), 0);
  const total = Math.max(0, subtotal - discount);
  const withOptional = Math.max(0, live.filter((r) => r.kind !== "discount").reduce((s, r) => s + (amountOf(r) || 0), 0) - discount);
  const changed = rows.filter((r) => !r.id ? named(r) : !same(r, initial.find((x) => x.key === r.key)!)).length
    + (["notes", "terms", "notesEn", "termsEn", "validUntil"] as const).filter((k) => text[k] !== start[k]).length;
  const missing = rows.filter((r) => named(r) && missingEn(r)).length
    + (text.notes.trim() && !text.notesEn.trim() ? 1 : 0) + (text.terms.trim() && !text.termsEn.trim() ? 1 : 0);
  const es = lang === "es";
  const unpriced = (r: Row) => hairManual && r.kind === "hair" && counts(r) && cents(r.unit) === 0;
  const discard = () => { setRows(initial); setText(start); };

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <form action={action} className={clsx("min-w-0 space-y-5", editable && "pb-2")}>
        <input type="hidden" name="inquiryId" value={inquiryId} /><input type="hidden" name="quoteId" value={quoteId} />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="text-[13px] font-medium text-muted"><T>Textos para la novia</T></span>
          <div className="seg" role="group" aria-label={tr("Idioma de los textos")}>
            {(["es", "en"] as const).map((l) => (
              <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLang(l)} className="inline-flex items-center gap-1.5">
                {l === "es" ? tr("Español") : tr("Inglés")}
                {l === "en" && missing > 0 && <span className={clsx("rounded-full px-1.5 text-[11px] font-semibold tabular-nums", quoteLang === "en" ? "bg-warn text-white" : "bg-fill text-muted")} title={tr("Textos sin inglés")}>{missing}</span>}
              </button>
            ))}
          </div>
          {quoteLang === "en" && <span className="text-xs text-muted"><T>La novia lee en inglés.</T></span>}
        </div>
        {!es && (
          <p className={clsx("rounded-2xl px-4 py-3 text-[13px]", missing > 0 ? "bg-warn/10 text-warn" : "bg-ok/10 text-ok")}>
            {missing > 0
              ? tr("{n} texto(s) sin inglés: en la página y el PDF en inglés salen en español. Escríbelos aquí para esta cotización, o en Ajustes (paquetes, extras de cotización, precios de novia por artista) para las próximas.", { n: missing })
              : tr("Todos los textos tienen inglés.")}
          </p>
        )}
        {SECTION_ORDER.map((section) => {
          const own = rows.filter((r) => sectionOf(r.kind) === section);
          if (!own.length && !editable) return null;
          const sub = own.filter((r) => counts(r) && named(r)).reduce((s, r) => s + (amountOf(r) || 0), 0);
          return (
            <section key={section} aria-label={tr(SECTION_TITLE[section])} className={clsx("card px-5", own.length ? "pt-4 pb-5" : "flex flex-wrap items-center justify-between gap-3 py-3.5")}>
              {own.length > 0 ? (
                <div className="flex items-baseline justify-between gap-3 border-b border-line pb-3">
                  <h2 className="text-[17px] font-semibold"><T>{SECTION_TITLE[section]}</T></h2>
                  <span className="text-[15px] font-semibold tabular-nums">{money(sub, currency)}</span>
                </div>
              ) : (
                <h2 className="text-[17px] font-semibold"><T>{SECTION_TITLE[section]}</T> <span className="ml-1 text-[13px] font-normal text-muted"><T>Sin líneas en esta sección.</T></span></h2>
              )}
              {own.map((r) => {
                const n = r.id ?? r.key.slice(1);
                const f = (name: string) => (r.id ? `${name}_${r.id}` : `new_${name}_${n}`);
                const amount = amountOf(r);
                return (
                  <div key={r.key} data-line className={clsx("border-b border-line py-4 last:border-0", !r.id && "-mx-2 rounded-xl border-0 bg-primary/5 px-2")}>
                    {r.id ? <input type="hidden" name="lineId" value={r.id} /> : <input type="hidden" name="newRow" value={n} />}
                    {r.incl !== "always" && <input type="hidden" name={f("opt")} value="on" />}
                    {r.incl !== "off" && <input type="hidden" name={f("sel")} value="on" />}
                    <div className="flex flex-wrap items-start gap-x-3 gap-y-1.5 sm:flex-nowrap">
                      <input name={f("label")} value={r.label} onChange={(e) => set(r.key, { label: e.target.value })} disabled={!editable} aria-label={tr("Concepto")}
                        placeholder={tr("Concepto (o descuento)…")} autoFocus={es && !r.id && r.key === `n${seq - 1}`}
                        className={clsx("input min-w-0 basis-full py-2 text-[15px] font-medium sm:basis-0 sm:flex-1", !es && "hidden")} />
                      <input name={f("label_en")} value={r.labelEn} onChange={(e) => set(r.key, { labelEn: e.target.value })} disabled={!editable} aria-label={tr("Concepto en inglés")}
                        placeholder={r.label ? tr("En inglés (vacío = «{text}»)", { text: r.label }) : tr("Concepto en inglés")} lang="en"
                        className={clsx("input min-w-0 basis-full py-2 text-[15px] font-medium sm:basis-0 sm:flex-1", es && "hidden", r.label.trim() && !r.labelEn.trim() && "border-warn! ring-2 ring-warn/20")} />
                      <span className={clsx("min-w-0 flex-1 pt-2 sm:w-28 sm:flex-none sm:text-right text-[17px] font-semibold tabular-nums", r.kind === "discount" && "text-ok", r.incl === "off" && "text-muted line-through decoration-1")}>
                        {Number.isNaN(amount) ? "—" : money(amount, currency)}
                      </span>
                      {editable && (r.id
                        ? <RemoveLineButton id={r.id} label={r.label} />
                        : <button type="button" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} className="btn btn-ghost size-9 shrink-0 p-0!" aria-label={tr("Quitar línea nueva")} title={tr("Quitar línea nueva")}><Icon name="close" size={16} /></button>)}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                      <select name={f("kind")} value={r.kind} onChange={(e) => set(r.key, { kind: e.target.value as LineKind })} disabled={!editable} aria-label={tr("Tipo")} className="input w-auto py-1 text-xs font-medium">
                        {KINDS.map((k) => <option key={k} value={k}>{te("lineKind", k)}</option>)}
                      </select>
                      <textarea name={f("desc")} value={r.desc} onChange={(e) => set(r.key, { desc: e.target.value })} disabled={!editable} aria-label={tr("Descripción")}
                        rows={r.desc.length > 70 || r.desc.includes("\n") ? 3 : 1} placeholder={tr("Descripción para la novia (opcional)")}
                        className={clsx("input min-w-0 flex-1 basis-64 py-1 text-xs text-muted [field-sizing:content]", !es && "hidden")} />
                      <textarea name={f("desc_en")} value={r.descEn} onChange={(e) => set(r.key, { descEn: e.target.value })} disabled={!editable} aria-label={tr("Descripción en inglés")} lang="en"
                        rows={r.desc.length > 70 || r.desc.includes("\n") ? 3 : 1} placeholder={r.desc ? tr("En inglés (vacío = «{text}»)", { text: r.desc.slice(0, 60) }) : tr("Descripción en inglés (opcional)")}
                        className={clsx("input min-w-0 flex-1 basis-64 py-1 text-xs text-muted [field-sizing:content]", es && "hidden", r.desc.trim() && !r.descEn.trim() && "border-warn! ring-2 ring-warn/20")} />
                      <label className="flex items-center gap-1.5 text-muted"><T>Cant.</T>
                        <input name={f("qty")} type="number" min={r.id ? 0 : 1} value={r.qty} onChange={(e) => set(r.key, { qty: e.target.value })} disabled={!editable} className="input w-16 py-1 text-center text-xs text-ink" />
                      </label>
                      <label className="flex items-center gap-1.5 text-muted"><T>Precio c/u</T>
                        <input name={f("unit")} value={r.unit} onChange={(e) => set(r.key, { unit: e.target.value })} disabled={!editable} inputMode="decimal" placeholder="0"
                          className={clsx("input w-28 py-1 text-xs text-ink tabular-nums", unpriced(r) && "border-warn! ring-2 ring-warn/25")} />
                      </label>
                      <select value={r.incl} onChange={(e) => set(r.key, { incl: e.target.value as Incl })} disabled={!editable} aria-label={tr("¿Siempre incluida u opcional?")}
                        className={clsx("input w-auto py-1 text-xs font-medium", r.incl !== "always" && "border-primary/30 bg-primary/8 text-primary")}>
                        <option value="always">{tr("Siempre incluida")}</option>
                        <option value="on">{tr("Opcional · marcada")}</option>
                        <option value="off">{tr("Opcional · sin marcar")}</option>
                      </select>
                    </div>
                    {unpriced(r) && <p className="mt-1.5 text-xs font-medium text-warn"><T>Escribe el precio por persona del peinado.</T></p>}
                  </div>
                );
              })}
              {editable && (
                <button type="button" onClick={() => add(section)} className={clsx(own.length > 0 && "mt-3", "inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-dashed border-[#c7c7cc] px-3.5 text-[13px] font-medium text-accent hover:bg-fill dark:border-line")}>
                  <Icon name="plus" size={14} /><T>Agregar línea</T>
                </button>
              )}
            </section>
          );
        })}

        <section aria-label={tr("Notas y términos")} className="card grid gap-4 p-5 sm:grid-cols-2">
          <label className={clsx(!es && "hidden")}><span className="label"><T>Notas para la novia</T></span><textarea name="notesEs" rows={3} value={text.notes} onChange={(e) => setText((t) => ({ ...t, notes: e.target.value }))} disabled={!editable} className="input" /></label>
          <label className={clsx(!es && "hidden")}><span className="label"><T>Términos</T></span><textarea name="termsEs" rows={3} value={text.terms} onChange={(e) => setText((t) => ({ ...t, terms: e.target.value }))} disabled={!editable} className="input" /></label>
          <label className={clsx(es && "hidden")}><span className="label"><T>Notas para la novia (inglés)</T></span><textarea name="notesEn" rows={3} lang="en" value={text.notesEn} onChange={(e) => setText((t) => ({ ...t, notesEn: e.target.value }))} disabled={!editable} placeholder={text.notes} className={clsx("input", text.notes.trim() && !text.notesEn.trim() && "border-warn! ring-2 ring-warn/20")} /></label>
          <label className={clsx(es && "hidden")}><span className="label"><T>Términos (inglés)</T></span><textarea name="termsEn" rows={3} lang="en" value={text.termsEn} onChange={(e) => setText((t) => ({ ...t, termsEn: e.target.value }))} disabled={!editable} placeholder={text.terms} className={clsx("input", text.terms.trim() && !text.termsEn.trim() && "border-warn! ring-2 ring-warn/20")} /></label>
          <label><span className="label"><T>Vigente hasta</T></span><input type="date" name="validUntil" value={text.validUntil} onChange={(e) => setText((t) => ({ ...t, validUntil: e.target.value }))} disabled={!editable} className="input" /></label>
        </section>

        {editable && (
          <div className="sticky bottom-[calc(7.5rem+env(safe-area-inset-bottom))] z-20 flex lg:bottom-3 flex-wrap items-center gap-3 rounded-2xl bg-[#1d1d1f]/95 px-4 py-3 text-white shadow-xl ring-1 ring-white/10 backdrop-blur dark:bg-[#3a3a3c]/95" data-testid="save-bar">
            <span className="min-w-0 flex-1 text-[13px]">
              <span className="block text-[17px] font-bold tabular-nums lg:hidden">{money(total, currency)}</span>
              {changed > 0 ? <strong className="font-semibold">{tr("{n} cambio(s) sin guardar", { n: changed })}</strong> : <span className="text-white/70"><T>Todo guardado</T></span>}
              {sentNote && <span className="hidden text-[11px] text-white/60 sm:block"><T>Ya se envió: al guardar se crea una versión nueva en borrador.</T></span>}
            </span>
            {changed > 0 && <button type="button" onClick={discard} className="btn border-white/20! bg-white/10! text-white! hover:bg-white/20!"><T>Descartar</T></button>}
            <SubmitButton className="btn-primary min-h-10 px-5 text-[14px]"><T>Guardar cambios</T></SubmitButton>
          </div>
        )}
      </form>

      <aside className="space-y-4 lg:sticky lg:top-16">
        <section aria-label={tr("Total")} className="card p-5">
          <div className="text-[13px] font-medium text-muted"><T>Total</T></div>
          <div className="mt-1 text-[40px] leading-none font-bold tracking-tight tabular-nums" data-testid="quote-total">{money(total, currency)}</div>
          <dl className="mt-4 space-y-1.5 text-[13px]">
            <div className="flex justify-between gap-3"><dt className="text-muted"><T>Subtotal</T></dt><dd className="tabular-nums">{money(subtotal, currency)}</dd></div>
            {discount > 0 && <div className="flex justify-between gap-3"><dt className="text-muted"><T>Descuentos</T></dt><dd className="text-ok tabular-nums">−{money(discount, currency)}</dd></div>}
            {withOptional !== total && <div className="flex justify-between gap-3"><dt className="text-muted"><T>Con todos los opcionales</T></dt><dd className="tabular-nums">{money(withOptional, currency)}</dd></div>}
          </dl>
          {changed > 0 && <p className="mt-3 rounded-lg bg-warn/10 px-3 py-2 text-xs font-medium text-warn"><T>Guarda o descarta los cambios para enviar la cotización.</T></p>}
        </section>
        <fieldset disabled={changed > 0} className="min-w-0 space-y-4 transition-opacity disabled:opacity-50">{aside}</fieldset>
      </aside>
    </div>
  );
}

/**
 * Removes one saved line: asks first, then saves the form with that line marked for removal (the
 * other edits on the page are saved with it, so nothing typed is lost).
 */
function RemoveLineButton({ id, label }: { id: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const mark = useRef<HTMLInputElement>(null);
  const { tr } = useTr();
  return (
    <>
      <input ref={mark} type="hidden" name={`del_${id}`} value={removing ? "on" : ""} />
      <button type="button" onClick={() => setOpen(true)} className="btn btn-ghost size-9 shrink-0 p-0! text-bad" aria-label={tr("Quitar línea")} title={tr("Quitar línea")}>
        <Icon name="trash" size={16} />
      </button>
      <Modal open={open} onClose={() => !removing && setOpen(false)}>
        <h2 className="text-[17px] font-semibold"><T>¿Quitar esta línea?</T></h2>
        <p className="mt-1 text-sm text-muted">{label || tr("Concepto")}</p>
        <p className="mt-2 text-xs text-muted"><T>Se guardan también los demás cambios de la cotización.</T></p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn" disabled={removing} onClick={() => setOpen(false)}><T>Cancelar</T></button>
          <button type="button" className="btn btn-danger" disabled={removing} onClick={() => {
            setRemoving(true);
            // the hidden field must say "on" before the form is sent
            if (mark.current) mark.current.value = "on";
            mark.current?.form?.requestSubmit();
          }}>{removing ? tr("Quitando…") : tr("Quitar")}</button>
        </div>
      </Modal>
    </>
  );
}
