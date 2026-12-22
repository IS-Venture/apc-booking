import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { Flash, Badge } from "@/components/ui";
import { Icon } from "@/components/icons";
import { SubmitButton, CopyButton } from "@/components/client";
import { saveQuote, sendQuoteAction, checkQuoteAction } from "../../../actions";
import { loadQuote, quoteUrl } from "@/lib/bridal/quotes";
import { withLang } from "@/lib/i18n";
import { aiConfigured } from "@/lib/ai/client";
import { getSettings } from "@/lib/settings";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { QuoteEditor } from "./editor";

export default async function QuoteEditorPage({ params, searchParams }: { params: Promise<{ id: string; qid: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id, qid } = await params;
  const sp = await searchParams;
  const staff = await requireStaff("brides");
  const { tr, te, fd, fdt, locale } = await getStaffI18n();
  const [d, emailOn] = await asStaff(staff.id, async (tx) => [await loadQuote(tx, { id: qid }), (await getSettings(tx))["notifications.email_enabled"]] as const);
  if (!d?.inq || d.inq.id !== id) notFound();
  const { q, lines, inq, client } = d;
  const editable = can(staff, "quotes") && ["draft", "sent"].includes(q.status);
  const url = quoteUrl(q.publicToken);
  const errors = q.aiCheck?.issues.some((x) => x.severity === "error");
  // a new editor (fresh state) each time the saved quote changes, e.g. after "Guardar cambios"
  const version = [q.id, q.status, q.notesEs, q.termsEs, q.notesEn, q.termsEn, q.validUntil, ...lines.map((l) => [l.id, l.kind, l.labelEs, l.description, l.labelEn, l.descriptionEn, l.qty, l.unitCents, l.optional, l.selected].join("|"))].join("~");
  // the review names the lines by their Spanish concept
  const issueText = (m: string) => {
    const l = locale === "en" && lines.find((x) => x.labelEn && m.includes(`“${x.labelEs}”`));
    return l ? tr(m).replace(`“${l.labelEs}”`, `“${l.labelEn}”`) : tr(m);
  };
  const hairManual = q.flags.includes("hair_manual");
  const subtitle = [
    fd(inq.weddingDate, "EEE d MMM yyyy"), d.dest?.name ?? inq.destinationOther ?? tr("destino por definir"), d.artist?.name ?? tr("artista por asignar"),
    tr("{n} sociales adicionales", { n: inq.extraSocials }),
    inq.hairInterest === "no" ? tr("sin peinado") : tr("peinado: {who}", { who: te("hairFor", inq.hairFor) }),
    ...(inq.readyByTime ? [tr("lista {time}", { time: inq.readyByTime.slice(0, 5) })] : []),
  ].join(" · ");
  const STATUS_NOTE: Record<string, string> = {
    draft: "La novia aún no la ve.", sent: "La novia ya tiene esta versión.", accepted: "La novia la aceptó.", superseded: "Reemplazada por una versión más nueva.",
  };

  const aside = (
    <>
      {can(staff, "quotes") && q.status !== "accepted" && (
        <section aria-label={tr("Enviar")} className="card p-5">
          <form action={sendQuoteAction} className="space-y-3">
            <input type="hidden" name="inquiryId" value={id} /><input type="hidden" name="quoteId" value={q.id} />
            <SubmitButton className="btn-primary min-h-11 w-full text-[15px] font-semibold" confirm={errors ? "La revisión encontró errores. ¿Enviar de todos modos?" : undefined}>{q.status === "sent" ? <T>Reenviar</T> : <T>Marcar como enviada</T>}</SubmitButton>
            <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" name="email" defaultChecked className="mt-0.5" /> <span><T>Avisar a la clienta</T> {emailOn && client?.email ? tr("por correo a {email}", { email: client.email }) : <T>por WhatsApp o Instagram</T>}</span></label>
          </form>
          <div className="mt-3 border-t border-line pt-3"><CopyButton text={url} label="Copiar enlace para WhatsApp" className="w-full" /></div>
          <p className="mt-2 text-xs text-muted"><T>Al enviar, las versiones anteriores quedan como “reemplazadas”.</T></p>
        </section>
      )}
      <section aria-label={tr("Revisión antes de enviar")} className="card p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold"><T>Revisión antes de enviar</T></h2>
          {can(staff, "quotes") && <form action={checkQuoteAction}><input type="hidden" name="inquiryId" value={id} /><input type="hidden" name="quoteId" value={q.id} /><SubmitButton className="btn-sm" pendingText="Revisando…"><T>Revisar</T></SubmitButton></form>}
        </div>
        <div className="mt-3">
          {q.aiCheck ? (
            q.aiCheck.issues.length ? (
              <ul className="space-y-1.5 text-[13px]">{q.aiCheck.issues.map((x, n) => <li key={n} className={x.severity === "error" ? "text-bad" : x.severity === "warning" ? "text-warn" : "text-muted"}>{x.severity === "error" ? "✖" : x.severity === "warning" ? "⚠" : "ℹ"} {issueText(x.message)}</li>)}</ul>
            ) : <p className="text-[13px] text-ok"><T>Todo se ve bien ✓</T></p>
          ) : <p className="text-[13px] text-muted"><T>Revisa cantidades, peinado, traslado y disponibilidad</T>{aiConfigured() ? <T> (reglas + IA)</T> : <T> (reglas; la IA se activa con la clave de Anthropic)</T>}.</p>}
          {q.aiCheck && <p className="mt-2 text-[11px] text-muted"><T>Revisado</T> {fdt(new Date(q.aiCheck.checkedAt))}</p>}
        </div>
      </section>
      {q.status === "accepted" && <section className="card p-5"><h2 className="text-[15px] font-semibold"><T>Aceptada</T></h2><p className="mt-1 text-[13px]"><T>La novia aceptó el</T> {q.acceptedAt ? fdt(q.acceptedAt) : ""}<T>. Revisa los pagos en la ficha de la novia.</T></p></section>}
    </>
  );

  return (
    <div className="mx-auto max-w-[1180px]">
      <Link href={`/brides/${id}`} className="inline-flex items-center gap-1 text-[13px] text-accent hover:underline"><Icon name="left" size={13} />{client?.fullName ?? tr("Novia")}</Link>
      <header className="mt-3 mb-5 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={q.status === "accepted" ? "ok" : q.status === "sent" ? "accent" : "neutral"}>{te("quoteStatus", q.status)}</Badge>
            {STATUS_NOTE[q.status] && <span className="text-xs text-muted"><T>{STATUS_NOTE[q.status]}</T></span>}
          </div>
          <h1 className="mt-2 text-[30px] leading-tight font-bold tracking-tight sm:text-[34px]">{tr("Cotización v{n}", { n: q.version })}</h1>
          <p className="mt-1 text-[15px] text-muted">{subtitle}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a className="btn min-h-9 px-4" href={withLang(`/quote/${q.publicToken}`, q.language)} target="_blank"><T>Vista de la novia</T></a>
          {(["es", "en"] as const).map((l) => (
            <a key={l} className="btn min-h-9 px-4" href={`/quote/${q.publicToken}/pdf?lang=${l}`} download title={tr(l === q.language ? "En el idioma de la novia" : "En el otro idioma")}>
              <Icon name="download" size={14} />{l === "es" ? <T>PDF en español</T> : <T>PDF en inglés</T>}{l === q.language && <span className="size-1.5 rounded-full bg-primary" />}
            </a>
          ))}
        </div>
      </header>
      <Flash sp={sp} />
      {q.flags.length > 0 && (
        <div className="mb-5 space-y-2">
          {q.flags.map((f) => (
            <div key={f} role="note" className="flex items-start gap-3 rounded-2xl bg-warn/10 px-4 py-3 text-[13px] text-warn">
              <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-warn text-xs font-bold text-white">!</span>
              <span className="pt-0.5 font-medium">{te("flag", f)}</span>
            </div>
          ))}
        </div>
      )}
      <QuoteEditor key={version} action={saveQuote} inquiryId={id} quoteId={q.id} currency={q.currency} editable={editable} hairManual={hairManual} sentNote={q.status === "sent"}
        lines={lines.map((l) => ({ id: l.id, kind: l.kind, labelEs: l.labelEs, description: l.description, labelEn: l.labelEn, descriptionEn: l.descriptionEn, qty: l.qty, unitCents: l.unitCents, optional: l.optional, selected: l.selected }))}
        notes={q.notesEs ?? ""} terms={q.termsEs ?? ""} notesEn={q.notesEn ?? ""} termsEn={q.termsEn ?? ""} quoteLang={q.language === "en" ? "en" : "es"} validUntil={q.validUntil ?? ""} aside={aside} />
    </div>
  );
}
