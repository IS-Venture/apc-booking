import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, ne } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { appointments, artists, bridalBookingArtists, bridalBookings, bridalInquiries, clients, conversations, destinations, quotes, staffUsers, type Stage } from "@/db/schema";
import { PageHeader, Flash, Card, Badge, Dl } from "@/components/ui";
import { SubmitButton, CopyButton } from "@/components/client";
import { updateInquiry, setStage, createQuote, newVersion } from "../actions";
import { bridalAvailabilityFor } from "@/lib/bridal/service";
import { installmentsFor, payUrl } from "@/lib/payments/service";
import { quoteUrl } from "@/lib/bridal/quotes";
import { RecordPaymentForm } from "../../payments/record-form";
import { money, fmtFor } from "@/lib/format";
import { pick, t } from "@/lib/i18n";
import { waLink, igLink } from "@/lib/messaging/rules";
import { renderTemplate } from "@/lib/templates";
import { messageTemplates } from "@/db/schema";
import { T, Opt } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { getSettings, howFoundLabel } from "@/lib/settings";
import { installmentLabel } from "@/lib/payments/labels";

const STAGES: Stage[] = ["new_inquiry", "quote_drafted", "quote_sent", "accepted", "deposit_paid", "balance_due", "paid_in_full", "wedding_done", "lost", "date_taken"];

