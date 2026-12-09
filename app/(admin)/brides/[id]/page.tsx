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
import { fmtDate, fmtDateTime, money } from "@/lib/format";
import { t } from "@/lib/i18n";
import { waLink, igLink } from "@/lib/messaging/rules";
import { renderTemplate } from "@/lib/templates";
import { messageTemplates } from "@/db/schema";

const STAGES: Stage[] = ["new_inquiry", "quote_drafted", "quote_sent", "accepted", "deposit_paid", "balance_due", "paid_in_full", "wedding_done", "lost", "date_taken"];

export default async function InquiryPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const staff = await requireStaff("brides");
  const d = await asStaff(staff.id, async (tx) => {
    const [i] = await tx.select().from(bridalInquiries).where(eq(bridalInquiries.id, id));
    if (!i) return null;
    const [client] = await tx.select().from(clients).where(eq(clients.id, i.clientId));
    const [booking] = await tx.select().from(bridalBookings).where(and(eq(bridalBookings.inquiryId, id), ne(bridalBookings.status, "cancelled")));
    const qs = await tx.select().from(quotes).where(eq(quotes.inquiryId, id)).orderBy(desc(quotes.version));
    const current = qs.find((q) => q.status === "accepted") ?? qs.find((q) => q.status === "sent") ?? qs[0];
    const inst = booking ? await installmentsFor(tx, "bridal_booking", booking.id) : current ? await installmentsFor(tx, "quote", current.id) : [];
    return {
      i, client, booking, qs, current, inst,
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
  const vars = { name: client?.fullName?.split(" ")[0], wedding_date: fmtDate(i.weddingDate, "d 'de' MMMM"), option: t("option", i.option), other_option: t("option", other), quote_url: d.current ? quoteUrl(d.current.publicToken) : "" };
  const waText = i.stage === "date_taken" && d.tpl ? renderTemplate(d.tpl.bodyEs, vars) : d.current?.status === "sent" && d.followTpl ? renderTemplate(d.followTpl.bodyEs, vars) : "";
  return (
    <>
      <PageHeader title={client?.fullName ?? "Novia"} subtitle={<span className="flex flex-wrap items-center gap-2">{fmtDate(i.weddingDate, "EEEE d 'de' MMMM yyyy")} · {t("option", i.option)} <Badge tone="accent">{t("stage", i.stage)}</Badge></span>}
        actions={<Link href="/brides" className="btn">← Novias</Link>} />
      <Flash sp={sp} />
      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <div className="space-y-4">
          <Card title="Cotizaciones" actions={can(staff.role, "quotes") && <form action={createQuote}><input type="hidden" name="id" value={i.id} /><SubmitButton className="btn-sm btn-primary" pendingText="Calculando…">{d.qs.length ? "Recalcular nueva versión" : "Generar cotización"}</SubmitButton></form>}>
            {d.qs.length ? (
              <table className="table"><thead><tr><th>Versión</th><th>Estado</th><th>Total</th><th>Vigencia</th><th></th></tr></thead><tbody>
                {d.qs.map((q) => (
                  <tr key={q.id}>
                    <td><Link className="link" href={`/brides/${i.id}/quotes/${q.id}`}>v{q.version}</Link></td>
                    <td><Badge tone={q.status === "accepted" ? "ok" : q.status === "sent" ? "accent" : "neutral"}>{t("quoteStatus", q.status)}</Badge>{q.flags.length > 0 && q.status === "draft" && <Badge tone="warn">revisar</Badge>}</td>
                    <td>{money(q.totalCents, q.currency)}</td><td>{q.validUntil ? fmtDate(q.validUntil) : "—"}</td>
                    <td className="space-x-2 text-right">
                      {["sent", "accepted"].includes(q.status) && <CopyButton text={quoteUrl(q.publicToken)} label="Copiar enlace" className="btn-sm" />}
                      {can(staff.role, "quotes") && <form action={newVersion} className="inline"><input type="hidden" name="inquiryId" value={i.id} /><input type="hidden" name="quoteId" value={q.id} /><SubmitButton className="btn-sm btn-ghost">Copiar como nueva versión</SubmitButton></form>}
                    </td>
                  </tr>
                ))}
              </tbody></table>
            ) : <p className="text-sm text-muted">Aún no hay cotización. “Generar” calcula todo con las reglas de precios (paquete, socials, peinado, traslado, hospedaje, extras).</p>}
          </Card>
          {(d.booking || d.inst.length > 0) && can(staff.role, "payments.view") && (
            <Card title={d.booking ? "Boda confirmada: pagos" : "Plan de pagos (aún sin anticipo)"}>
              <table className="table"><tbody>
                {d.inst.map((x) => (
                  <tr key={x.id}><td>{x.labelEs}</td><td>{fmtDate(x.dueDate)}</td><td>{money(x.amountCents, x.currency)}</td><td>{money(x.paidCents)} pagado</td>
                    <td><Badge tone={x.status === "paid" ? "ok" : x.status === "overdue" ? "bad" : "warn"}>{t("installmentStatus", x.status)}</Badge></td>
                    <td>{x.status !== "paid" && x.status !== "void" && <CopyButton text={payUrl(x.publicToken)} label="Enlace de pago" className="btn-sm" />}</td></tr>
                ))}
              </tbody></table>
              {can(staff.role, "payments.record") && <div className="mt-3"><RecordPaymentForm installments={d.inst.filter((x) => x.status !== "paid" && x.status !== "void").map((x) => ({ id: x.id, label: `${x.labelEs} (${money(x.amountCents - x.paidCents)})` }))} ret={`/brides/${i.id}`} /></div>}
            </Card>
          )}
          {d.booking && (
            <Card title="Equipo asignado">
              <ul className="text-sm">{d.team.map((m, n) => <li key={n}>{m.name} · {m.role === "lead" ? "principal" : m.role === "hair" ? "peinado" : "maquillaje"}</li>)}</ul>
              <div className="mt-2 text-sm">{d.appts.map((a) => <Link key={a.id} className="mr-3 link" href={`/calendar/${a.id}`}>{a.artist}: {fmtDateTime(a.start, "d MMM HH:mm")}–{fmtDateTime(a.end, "HH:mm")}</Link>)}</div>
              <p className="mt-2 text-xs text-muted">Para cambiar de artista, abre la cita en el calendario y cámbiala; el sistema evita que se empalme.</p>
            </Card>
          )}
          <Card title="Datos de la boda">
            <form action={updateInquiry} className="grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="id" value={i.id} />
              <label><span className="label">Fecha</span><input type="date" name="weddingDate" defaultValue={i.weddingDate} className="input" /></label>
              <label><span className="label">Paquete</span><select name="option" defaultValue={i.option} className="input"><option value="ana_paula">Ana Paula</option><option value="team">Equipo APC</option></select></label>
              <label><span className="label">Destino</span><select name="destinationId" defaultValue={i.destinationId ?? ""} className="input"><option value="">Otro / por definir</option>{d.dests.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
              <label><span className="label">Otro destino</span><input name="destinationOther" defaultValue={i.destinationOther ?? ""} className="input" /></label>
              <label><span className="label">Lugar (venue)</span><input name="venue" defaultValue={i.venue ?? ""} className="input" /></label>
              <label><span className="label">Hora de estar lista</span><input type="time" name="readyByTime" defaultValue={i.readyByTime?.slice(0, 5) ?? ""} className="input" /></label>
              <label><span className="label">Socials extra</span><input type="number" min={0} name="extraSocials" defaultValue={i.extraSocials} className="input" /></label>
              <label><span className="label">Peinado</span><select name="hairInterest" defaultValue={i.hairInterest} className="input"><option value="yes">Sí</option><option value="unsure">Aún no sé</option><option value="no">No</option></select></label>
              <label><span className="label">Siguiente acción</span><input name="nextAction" defaultValue={i.nextAction ?? ""} className="input" /></label>
              <label><span className="label">Fecha de la acción</span><input type="date" name="nextActionAt" defaultValue={i.nextActionAt ? i.nextActionAt.toISOString().slice(0, 10) : ""} className="input" /></label>
              <label><span className="label">Responsable</span><select name="assignedTo" defaultValue={i.assignedTo ?? ""} className="input"><option value="">—</option>{d.staffList.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
              <label className="sm:col-span-2"><span className="label">Notas internas</span><textarea name="notes" rows={3} defaultValue={i.notes ?? ""} className="input" /></label>
              {Object.keys(i.answers).length > 0 && <div className="text-xs text-muted sm:col-span-2">Respuestas del formulario: {Object.entries(i.answers).map(([k, v]) => `${k}: ${String(v)}`).join(" · ")}</div>}
              <div className="sm:col-span-2"><SubmitButton className="btn-primary">Guardar</SubmitButton> <span className="text-xs text-muted">Al cambiar datos, genera una nueva versión de la cotización.</span></div>
            </form>
          </Card>
        </div>
        <div className="space-y-4">
          <Card title="Disponibilidad de la fecha">
            <Dl items={[
              ["Ana Paula", <Badge key="a" tone={avail.avail.ana_paula.available ? "ok" : "bad"}>{avail.avail.ana_paula.available ? "disponible" : avail.avail.ana_paula.reason === "daily_limit" ? "límite del día" : avail.avail.ana_paula.reason === "yearly_limit" ? "límite anual" : "ocupada"}</Badge>],
              ["Equipo", <Badge key="t" tone={avail.avail.team.available ? (avail.avail.team.fewSpots ? "warn" : "ok") : "bad"}>{avail.avail.team.freeArtistIds.length} libres · se necesitan {avail.avail.team.needed}</Badge>],
              ["Peinado", <Badge key="h" tone={avail.avail.hair.available ? "ok" : "warn"}>{avail.avail.hair.available ? "hay estilista" : "sin estilista libre"}</Badge>],
              ["Horario estimado", `${fmtDateTime(avail.window.start, "d MMM HH:mm")} – ${fmtDateTime(avail.window.end, "d MMM HH:mm")}`],
            ]} />
            {!d.booking && !optionFree && <p className="mt-2 text-sm text-bad">La opción {t("option", i.option)} ya no tiene lugar ese día.{otherFree ? ` ${t("option", other)} sí está disponible.` : ""}</p>}
            <p className="mt-2 text-xs text-muted">La fecha solo se aparta con el anticipo. Si dos novias pagan el mismo día, la primera gana y la otra se marca “Fecha ocupada”.</p>
            {d.sameDay.length > 0 && <div className="mt-2 text-sm"><div className="label">Otras novias ese día</div>{d.sameDay.map((x) => <Link key={x.i.id} className="block link" href={`/brides/${x.i.id}`}>{x.name} · {t("stage", x.i.stage)}</Link>)}</div>}
          </Card>
          <Card title="Contacto">
            <Dl items={[["Nombre", client?.fullName], ["WhatsApp", client?.phoneE164], ["Instagram", client?.instagramHandle && `@${client.instagramHandle}`], ["Correo", client?.email], ["Cómo nos conoció", i.howFound], ["Destino", dest?.name ?? i.destinationOther]]} />
            <div className="mt-3 flex flex-wrap gap-2">
              {client?.phoneE164 && <a className="btn btn-sm" href={waLink(client.phoneE164, waText || undefined)} target="_blank">{waText ? "WhatsApp con mensaje" : "WhatsApp"}</a>}
              {client?.instagramHandle && <a className="btn btn-sm" href={igLink(client.instagramHandle)} target="_blank">Instagram</a>}
              {d.conv && <Link className="btn btn-sm" href={`/inbox/${d.conv.id}`}>Conversación</Link>}
              {client && <Link className="btn btn-sm" href={`/clients/${client.id}`}>Ficha</Link>}
            </div>
          </Card>
          <Card title="Etapa">
            <form action={setStage} className="space-y-2">
              <input type="hidden" name="id" value={i.id} />
              <select name="stage" defaultValue={i.stage} className="input">{STAGES.map((s) => <option key={s} value={s}>{t("stage", s)}</option>)}</select>
              <input name="lostReason" placeholder="Motivo (si se perdió)" defaultValue={i.lostReason ?? ""} className="input" />
              <SubmitButton>Cambiar etapa</SubmitButton>
            </form>
            <p className="mt-2 text-xs text-muted">La mayoría de los cambios de etapa son automáticos (enviar cotización, aceptar, pagos).</p>
          </Card>
        </div>
      </div>
    </>
  );
}
