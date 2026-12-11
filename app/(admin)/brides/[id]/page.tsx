import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, ne } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { appointments, artists, bridalBookingArtists, bridalInquiries, bridalInquiryArtists, clients, destinations, quotes, staffUsers, type Stage } from "@/db/schema";
import { PageHeader, Flash, Card, Badge, Dl } from "@/components/ui";
import { SubmitButton, CopyButton } from "@/components/client";
import { updateInquiry, setStage, createQuote, newVersion, assignArtists } from "../actions";
import { inquiryDay, issueText, type ArtistRow } from "@/lib/bridal/service";
import { isAnaPaula, pickHairArtist, splitEvenly, suggestHairHelpers, suggestSocialArtists, type ArtistDayStatus } from "@/lib/availability/bridal";
import { installmentsFor, payUrl } from "@/lib/payments/service";
import { quoteUrl } from "@/lib/bridal/quotes";
import { RecordPaymentForm } from "../../payments/record-form";
import { money, fmtFor } from "@/lib/format";
import { pick } from "@/lib/i18n";
import { waLink } from "@/lib/messaging/rules";
import { chatsFor } from "@/lib/clients/chats";
import { ChatLinks } from "@/components/chat-links";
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
    const settings = await getSettings(tx);
    const day = await inquiryDay(tx, i, settings);
    const booking = day.booking;
    const qs = await tx.select().from(quotes).where(eq(quotes.inquiryId, id)).orderBy(desc(quotes.version));
    const current = qs.find((q) => q.status === "accepted") ?? qs.find((q) => q.status === "sent") ?? qs[0];
    const inst = booking ? await installmentsFor(tx, "bridal_booking", booking.id) : current ? await installmentsFor(tx, "quote", current.id) : [];
    return {
      i, client, booking, qs, current, inst, settings, day,
      team: booking ? await tx.select({ role: bridalBookingArtists.role, name: artists.name }).from(bridalBookingArtists).innerJoin(artists, eq(artists.id, bridalBookingArtists.artistId)).where(eq(bridalBookingArtists.bridalBookingId, booking.id)) : [],
      appts: booking ? await tx.select({ id: appointments.id, start: appointments.startsAt, end: appointments.endsAt, artist: artists.name }).from(appointments).innerJoin(artists, eq(artists.id, appointments.artistId)).where(eq(appointments.bridalBookingId, booking.id)) : [],
      sameDay: await tx.select({ i: bridalInquiries, name: clients.fullName, artist: artists.name }).from(bridalInquiries).innerJoin(clients, eq(clients.id, bridalInquiries.clientId))
        .leftJoin(artists, eq(artists.id, bridalInquiries.artistId)).where(and(eq(bridalInquiries.weddingDate, i.weddingDate), ne(bridalInquiries.id, id))),
      sameDayHelpers: await tx.select({ inquiryId: bridalInquiryArtists.inquiryId, name: artists.name }).from(bridalInquiryArtists).innerJoin(artists, eq(artists.id, bridalInquiryArtists.artistId))
        .innerJoin(bridalInquiries, eq(bridalInquiries.id, bridalInquiryArtists.inquiryId)).where(and(eq(bridalInquiries.weddingDate, i.weddingDate), ne(bridalInquiries.id, id))),
      dests: await tx.select().from(destinations).orderBy(asc(destinations.sort)),
      staffList: await tx.select({ id: staffUsers.id, name: staffUsers.name }).from(staffUsers).where(and(eq(staffUsers.active, true), ne(staffUsers.role, "artist"))),
      chats: can(staff.role, "inbox") ? (await chatsFor(tx, [i.clientId]))[i.clientId] : undefined,
      tpl: (await tx.select().from(messageTemplates).where(eq(messageTemplates.key, "wa_date_taken")))[0],
      followTpl: (await tx.select().from(messageTemplates).where(eq(messageTemplates.key, "wa_quote_followup")))[0],
    };
  });
  if (!d) notFound();
  const { i, client, day } = d;
  const st = day.day.status;
  const byId = (aid: string | null) => day.artists.find((a) => a.id === aid) ?? null;
  const lead = byId(i.artistId);
  const requested = byId(i.requestedArtistId);
  const dest = d.dests.find((x) => x.id === i.destinationId);
  const leadFree = !!lead && !!st[lead.id]?.free;
  // other artists offered to brides who are free that day (for the "date taken" message)
  const freeOthers = day.artists.filter((a) => a.id !== i.artistId && a.bridal?.offered && day.day.leads.includes(a.id)).map((a) => a.name);
  const lang = client?.language === "en" ? "en" : "es";
  const vars = { name: client?.fullName?.split(" ")[0], wedding_date: fmtFor(i.weddingDate, "dayMonth", lang).replace(/^\w+,? /, ""), option: lead?.name ?? "", other_option: freeOthers.join(lang === "en" ? " or " : " o "), quote_url: d.current ? quoteUrl(d.current.publicToken, lang) : "" };
  const names = Object.fromEntries(day.artists.map((a) => [a.id, a.name]));
  const issues = day.issues.map((x) => tr(issueText(x, names)));
  // what staff see next to each artist in the pickers
  const REASON = { inactive: "inactiva", busy: "ocupada", booked: "en otra boda", daily_limit: "límite del día", yearly_limit: "límite del año" } as const;
  // one artist does one thing per wedding: an option says when she already has another role here
  const ROLE = { lead: "ya es la artista de la novia", social: "ya hace socials", hair: "ya hace peinado" } as const;
  const label = (a: ArtistRow, self?: { role: keyof typeof ROLE; n?: number }) => {
    const x: ArtistDayStatus | undefined = st[a.id];
    const parts = [x?.free ? tr("libre") : tr(REASON[x?.reason ?? "busy"])];
    const pending = (x?.pending ?? []).map((p) => day.pendingNames[p]).filter(Boolean);
    if (pending.length) parts.push(tr("cotización pendiente: {names}", { names: pending.join(", ") }));
    const other = self?.role !== "lead" && a.id === i.artistId ? "lead"
      : socialPicks.some((v, n) => v === a.id && !(self?.role === "social" && self.n === n)) ? "social"
      : hairAll.some((v, n) => v === a.id && !(self?.role === "hair" && (self.n ?? 0) === n)) ? "hair" : null;
    if (other) parts.push(tr(ROLE[other]));
    return `${a.name} · ${parts.join(" · ")}`;
  };
  const savedHelpers = day.assignment.hairHelperIds ?? [];
  const active = day.artists.filter((a) => a.active || [i.artistId, ...day.assignment.socialIds, day.assignment.hairId, ...savedHelpers].includes(a.id));
  const leadOpts = active.filter((a) => a.skills.includes("makeup"));
  const socialOpts = active.filter((a) => a.skills.includes("makeup") && !isAnaPaula(a));
  const hairOpts = active.filter((a) => a.skills.includes("hair"));
  const suggested = suggestSocialArtists(day.day, day.socialArtists, [i.artistId ?? "", ...day.assignment.socialIds, day.assignment.hairId ?? ""]);
  const socialPicks = Array.from({ length: Math.max(day.socialArtists, day.assignment.socialIds.length) }, (_, n) => day.assignment.socialIds[n] ?? suggested.shift() ?? "");
  // hair: the saved artist, else a free one with no other role here (staff confirm)
  // how many socials each additional artist does: what is saved, else the bride's socials split evenly
  const saved = day.assignment.socialCounts ?? [];
  const socialCounts = saved.length === socialPicks.length && saved.reduce((x, y) => x + y, 0) === i.extraSocials ? saved : splitEvenly(i.extraSocials, socialPicks.length);
  const hairPick = i.hairInterest === "no" ? "" : day.assignment.hairId ?? pickHairArtist(day.day, [i.artistId ?? "", ...socialPicks]) ?? "";
  // additional hairstylists for many hair guests: the saved ones, else free ones (staff confirm)
  const helperSuggest = suggestHairHelpers(day.day, day.hairHelpers, [i.artistId ?? "", ...socialPicks, hairPick, ...savedHelpers]);
  const hairHelperPicks = i.hairInterest === "no" ? [] : Array.from({ length: Math.max(day.hairHelpers, savedHelpers.length) }, (_, n) => savedHelpers[n] ?? helperSuggest.shift() ?? "");
  const hairAll = [hairPick, ...hairHelperPicks];
  const unsavedSuggestion = socialPicks.some((x, n) => x && x !== day.assignment.socialIds[n]) || (!!hairPick && hairPick !== day.assignment.hairId) || hairHelperPicks.some((x, n) => x && x !== savedHelpers[n]);
  const helpersOf = (iid: string) => d.sameDayHelpers.filter((h) => h.inquiryId === iid).map((h) => h.name);
  const tplBody = (x?: { bodyEs: string; bodyEn: string | null }) => (x ? pick(lang, x.bodyEs, x.bodyEn) : "");
  const waText = i.stage === "date_taken" && d.tpl ? renderTemplate(tplBody(d.tpl), vars) : d.current?.status === "sent" && d.followTpl ? renderTemplate(tplBody(d.followTpl), vars) : "";
  return (
    <>
      <PageHeader title={client?.fullName ?? tr("Novia")} subtitle={<span className="flex flex-wrap items-center gap-2">{fd(i.weddingDate, "EEEE d 'de' MMMM yyyy")} · {lead?.name ?? tr("Cualquier artista (por asignar)")} <Badge tone="accent">{te("stage", i.stage)}</Badge>{lang === "en" && <Badge><T>Inglés</T></Badge>}</span>}
        actions={<><ChatLinks phone={client?.phoneE164} instagram={client?.instagramHandle} chats={d.chats} inbox={can(staff.role, "inbox")} /><Link href="/brides" className="btn"><T>← Novias</T></Link></>} />
      <Flash sp={sp} />
      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <div className="space-y-4">
          <Card title="Artistas" id="artistas">
            <p className="text-sm"><T>La novia pidió:</T> <strong>{requested?.name ?? tr("Cualquier artista del equipo")}</strong>
              {requested && lead && requested.id !== lead.id && <span className="text-warn"> · {tr("cotización con {name}", { name: lead.name })}</span>}</p>
            <form action={assignArtists} className="mt-3 grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="id" value={i.id} />
              <label className="sm:col-span-2"><span className="label"><T>Artista de la novia</T></span>
                <select name="leadId" defaultValue={i.artistId ?? ""} className="input">
                  <option value="">{tr("— Elegir artista —")}</option>
                  {leadOpts.map((a) => <option key={a.id} value={a.id}>{label(a, { role: "lead" })}</option>)}
                </select>
              </label>
              {socialPicks.map((v, n) => (
                <div key={n} className="flex gap-2">
                  <label className="min-w-0 flex-1"><span className="label">{tr("Artista para socials {n}", { n: n + 1 })}</span>
                    <select name="socialId" defaultValue={v} className="input">
                      <option value="">{tr("— Elegir artista —")}</option>
                      {socialOpts.map((a) => <option key={a.id} value={a.id}>{label(a, { role: "social", n })}</option>)}
                    </select>
                  </label>
                  <label className="w-20"><span className="label"><T>Socials</T></span>
                    <input type="number" name="socialCount" min={0} defaultValue={socialCounts[n] ?? 0} className="input" />
                  </label>
                </div>
              ))}
              {i.hairInterest !== "no" && (
                <label><span className="label"><T>Peinado</T></span>
                  <select name="hairId" defaultValue={hairPick} className="input">
                    <option value="">{tr("— Elegir artista —")}</option>
                    {hairOpts.map((a) => <option key={a.id} value={a.id}>{label(a, { role: "hair", n: 0 })}</option>)}
                  </select>
                </label>
              )}
              {hairHelperPicks.map((v, n) => (
                <label key={`h${n}`}><span className="label">{tr("Peinadora adicional {n}", { n: n + 1 })}</span>
                  <select name="hairHelperId" defaultValue={v} className="input">
                    <option value="">{tr("— Elegir artista —")}</option>
                    {hairOpts.map((a) => <option key={a.id} value={a.id}>{label(a, { role: "hair", n: n + 1 })}</option>)}
                  </select>
                </label>
              ))}
              <div className="sm:col-span-2 space-y-1 text-xs text-muted">
                <p>{i.extraSocials > 0
                  ? tr("{n} socials adicionales: los hacen artistas adicionales, de {min} a {max} cada una. Escribe cuántos hace cada una; la suma pasa a ser el número de socials de la novia.", { n: i.extraSocials, min: d.settings["bridal.social_artist_min"], max: d.settings["bridal.social_artist_max"] })
                  : tr("Sin socials adicionales: solo la artista de la novia.")}</p>
                {i.hairInterest !== "no" && <p>{day.hairHelpers > 0
                  ? tr("{n} invitadas con peinado: la peinadora de la novia hace los del paquete y {k} peinadora(s) adicional(es) hacen los demás.", { n: i.hairSocials, k: day.hairHelpers })
                  : tr("{n} invitadas con peinado: las hace la peinadora de la novia (hasta {max}).", { n: i.hairSocials, max: d.settings["bridal.hair_lead_max_socials"] })}</p>}
                {unsavedSuggestion && <p className="text-warn"><T>Sugerencia con artistas libres: revisa y guarda.</T></p>}
                <p><T>Cada artista hace una sola cosa en la boda (novia, socials o peinado). La cotización nombra a quien hace los socials y el peinado.</T></p>
                <p><T>Su calendario se bloquea al pagar el anticipo. Antes, otras cotizaciones de ese día con las mismas artistas se muestran como “cotización pendiente”.</T></p>
              </div>
              <div className="sm:col-span-2"><SubmitButton className="btn-primary"><T>Guardar artistas</T></SubmitButton></div>
            </form>
            {issues.length > 0 && <ul className="mt-3 list-inside list-disc text-sm text-bad">{issues.map((x) => <li key={x}>{x}</li>)}</ul>}
          </Card>
          <Card title="Cotizaciones" actions={can(staff.role, "quotes") && <form action={createQuote}><input type="hidden" name="id" value={i.id} /><SubmitButton className="btn-sm btn-primary" pendingText="Calculando…" disabled={issues.length > 0}>{d.qs.length ? <T>Recalcular nueva versión</T> : <T>Generar cotización</T>}</SubmitButton></form>}>
            {d.qs.length ? (
              <div className="table-wrap"><table className="table"><thead><tr><th><T>Versión</T></th><th><T>Estado</T></th><th><T>Total</T></th><th><T>Vigencia</T></th><th></th></tr></thead><tbody>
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
              </tbody></table></div>
            ) : <p className="text-sm text-muted">{issues.length ? <T>Asigna primero las artistas (arriba); luego “Generar” calcula la cotización.</T> : <T>Aún no hay cotización. “Generar” calcula todo con las reglas de precios (paquete, socials, peinado, traslado, hospedaje, extras).</T>}</p>}
          </Card>
          {(d.booking || d.inst.length > 0) && can(staff.role, "payments.view") && (
            <Card title={d.booking ? "Boda confirmada: pagos" : "Plan de pagos (aún sin anticipo)"}>
              <div className="table-wrap"><table className="table"><tbody>
                {d.inst.map((x) => (
                  <tr key={x.id}><td>{installmentLabel(x, locale)}</td><td>{fd(x.dueDate)}</td><td>{money(x.amountCents, x.currency)}</td><td>{money(x.paidCents)} <T>pagado</T></td>
                    <td><Badge tone={x.status === "paid" ? "ok" : x.status === "overdue" ? "bad" : "warn"}>{te("installmentStatus", x.status)}</Badge></td>
                    <td>{x.status !== "paid" && x.status !== "void" && <CopyButton text={payUrl(x.publicToken)} label="Enlace de pago" className="btn-sm" />}</td></tr>
                ))}
              </tbody></table></div>
              {can(staff.role, "payments.record") && <div className="mt-3"><RecordPaymentForm installments={d.inst.filter((x) => x.status !== "paid" && x.status !== "void").map((x) => ({ id: x.id, label: `${installmentLabel(x, locale)} (${money(x.amountCents - x.paidCents)})` }))} ret={`/brides/${i.id}`} /></div>}
            </Card>
          )}
          {d.booking && (
            <Card title="Equipo asignado">
              <ul className="text-sm">{d.team.map((m, n) => <li key={n}>{m.name} · {m.role === "lead" ? <T>principal</T> : m.role === "hair" ? <T>peinado</T> : <T>socials adicionales</T>}</li>)}</ul>
              <div className="mt-2 text-sm">{d.appts.map((a) => <Link key={a.id} className="mr-3 link" href={`/calendar/${a.id}`}>{a.artist}: {fdt(a.start, "d MMM HH:mm")}–{fdt(a.end, "HH:mm")}</Link>)}</div>
              <p className="mt-2 text-xs text-muted"><T>Para cambiar de artista, cámbiala en “Artistas”: el calendario se actualiza y el sistema evita que se empalme.</T></p>
            </Card>
          )}
          <Card title="Datos de la boda">
            <form action={updateInquiry} className="grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="id" value={i.id} />
              <label><span className="label"><T>Fecha</T></span><input type="date" name="weddingDate" defaultValue={i.weddingDate} className="input" /></label>
              <label><span className="label"><T>Destino</T></span><select name="destinationId" defaultValue={i.destinationId ?? ""} className="input"><Opt value="">Otro / por definir</Opt>{d.dests.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
              <label><span className="label"><T>Otro destino</T></span><input name="destinationOther" defaultValue={i.destinationOther ?? ""} className="input" /></label>
              <label><span className="label"><T>Lugar (venue)</T></span><input name="venue" defaultValue={i.venue ?? ""} className="input" /></label>
              <label><span className="label"><T>Hora de estar lista</T></span><input type="time" name="readyByTime" defaultValue={i.readyByTime?.slice(0, 5) ?? ""} className="input" /></label>
              <label><span className="label"><T>Socials adicionales</T></span><input type="number" min={0} name="extraSocials" defaultValue={i.extraSocials} className="input" /></label>
              <label><span className="label"><T>Peinado</T></span><select name="hairInterest" defaultValue={i.hairInterest} className="input"><Opt value="yes">Sí</Opt><Opt value="unsure">Aún no sé</Opt><Opt value="no">No</Opt></select></label>
              <label><span className="label"><T>Invitadas con peinado</T></span><input type="number" min={0} name="hairSocials" defaultValue={i.hairSocials} className="input" /></label>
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
              ["Artista de la novia", lead ? <Badge key="l" tone={leadFree ? "ok" : "bad"}>{lead.name} · {leadFree ? tr("libre") : tr(REASON[st[lead.id]?.reason ?? "busy"])}</Badge> : <Badge key="l" tone="warn"><T>por asignar</T></Badge>],
              ["Cotización pendiente", (lead && st[lead.id]?.pending.length) ? <span key="p" className="text-warn">{st[lead.id].pending.map((p) => day.pendingNames[p]).join(", ")}</span> : "—"],
              ["Dónde se arregla", tr(day.location === "studio" ? "En el estudio" : day.location === "travel" ? "Otra ciudad" : "Guadalajara")],
              ["Socials adicionales", `${i.extraSocials} · ${tr("{n} libres", { n: day.day.social.freeArtistIds.filter((x) => x !== i.artistId).length })}`],
              ["Peinado", <Badge key="h" tone={day.day.hair.available ? "ok" : "warn"}>{day.day.hair.available ? tr("hay estilista · {n} invitadas", { n: i.hairSocials }) : <T>sin estilista libre</T>}</Badge>],
              ["Horario estimado", `${fdt(day.window.start, "d MMM HH:mm")} – ${fdt(day.window.end, "d MMM HH:mm")}`],
            ]} />
            {!d.booking && lead && !leadFree && <p className="mt-2 text-sm text-bad">{tr("{name} ya no está libre ese día.", { name: lead.name })} {freeOthers.length > 0 && tr("Libres: {names}", { names: freeOthers.join(", ") })}</p>}
            <p className="mt-2 text-xs text-muted"><T>La fecha solo se aparta con el anticipo. Si dos novias pagan el mismo día, la primera gana y la otra se marca “Fecha ocupada”.</T></p>
            {d.sameDay.length > 0 && <div className="mt-2 text-sm"><div className="label"><T>Otras novias ese día</T></div>{d.sameDay.map((x) => <Link key={x.i.id} className="block link" href={`/brides/${x.i.id}`}>{x.name} · {[x.artist ?? tr("por asignar"), ...helpersOf(x.i.id)].join(", ")} · {te("stage", x.i.stage)}</Link>)}</div>}
          </Card>
          <Card title="Contacto">
            <Dl items={[["Nombre", client?.fullName], ["WhatsApp", client?.phoneE164], ["Instagram", client?.instagramHandle && `@${client.instagramHandle}`], ["Correo", client?.email], ["Cómo nos conoció", i.howFound && howFoundLabel(d.settings, i.howFound, locale)], ["Destino", dest?.name ?? i.destinationOther]]} />
            <div className="mt-3 flex flex-wrap gap-2">
              <ChatLinks phone={client?.phoneE164} instagram={client?.instagramHandle} chats={d.chats} inbox={can(staff.role, "inbox")} />
              {client?.phoneE164 && waText && <a className="btn btn-sm" href={waLink(client.phoneE164, waText)} target="_blank"><T>WhatsApp con mensaje</T></a>}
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