export default async function InquiryPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const staff = await requireStaff("brides");
  const { tr, te, fd, fdt, locale } = await getStaffI18n();
  const d = await asStaff(staff.id, async (tx) => {
    const [i] = await tx.select().from(bridalInquiries).where(eq(bridalInquiries.id, id));
    if (!i) return null;
    const [client] = await tx.select().from(clients).where(eq(clients.id, i.clientId));
    const [booking] = await tx.select().from(bridalBookings).where(and(eq(bridalBookings.inquiryId, id), ne(bridalBookings.status, "cancelled")));
    const qs = await tx.select().from(quotes).where(eq(quotes.inquiryId, id)).orderBy(desc(quotes.version));
    const current = qs.find((q) => q.status === "accepted") ?? qs.find((q) => q.status === "sent") ?? qs[0];
    const inst = booking ? await installmentsFor(tx, "bridal_booking", booking.id) : current ? await installmentsFor(tx, "quote", current.id) : [];
    return {
      i, client, booking, qs, current, inst, settings: await getSettings(tx),
      team: booking ? await tx.select({ role: bridalBookingArtists.role, name: artists.name }).from(bridalBookingArtists).innerJoin(artists, eq(artists.id, bridalBookingArtists.artistId)).where(eq(bridalBookingArtists.bridalBookingId, booking.id)) : [],
      appts: booking ? await tx.select({ id: appointments.id, start: appointments.startsAt, end: appointments.endsAt, artist: artists.name }).from(appointments).innerJoin(artists, eq(artists.id, appointments.artistId)).where(eq(appointments.bridalBookingId, booking.id)) : [],
      sameDay: await tx.select({ i: bridalInquiries, name: clients.fullName }).from(bridalInquiries).innerJoin(clients, eq(clients.id, bridalInquiries.clientId)).where(and(eq(bridalInquiries.weddingDate, i.weddingDate), ne(bridalInquiries.id, id))),
      avail: await bridalAvailabilityFor(tx, { date: i.weddingDate, option: i.option, destinationId: i.destinationId, readyBy: i.readyByTime?.slice(0, 5) ?? null, extraSocials: i.extraSocials, excludeBookingId: booking?.id }),
      dests: await tx.select().from(destinations).orderBy(asc(destinations.sort)),
      staffList: await tx.select({ id: staffUsers.id, name: staffUsers.name }).from(staffUsers).where(and(eq(staffUsers.active, true), ne(staffUsers.role, "artist"))),
      conv: (await tx.select({ id: conversations.id }).from(conversations).where(eq(conversations.clientId, i.clientId)).limit(1))[0],
      tpl: (await tx.select().from(messageTemplates).where(eq(messageTemplates.key, "wa_date_taken")))[0],
      followTpl: (await tx.select().from(messageTemplates).where(eq(messageTemplates.key, "wa_quote_followup")))[0],
    };
  });
  if (!d) notFound();
  const { i, client, avail } = d;
  const dest = d.dests.find((x) => x.id === i.destinationId);
  const optionFree = i.option === "ana_paula" ? avail.avail.ana_paula.available : avail.avail.team.available;
  const other = i.option === "ana_paula" ? "team" : "ana_paula";
  const otherFree = other === "ana_paula" ? avail.avail.ana_paula.available : avail.avail.team.available;
  const lang = client?.language === "en" ? "en" : "es";
  const vars = { name: client?.fullName?.split(" ")[0], wedding_date: fmtFor(i.weddingDate, "dayMonth", lang).replace(/^\w+,? /, ""), option: t("option", i.option, lang), other_option: t("option", other, lang), quote_url: d.current ? quoteUrl(d.current.publicToken, lang) : "" };
  const tplBody = (x?: { bodyEs: string; bodyEn: string | null }) => (x ? pick(lang, x.bodyEs, x.bodyEn) : "");
  const waText = i.stage === "date_taken" && d.tpl ? renderTemplate(tplBody(d.tpl), vars) : d.current?.status === "sent" && d.followTpl ? renderTemplate(tplBody(d.followTpl), vars) : "";
  return (
    <>
      <PageHeader title={client?.fullName ?? tr("Novia")} subtitle={<span className="flex flex-wrap items-center gap-2">{fd(i.weddingDate, "EEEE d 'de' MMMM yyyy")} · {te("option", i.option)} <Badge tone="accent">{te("stage", i.stage)}</Badge>{lang === "en" && <Badge><T>Inglés</T></Badge>}</span>}
        actions={<Link href="/brides" className="btn"><T>← Novias</T></Link>} />
      <Flash sp={sp} />
      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <div className="space-y-4">
          <Card title="Cotizaciones" actions={can(staff.role, "quotes") && <form action={createQuote}><input type="hidden" name="id" value={i.id} /><SubmitButton className="btn-sm btn-primary" pendingText="Calculando…">{d.qs.length ? <T>Recalcular nueva versión</T> : <T>Generar cotización</T>}</SubmitButton></form>}>
            {d.qs.length ? (
              <table className="table"><thead><tr><th><T>Versión</T></th><th><T>Estado</T></th><th><T>Total</T></th><th><T>Vigencia</T></th><th></th></tr></thead><tbody>
                {d.qs.map((q) => (
                  <tr key={q.id}>
                    <td><Link className="link" href={`/brides/${i.id}/quotes/${q.id}`}>v{q.version}</Link></td>
                    <td><Badge tone={q.status === "accepted" ? "ok" : q.status === "sent" ? "accent" : "neutral"}>{te("quoteStatus", q.status)}</Badge>{q.flags.length > 0 && q.status === "draft" && <Badge tone="warn"><T>revisar</T></Badge>}</td>
                    <td>{money(q.totalCents, q.currency)}</td><td>{q.validUntil ? fd(q.validUntil) : "—"}</td>
                    <td className="space-x-2 text-right">
                      {["sent", "accepted"].includes(q.status) && <CopyButton text={quoteUrl(q.publicToken)} label="Copiar enlace" className="btn-sm" />}
                      {can(staff.role, "quotes") && <form action={newVersion} className="inline"><input type="hidden" name="inquiryId" value={i.id} /><input type="hidden" name="quoteId" value={q.id} /><SubmitButton className="btn-sm btn-ghost"><T>Copiar como nueva versión</T></SubmitButton></form>}
                    </td>
                  </tr>
                ))}
              </tbody></table>
            ) : <p className="text-sm text-muted"><T>Aún no hay cotización. “Generar” calcula todo con las reglas de precios (paquete, socials, peinado, traslado, hospedaje, extras).</T></p>}
          </Card>
          {(d.booking || d.inst.length > 0) && can(staff.role, "payments.view") && (
            <Card title={d.booking ? "Boda confirmada: pagos" : "Plan de pagos (aún sin anticipo)"}>
              <table className="table"><tbody>
                {d.inst.map((x) => (
                  <tr key={x.id}><td>{installmentLabel(x, locale)}</td><td>{fd(x.dueDate)}</td><td>{money(x.amountCents, x.currency)}</td><td>{money(x.paidCents)} <T>pagado</T></td>
                    <td><Badge tone={x.status === "paid" ? "ok" : x.status === "overdue" ? "bad" : "warn"}>{te("installmentStatus", x.status)}</Badge></td>
                    <td>{x.status !== "paid" && x.status !== "void" && <CopyButton text={payUrl(x.publicToken)} label="Enlace de pago" className="btn-sm" />}</td></tr>
                ))}
              </tbody></table>
              {can(staff.role, "payments.record") && <div className="mt-3"><RecordPaymentForm installments={d.inst.filter((x) => x.status !== "paid" && x.status !== "void").map((x) => ({ id: x.id, label: `${installmentLabel(x, locale)} (${money(x.amountCents - x.paidCents)})` }))} ret={`/brides/${i.id}`} /></div>}
            </Card>
          )}
          {d.booking && (
            <Card title="Equipo asignado">
              <ul className="text-sm">{d.team.map((m, n) => <li key={n}>{m.name} · {m.role === "lead" ? <T>principal</T> : m.role === "hair" ? <T>peinado</T> : <T>maquillaje</T>}</li>)}</ul>
              <div className="mt-2 text-sm">{d.appts.map((a) => <Link key={a.id} className="mr-3 link" href={`/calendar/${a.id}`}>{a.artist}: {fdt(a.start, "d MMM HH:mm")}–{fdt(a.end, "HH:mm")}</Link>)}</div>
              <p className="mt-2 text-xs text-muted"><T>Para cambiar de artista, abre la cita en el calendario y cámbiala; el sistema evita que se empalme.</T></p>
            </Card>
          )}
          <Card title="Datos de la boda">
            <form action={updateInquiry} className="grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="id" value={i.id} />
              <label><span className="label"><T>Fecha</T></span><input type="date" name="weddingDate" defaultValue={i.weddingDate} className="input" /></label>
              <label><span className="label"><T>Paquete</T></span><select name="option" defaultValue={i.option} className="input"><Opt value="ana_paula">Ana Paula</Opt><Opt value="team">Equipo APC</Opt></select></label>
              <label><span className="label"><T>Destino</T></span><select name="destinationId" defaultValue={i.destinationId ?? ""} className="input"><Opt value="">Otro / por definir</Opt>{d.dests.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
              <label><span className="label"><T>Otro destino</T></span><input name="destinationOther" defaultValue={i.destinationOther ?? ""} className="input" /></label>
              <label><span className="label"><T>Lugar (venue)</T></span><input name="venue" defaultValue={i.venue ?? ""} className="input" /></label>
              <label><span className="label"><T>Hora de estar lista</T></span><input type="time" name="readyByTime" defaultValue={i.readyByTime?.slice(0, 5) ?? ""} className="input" /></label>
              <label><span className="label"><T>Socials extra</T></span><input type="number" min={0} name="extraSocials" defaultValue={i.extraSocials} className="input" /></label>
              <label><span className="label"><T>Peinado</T></span><select name="hairInterest" defaultValue={i.hairInterest} className="input"><Opt value="yes">Sí</Opt><Opt value="unsure">Aún no sé</Opt><Opt value="no">No</Opt></select></label>
              <label><span className="label"><T>Siguiente acción</T></span><input name="nextAction" defaultValue={i.nextAction ?? ""} className="input" /></label>
              <label><span className="label"><T>Fecha de la acción</T></span><input type="date" name="nextActionAt" defaultValue={i.nextActionAt ? i.nextActionAt.toISOString().slice(0, 10) : ""} className="input" /></label>
              <label><span className="label"><T>Responsable</T></span><select name="assignedTo" defaultValue={i.assignedTo ?? ""} className="input"><option value="">—</option>{d.staffList.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
              <label className="sm:col-span-2"><span className="label"><T>Notas internas</T></span><textarea name="notes" rows={3} defaultValue={i.notes ?? ""} className="input" /></label>
              {Object.keys(i.answers).length > 0 && <div className="text-xs text-muted sm:col-span-2"><T>Respuestas del formulario:</T> {Object.entries(i.answers).map(([k, v]) => `${k}: ${String(v)}`).join(" · ")}</div>}
              <div className="sm:col-span-2"><SubmitButton className="btn-primary"><T>Guardar</T></SubmitButton> <span className="text-xs text-muted"><T>Al cambiar datos, genera una nueva versión de la cotización.</T></span></div>
            </form>
          </Card>
        </div>
        <div className="space-y-4">
          <Card title="Disponibilidad de la fecha">
            <Dl items={[
              ["Ana Paula", <Badge key="a" tone={avail.avail.ana_paula.available ? "ok" : "bad"}>{avail.avail.ana_paula.available ? <T>disponible</T> : avail.avail.ana_paula.reason === "daily_limit" ? <T>límite del día</T> : avail.avail.ana_paula.reason === "yearly_limit" ? <T>límite anual</T> : <T>ocupada</T>}</Badge>],
              ["Equipo", <Badge key="t" tone={avail.avail.team.available ? (avail.avail.team.fewSpots ? "warn" : "ok") : "bad"}>{avail.avail.team.freeArtistIds.length} <T>libres · se necesitan</T> {avail.avail.team.needed}</Badge>],
              ["Peinado", <Badge key="h" tone={avail.avail.hair.available ? "ok" : "warn"}>{avail.avail.hair.available ? <T>hay estilista</T> : <T>sin estilista libre</T>}</Badge>],
              ["Horario estimado", `${fdt(avail.window.start, "d MMM HH:mm")} – ${fdt(avail.window.end, "d MMM HH:mm")}`],
            ]} />
            {!d.booking && !optionFree && <p className="mt-2 text-sm text-bad"><T>La opción</T> {te("option", i.option)} <T>ya no tiene lugar ese día.</T>{otherFree ? ` ${tr("{option} sí está disponible.", { option: te("option", other) })}` : ""}</p>}
            <p className="mt-2 text-xs text-muted"><T>La fecha solo se aparta con el anticipo. Si dos novias pagan el mismo día, la primera gana y la otra se marca “Fecha ocupada”.</T></p>
            {d.sameDay.length > 0 && <div className="mt-2 text-sm"><div className="label"><T>Otras novias ese día</T></div>{d.sameDay.map((x) => <Link key={x.i.id} className="block link" href={`/brides/${x.i.id}`}>{x.name} · {te("stage", x.i.stage)}</Link>)}</div>}
          </Card>
          <Card title="Contacto">
            <Dl items={[["Nombre", client?.fullName], ["WhatsApp", client?.phoneE164], ["Instagram", client?.instagramHandle && `@${client.instagramHandle}`], ["Correo", client?.email], ["Cómo nos conoció", i.howFound && howFoundLabel(d.settings, i.howFound, locale)], ["Destino", dest?.name ?? i.destinationOther]]} />
            <div className="mt-3 flex flex-wrap gap-2">
              {client?.phoneE164 && <a className="btn btn-sm" href={waLink(client.phoneE164, waText || undefined)} target="_blank">{waText ? <T>WhatsApp con mensaje</T> : "WhatsApp"}</a>}
              {client?.instagramHandle && <a className="btn btn-sm" href={igLink(client.instagramHandle)} target="_blank">Instagram</a>}
              {d.conv && <Link className="btn btn-sm" href={`/inbox/${d.conv.id}`}><T>Conversación</T></Link>}
              {client && <Link className="btn btn-sm" href={`/clients/${client.id}`}><T>Ficha</T></Link>}
            </div>
          </Card>
          <Card title="Etapa">
            <form action={setStage} className="space-y-2">
              <input type="hidden" name="id" value={i.id} />
              <select name="stage" defaultValue={i.stage} className="input">{STAGES.map((s) => <option key={s} value={s}>{te("stage", s)}</option>)}</select>
              <input name="lostReason" placeholder={tr("Motivo (si se perdió)")} defaultValue={i.lostReason ?? ""} className="input" />
              <SubmitButton><T>Cambiar etapa</T></SubmitButton>
            </form>
            <p className="mt-2 text-xs text-muted"><T>La mayoría de los cambios de etapa son automáticos (enviar cotización, aceptar, pagos).</T></p>
          </Card>
        </div>
      </div>
    </>
  );
}
