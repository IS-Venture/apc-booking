import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, ne } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { appointments, artists, bridalBookingArtists, bridalInquiries, bridalInquiryArtists, clients, destinations, quoteLines, quotes, staffUsers, type Stage } from "@/db/schema";
import { PageHeader, Flash, Card, Badge, clsx } from "@/components/ui";
import { Icon } from "@/components/icons";
import { apptVars } from "@/lib/colors";
import { SubmitButton, CopyButton, SharePdfButton } from "@/components/client";
import { updateInquiry, setStage, createQuote, newVersion, assignArtists, sendQuoteAction } from "../actions";
import { inquiryDay, issueText, type ArtistRow } from "@/lib/bridal/service";
import { isAnaPaula, pickHairArtist, splitEvenly, suggestHairHelpers, suggestSocialArtists, type ArtistDayStatus } from "@/lib/availability/bridal";
import { installmentsFor, payUrl } from "@/lib/payments/service";
import { quotePdfUrl, quoteUrl } from "@/lib/bridal/quotes";
import { RecordPaymentForm } from "../../payments/record-form";
import { money, fmtFor } from "@/lib/format";
import { pick, withLang } from "@/lib/i18n";
import { messages as publicMessages, fmt } from "@/messages/public";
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
      lines: current ? await tx.select().from(quoteLines).where(eq(quoteLines.quoteId, current.id)).orderBy(asc(quoteLines.sort)) : [],
      team: booking ? await tx.select({ role: bridalBookingArtists.role, name: artists.name }).from(bridalBookingArtists).innerJoin(artists, eq(artists.id, bridalBookingArtists.artistId)).where(eq(bridalBookingArtists.bridalBookingId, booking.id)) : [],
      appts: booking ? await tx.select({ id: appointments.id, start: appointments.startsAt, end: appointments.endsAt, artist: artists.name }).from(appointments).innerJoin(artists, eq(artists.id, appointments.artistId)).where(eq(appointments.bridalBookingId, booking.id)) : [],
      sameDay: await tx.select({ i: bridalInquiries, name: clients.fullName, artist: artists.name }).from(bridalInquiries).innerJoin(clients, eq(clients.id, bridalInquiries.clientId))
        .leftJoin(artists, eq(artists.id, bridalInquiries.artistId)).where(and(eq(bridalInquiries.weddingDate, i.weddingDate), ne(bridalInquiries.id, id))),
      sameDayHelpers: await tx.select({ inquiryId: bridalInquiryArtists.inquiryId, name: artists.name }).from(bridalInquiryArtists).innerJoin(artists, eq(artists.id, bridalInquiryArtists.artistId))
        .innerJoin(bridalInquiries, eq(bridalInquiries.id, bridalInquiryArtists.inquiryId)).where(and(eq(bridalInquiries.weddingDate, i.weddingDate), ne(bridalInquiries.id, id))),
      dests: await tx.select().from(destinations).orderBy(asc(destinations.sort)),
      staffList: await tx.select({ id: staffUsers.id, name: staffUsers.name }).from(staffUsers).where(and(eq(staffUsers.active, true), ne(staffUsers.role, "artist"))),
      chats: can(staff, "inbox") ? (await chatsFor(tx, [i.clientId]))[i.clientId] : undefined,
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
  const ROLE = { lead: "ya es la artista de la novia", social: "ya hace sociales", hair: "ya hace peinado" } as const;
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
  // whose hair, in words: on the data row, the hairstylist picker and the team cards
  const hairGuestsN = i.hairFor === "bride" ? 0 : i.hairSocials;
  const hairWho = i.hairFor === "bride" ? tr("solo novia") : i.hairFor === "guests" ? tr("solo sociales ({n})", { n: hairGuestsN }) : tr("novia + {n} sociales", { n: hairGuestsN });
  // the guests the main hairstylist does: those the package includes plus her extra ones (guests only: her share)
  const hairLeadGuests = Math.min(hairGuestsN, day.hairIncluded) + day.hairPlan.leadExtra;
  const hairLeadRole = i.hairFor === "bride" ? tr("Peinado · solo novia") : i.hairFor === "guests" ? tr("Peinado · {n} sociales", { n: hairLeadGuests }) : tr("Peinado · novia + {n} sociales", { n: hairLeadGuests });
  const unsavedSuggestion = socialPicks.some((x, n) => x && x !== day.assignment.socialIds[n]) || (!!hairPick && hairPick !== day.assignment.hairId) || hairHelperPicks.some((x, n) => x && x !== savedHelpers[n]);
  const helpersOf = (iid: string) => d.sameDayHelpers.filter((h) => h.inquiryId === iid).map((h) => h.name);
  const tplBody = (x?: { bodyEs: string; bodyEn: string | null }) => (x ? pick(lang, x.bodyEs, x.bodyEn) : "");
  const waText = i.stage === "date_taken" && d.tpl ? renderTemplate(tplBody(d.tpl), vars) : d.current?.status === "sent" && d.followTpl ? renderTemplate(tplBody(d.followTpl), vars) : "";
  // the steps along the top: where she is between the request and the wedding
  const STEPS: { label: string; stages: Stage[] }[] = [
    { label: "Solicitud", stages: ["new_inquiry"] }, { label: "Cotización", stages: ["quote_drafted"] }, { label: "Enviada", stages: ["quote_sent"] },
    { label: "Aceptada", stages: ["accepted"] }, { label: "Anticipo", stages: ["deposit_paid"] }, { label: "Saldo", stages: ["balance_due"] },
    { label: "Pagada", stages: ["paid_in_full"] }, { label: "Boda", stages: ["wedding_done"] },
  ];
  const stepAt = STEPS.findIndex((x) => x.stages.includes(i.stage));
  const closed = i.stage === "lost" || i.stage === "date_taken";
  const today = fd(new Date(), "yyyy-MM-dd");
  const actionDay = i.nextActionAt ? fd(i.nextActionAt, "yyyy-MM-dd") : null;
  const actionDue = !!i.nextAction && !!actionDay && actionDay <= today;
  // who does what at this wedding, for the coloured team cards
  const color = (aid: string | null | undefined) => day.artists.find((a) => a.id === aid)?.color ?? "#8e8e93";
  const teamCards = [
    ...(i.artistId ? [{ id: i.artistId, name: lead?.name ?? "", role: tr("Novia · principal") }] : []),
    ...day.assignment.socialIds.map((sid, n) => ({ id: sid, name: names[sid] ?? "", role: tr("Sociales · {n}", { n: (day.assignment.socialCounts ?? [])[n] ?? 0 }) })),
    ...(day.assignment.hairId ? [{ id: day.assignment.hairId, name: names[day.assignment.hairId] ?? "", role: hairLeadRole }] : []),
    ...savedHelpers.map((hid, n) => ({ id: hid, name: names[hid] ?? "", role: day.hairPlan.helpers[n] ? tr("Peinadora adicional · {n} sociales", { n: day.hairPlan.helpers[n] }) : tr("Peinadora adicional") })),
  ].filter((x) => x.name);
  const teamFree = teamCards.length > 0 && teamCards.every((x) => st[x.id]?.free || d.booking);
  const ini = (n: string) => { const p = n.split(" ").filter(Boolean); return (p.length > 1 ? p[0][0] + p[1][0] : n.slice(0, 2)).toUpperCase(); };
  const row = "flex items-baseline gap-4 border-b border-line px-4 py-2.5 text-[13px] last:border-0";
  const key = "w-36 shrink-0 text-muted";
  const freeSocials = day.day.social.freeArtistIds.filter((x) => x !== i.artistId);
  const editArtists = !d.booking && (["new_inquiry", "quote_drafted"].includes(i.stage) || issues.length > 0 || unsavedSuggestion);
  const artistsForm = (
    <>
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
            <label className="min-w-0 flex-1"><span className="label">{tr("Artista para sociales {n}", { n: n + 1 })}</span>
              <select name="socialId" defaultValue={v} className="input">
                <option value="">{tr("— Elegir artista —")}</option>
                {socialOpts.map((a) => <option key={a.id} value={a.id}>{label(a, { role: "social", n })}</option>)}
              </select>
            </label>
            <label className="w-20"><span className="label"><T>Sociales</T></span>
              <input type="number" name="socialCount" min={0} defaultValue={socialCounts[n] ?? 0} className="input" />
            </label>
          </div>
        ))}
        {i.hairInterest !== "no" && (
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <label className="min-w-0 flex-1 basis-56"><span className="label">{tr("Peinado · {who}", { who: hairWho })}</span>
              <select name="hairId" defaultValue={hairPick} className="input">
                <option value="">{tr("— Elegir artista —")}</option>
                {hairOpts.map((a) => <option key={a.id} value={a.id}>{label(a, { role: "hair", n: 0 })}</option>)}
              </select>
            </label>
            <label className="w-44"><span className="label"><T>Hace el peinado de</T></span>
              <select name="hairFor" defaultValue={i.hairFor} className="input">
                {(["both", "bride", "guests"] as const).map((x) => <option key={x} value={x}>{te("hairFor", x)}</option>)}
              </select>
            </label>
            <label className="w-24"><span className="label"><T>Sociales</T></span>
              <input type="number" name="hairSocials" min={0} defaultValue={i.hairSocials} className="input" aria-label={tr("Invitadas con peinado")} />
            </label>
          </div>
        )}
        {hairHelperPicks.map((v, n) => (
          <label key={`h${n}`}><span className="label">{day.hairPlan.helpers[n] ? tr("Peinadora adicional {n} · {k} sociales", { n: n + 1, k: day.hairPlan.helpers[n] }) : tr("Peinadora adicional {n}", { n: n + 1 })}</span>
            <select name="hairHelperId" defaultValue={v} className="input">
              <option value="">{tr("— Elegir artista —")}</option>
              {hairOpts.map((a) => <option key={a.id} value={a.id}>{label(a, { role: "hair", n: n + 1 })}</option>)}
            </select>
          </label>
        ))}
        <div className="sm:col-span-2 space-y-1 text-xs text-muted">
          <p>{i.extraSocials > 0
            ? tr("{n} sociales adicionales: los hacen artistas adicionales, de {min} a {max} cada una. Escribe cuántos hace cada una; la suma pasa a ser el número de sociales de la novia.", { n: i.extraSocials, min: d.settings["bridal.social_artist_min"], max: d.settings["bridal.social_artist_max"] })
            : tr("Sin sociales adicionales: solo la artista de la novia.")}</p>
          {i.hairInterest !== "no" && <p>{i.hairFor === "bride"
            ? tr("Peinado solo de la novia: la peinadora hace el paquete de peinado de novia, sin sociales.")
            : i.hairFor === "guests"
              ? tr("Peinado solo de sociales ({n}): sin paquete de novia; escribe el precio en la cotización.", { n: hairGuestsN })
              : day.hairHelpers > 0
                ? tr("{n} invitadas con peinado: la peinadora de la novia hace los del paquete y {k} peinadora(s) adicional(es) hacen los demás.", { n: i.hairSocials, k: day.hairHelpers })
                : tr("{n} invitadas con peinado: las hace la peinadora de la novia (hasta {max}).", { n: i.hairSocials, max: d.settings["bridal.hair_lead_max_socials"] })}</p>}
          {unsavedSuggestion && <p className="text-warn"><T>Sugerencia con artistas libres: revisa y guarda.</T></p>}
          <p><T>Cada artista hace una sola cosa en la boda (novia, sociales o peinado). La cotización nombra a quien hace los sociales y el peinado.</T></p>
          <p><T>Su calendario se bloquea al pagar el anticipo. Antes, otras cotizaciones de ese día con las mismas artistas se muestran como “cotización pendiente”.</T></p>
        </div>
        <div className="sm:col-span-2"><SubmitButton className="btn-primary"><T>Guardar artistas</T></SubmitButton></div>
      </form>
      {issues.length > 0 && <ul className="mt-3 list-inside list-disc text-sm text-bad">{issues.map((x) => <li key={x}>{x}</li>)}</ul>}
    </>
  );
  // the wedding fields, all sent again by the small "Siguiente acción" form (the action saves every field)
  const keep = (omit: string[]) => Object.entries({
    weddingDate: i.weddingDate, destinationId: i.destinationId ?? "", destinationOther: i.destinationOther ?? "", venue: i.venue ?? "", readyByTime: i.readyByTime?.slice(0, 5) ?? "",
    extraSocials: String(i.extraSocials), hairInterest: i.hairInterest, hairFor: i.hairFor, hairSocials: String(i.hairSocials), notes: i.notes ?? "", nextAction: i.nextAction ?? "",
    nextActionAt: i.nextActionAt ? i.nextActionAt.toISOString().slice(0, 10) : "", assignedTo: i.assignedTo ?? "",
  }).filter(([k]) => !omit.includes(k)).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />);
  const answers = Object.entries(i.answers);
  // the quote PDF to share with the bride, in her quote's language: the file itself (phones) or a
  // message with its download link to paste in WhatsApp or Instagram (a sent or accepted quote only)
  const qLang = d.current?.language === "en" ? "en" : "es";
  const shareable = !!d.current && ["sent", "accepted"].includes(d.current.status);
  // hair for guests only is priced by hand: still at $0 → ask before it goes to the bride
  const hairUnpriced = !!d.current?.flags.includes("hair_manual") && d.lines.some((l) => l.kind === "hair" && l.selected && l.unitCents === 0);
  const pdfFile = d.current ? `${publicMessages(qLang).pdf.file}-v${d.current.version}.pdf` : "";
  const pdfShareText = d.current ? fmt(publicMessages(qLang).pdf.shareText, {
    name: client?.fullName?.split(" ")[0] ?? "", pdf_url: quotePdfUrl(d.current.publicToken, qLang), quote_url: quoteUrl(d.current.publicToken, qLang),
  }) : "";
  return (
    <>
      <PageHeader title={client?.fullName ?? tr("Novia")}
        subtitle={<span className="flex flex-wrap items-center gap-x-2 gap-y-1">{tr("Boda el {date}", { date: fd(i.weddingDate, "EEEE d 'de' MMMM yyyy") })} · {dest?.name ?? i.destinationOther ?? tr("destino por definir")} · {tr("{n} sociales", { n: i.extraSocials })}{i.hairInterest !== "no" && <> · {tr("peinado: {who}", { who: hairWho })}</>} · {lead?.name ?? tr("Cualquier artista (por asignar)")}{lang === "en" && <Badge><T>Inglés</T></Badge>}</span>}
        actions={<>
          <Link href="/brides" className="btn btn-sm size-8 p-0!" aria-label={tr("← Novias")} title={tr("← Novias")}><Icon name="left" size={15} /></Link>
          <ChatLinks phone={client?.phoneE164} instagram={client?.instagramHandle} chats={d.chats} inbox={can(staff, "inbox")} />
          {client?.phoneE164 && waText && <a className="btn" href={waLink(client.phoneE164, waText)} target="_blank"><T>WhatsApp con mensaje</T></a>}
          <details className="relative">
            <summary className="btn cursor-pointer list-none">{te("stage", i.stage)} <span className="text-muted">▾</span></summary>
            <div className="card absolute right-0 z-30 mt-2 w-72 p-3 shadow-lg">
              <form action={setStage} className="space-y-2">
                <input type="hidden" name="id" value={i.id} />
                <select name="stage" defaultValue={i.stage} className="input" aria-label={tr("Etapa")}>{STAGES.map((s) => <option key={s} value={s}>{te("stage", s)}</option>)}</select>
                <input name="lostReason" placeholder={tr("Motivo (si se perdió)")} defaultValue={i.lostReason ?? ""} className="input" />
                <SubmitButton className="btn-primary w-full"><T>Cambiar etapa</T></SubmitButton>
              </form>
              <p className="mt-2 text-xs text-muted"><T>La mayoría de los cambios de etapa son automáticos (enviar cotización, aceptar, pagos).</T></p>
            </div>
          </details>
        </>} />
      <Flash sp={sp} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0 space-y-6">
          <div className="card px-4 pt-3.5 pb-3" data-testid="stage-steps">
            {closed ? <div className="text-[13px] font-semibold text-bad">{te("stage", i.stage)}{i.lostReason ? ` · ${i.lostReason}` : ""}</div> : (
              <ol className="grid grid-cols-8 gap-1">
                {STEPS.map((x, n) => (
                  <li key={x.label} aria-current={n === stepAt ? "step" : undefined}>
                    <div className={clsx("h-1 rounded-full", n <= stepAt ? "bg-primary" : "bg-fill")} />
                    <div className={clsx("mt-1.5 truncate text-[11px]", n === stepAt ? "font-semibold text-ink" : "text-muted")}>{n < stepAt && "✓ "}<T>{x.label}</T></div>
                  </li>
                ))}
              </ol>
            )}
          </div>

          {actionDue && (
            <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-bad/10 px-4 py-3" role="alert">
              <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-bad text-sm font-bold text-white">!</span>
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-semibold">{actionDay === today ? tr("Siguiente acción para hoy: {action}", { action: tr(i.nextAction!) }) : tr("Acción atrasada: {action}", { action: tr(i.nextAction!) })}</div>
                <div className="text-xs text-bad">{tr("Era para el {date}.", { date: fd(i.nextActionAt, "EEEE d 'de' MMMM") })}{d.current?.validUntil ? ` ${tr("La cotización vence el {date}.", { date: fd(d.current.validUntil, "d 'de' MMMM") })}` : ""}</div>
              </div>
              {client?.phoneE164 && waText && <a className="btn btn-sm bg-bad! text-white!" href={waLink(client.phoneE164, waText)} target="_blank"><T>Escribirle por WhatsApp</T></a>}
              <a href="#siguiente" className="btn btn-sm"><T>Posponer</T></a>
            </div>
          )}

          <Card title="Datos de la boda" actions={<Link href={`/brides/${i.id}?edit=1#editar-datos`} className="text-accent"><T>Editar</T></Link>} className="[&>div:last-child]:p-0!">
            <div className={row}><span className={key}><T>Fecha</T></span><span>{fd(i.weddingDate, "EEEE d MMM yyyy")}</span></div>
            <div className={row}><span className={key}><T>Hora de estar lista</T></span><span>{i.readyByTime?.slice(0, 5) ?? "—"}</span></div>
            <div className={row}><span className={key}><T>Lugar</T></span><span>{i.venue ?? "—"}</span></div>
            <div className={row}><span className={key}><T>Destino</T></span><span>{[dest?.name ?? i.destinationOther ?? "—", tr(day.location === "studio" ? "En el estudio" : day.location === "travel" ? "Otra ciudad" : "Guadalajara")].filter((x, n, all) => all.indexOf(x) === n).join(" · ")}</span></div>
            <div className={row}><span className={key}><T>Sociales adicionales</T></span><span>{i.extraSocials}</span></div>
            <div className={row}><span className={key}><T>Peinado</T></span><span>{i.hairInterest === "no" ? <T>No</T> : <>{hairWho}{i.hairInterest === "unsure" && <> · <T>Aún no sé</T></>}</>}</span></div>
            <div className={row}><span className={key}><T>Idioma</T></span><span>{lang === "en" ? <T>Inglés</T> : <T>Español</T>}</span></div>
            {i.assignedTo && <div className={row}><span className={key}><T>Responsable</T></span><span>{d.staffList.find((x) => x.id === i.assignedTo)?.name ?? "—"}</span></div>}
          </Card>


          <Card className="[&>div:last-child]:p-0!"
            title={<span className="flex flex-wrap items-center gap-2"><T>Cotización</T>{d.current && <Link href={`/brides/${i.id}/quotes/${d.current.id}`} className={clsx("rounded-[5px] px-1.5 py-px text-[11px] font-semibold hover:underline", d.current.status === "accepted" ? "bg-ok/12 text-ok" : d.current.status === "sent" ? "bg-primary/12 text-primary" : "bg-fill text-ink/75")}>v{d.current.version} · {te("quoteStatus", d.current.status)}</Link>}
              {d.current?.validUntil && <span className="text-xs font-normal text-muted">{tr("vigente hasta {date}", { date: fd(d.current.validUntil, "d MMM yyyy") })}</span>}
              {d.current && d.current.flags.length > 0 && d.current.status === "draft" && <Badge tone="warn"><T>revisar</T></Badge>}</span>}
            actions={<span className="flex items-center gap-3">
              {d.current && <Link className="text-accent" href={`/brides/${i.id}/quotes/${d.current.id}`}><T>Abrir</T></Link>}
              {d.current && <a className="btn btn-sm" href={withLang(`/quote/${d.current.publicToken}/pdf`, d.current.language)} download title={tr("Descargar PDF")}><Icon name="download" size={14} />PDF</a>}
              {can(staff, "quotes") && <form action={createQuote}><input type="hidden" name="id" value={i.id} /><SubmitButton className="btn-sm btn-primary" pendingText="Calculando…" disabled={issues.length > 0}>{d.qs.length ? <T>Recalcular nueva versión</T> : <T>Generar cotización</T>}</SubmitButton></form>}
            </span>}>
            {d.current ? (
              <>
                {d.lines.filter((l) => l.selected).map((l) => (
                  <div key={l.id} className="flex items-baseline gap-3 border-b border-line px-4 py-2.5 text-[13px]">
                    <span className="min-w-0 flex-1">{l.qty > 1 && l.kind !== "socials" && l.kind !== "hair" ? `${l.qty} × ` : ""}{l.labelEs}</span>
                    <span className="tabular-nums">{money(l.qty * l.unitCents, d.current!.currency)}</span>
                  </div>
                ))}
                <div className="flex items-baseline gap-3 px-4 py-3"><span className="flex-1 text-[13px] font-semibold"><T>Total</T></span><span className="text-[17px] font-bold tabular-nums">{money(d.current.totalCents, d.current.currency)}</span></div>
              </>
            ) : <p className="px-4 py-3 text-sm text-muted">{issues.length ? <T>Asigna primero las artistas (abajo, en “Equipo asignado”); luego “Generar” calcula la cotización.</T> : <T>Aún no hay cotización. “Generar” calcula todo con las reglas de precios (paquete, sociales, peinado, traslado, hospedaje, extras).</T>}</p>}
          </Card>
          {d.current && (
            <div className="-mt-3 flex flex-wrap items-center gap-2 text-xs">
              {shareable ? <>
                <SharePdfButton url={withLang(`/quote/${d.current.publicToken}/pdf`, d.current.language)} fileName={pdfFile} className="btn-sm btn-primary" />
                <CopyButton text={pdfShareText} label="Copiar PDF para WhatsApp / Instagram" className="btn-sm" />
                <CopyButton text={quoteUrl(d.current.publicToken)} label="Copiar enlace" className="btn-sm" />
              </> : can(staff, "quotes") && d.current.status === "draft" && (
                <form action={sendQuoteAction}>
                  <input type="hidden" name="inquiryId" value={i.id} /><input type="hidden" name="quoteId" value={d.current.id} /><input type="hidden" name="ret" value="bride" />
                  <SubmitButton className="btn-sm" disabled={issues.length > 0} confirm={hairUnpriced ? "El peinado de sociales sigue en $0. ¿Marcar como enviada de todos modos?" : undefined}><T>Marcar como enviada para compartir el PDF</T></SubmitButton>
                </form>
              )}
              {can(staff, "quotes") && <form action={newVersion}><input type="hidden" name="inquiryId" value={i.id} /><input type="hidden" name="quoteId" value={d.current.id} /><SubmitButton className="btn-sm"><T>Copiar como nueva versión</T></SubmitButton></form>}
              <span className="ml-auto flex flex-wrap gap-x-3 text-muted">
                {d.qs.filter((q) => q.id !== d.current!.id).map((q) => <Link key={q.id} href={`/brides/${i.id}/quotes/${q.id}`} className="hover:underline">v{q.version} · {money(q.totalCents, q.currency)} · {te("quoteStatus", q.status)}</Link>)}
              </span>
            </div>
          )}

          <Card id="artistas" title={<span className="flex items-center gap-2"><T>Equipo asignado</T>{teamFree && <span className="rounded-[5px] bg-ok/12 px-1.5 py-px text-[11px] font-semibold text-ok"><T>todas libres ese día</T></span>}</span>}>
            {teamCards.length > 0 && (
              <div className="grid gap-2 sm:grid-cols-2">
                {teamCards.map((m) => (
                  <div key={m.id + m.role} className="appt-c flex items-center gap-3 rounded-xl px-3 py-2.5 shadow-none!" style={apptVars(color(m.id))}>
                    <span className="text-[11px] font-semibold opacity-80">{ini(m.name)}</span>
                    <div className="min-w-0"><div className="truncate text-[14px] font-semibold">{m.name}</div><div className="truncate text-xs opacity-80">{m.role}{!d.booking && st[m.id] && !st[m.id].free ? ` · ${tr(REASON[st[m.id].reason ?? "busy"])}` : ""}</div></div>
                  </div>
                ))}
              </div>
            )}
            {d.appts.length > 0 && <div className="mt-3 flex flex-wrap gap-x-3 text-sm">{d.appts.map((a) => <Link key={a.id} className="link" href={`/calendar/${a.id}`}>{a.artist}: {fdt(a.start, "d MMM HH:mm")}–{fdt(a.end, "HH:mm")}</Link>)}</div>}
            {editArtists ? <div className={clsx(teamCards.length > 0 && "mt-4 border-t border-line pt-4")}>{artistsForm}</div> : (
              <details className="mt-3">
                <summary className="cursor-pointer text-[13px] text-accent"><T>Cambiar artistas</T></summary>
                <div className="mt-3">{artistsForm}</div>
              </details>
            )}
            {d.booking && <p className="mt-2 text-xs text-muted"><T>Para cambiar de artista, cámbiala en “Artistas”: el calendario se actualiza y el sistema evita que se empalme.</T></p>}
          </Card>

          {(d.booking || d.inst.length > 0) && can(staff, "payments.view") && (
            <Card title={d.booking ? "Boda confirmada: pagos" : "Plan de pagos (aún sin anticipo)"} className="[&>div:last-child]:p-0!">
              {d.inst.map((x) => (
                <div key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2.5 text-[13px] last:border-0">
                  <span className="min-w-0 flex-1">{installmentLabel(x, locale)} · {fd(x.dueDate, "d MMM yyyy")}</span>
                  {x.paidCents > 0 && x.status !== "paid" && <span className="text-xs text-muted">{money(x.paidCents)} <T>pagado</T></span>}
                  <span className="font-semibold tabular-nums">{money(x.amountCents, x.currency)}</span>
                  <span className={clsx("rounded-[5px] px-1.5 py-px text-[11px] font-semibold", x.status === "paid" ? "bg-ok/12 text-ok" : x.status === "overdue" ? "bg-bad/12 text-bad" : "bg-fill text-ink/75")}>{te("installmentStatus", x.status)}</span>
                  {x.status !== "paid" && x.status !== "void" && <CopyButton text={payUrl(x.publicToken)} label="Enlace de pago" className="btn-sm" />}
                </div>
              ))}
              {can(staff, "payments.record") && d.inst.some((x) => x.status !== "paid" && x.status !== "void") && (
                <details className="border-t border-line px-4 py-2.5">
                  <summary className="cursor-pointer text-[13px] text-accent"><T>Registrar pago</T></summary>
                  <div className="mt-3"><RecordPaymentForm installments={d.inst.filter((x) => x.status !== "paid" && x.status !== "void").map((x) => ({ id: x.id, label: `${installmentLabel(x, locale)} (${money(x.amountCents - x.paidCents)})` }))} ret={`/brides/${i.id}`} /></div>
                </details>
              )}
            </Card>
          )}

          <details id="editar-datos" className="group scroll-mt-20" open={sp.edit === "1"}>
            <summary className="cursor-pointer list-none text-[13px] font-semibold"><span className="text-accent"><T>Editar datos de la boda</T></span></summary>
            <div className="card mt-2 p-4">
              <form action={updateInquiry} className="grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="id" value={i.id} />
                <label><span className="label"><T>Fecha</T></span><input type="date" name="weddingDate" defaultValue={i.weddingDate} className="input" /></label>
                <label><span className="label"><T>Destino</T></span><select name="destinationId" defaultValue={i.destinationId ?? ""} className="input"><Opt value="">Otro / por definir</Opt>{d.dests.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
                <label><span className="label"><T>Otro destino</T></span><input name="destinationOther" defaultValue={i.destinationOther ?? ""} className="input" /></label>
                <label><span className="label"><T>Lugar (venue)</T></span><input name="venue" defaultValue={i.venue ?? ""} className="input" /></label>
                <label><span className="label"><T>Hora de estar lista</T></span><input type="time" name="readyByTime" defaultValue={i.readyByTime?.slice(0, 5) ?? ""} className="input" /></label>
                <label><span className="label"><T>Sociales adicionales</T></span><input type="number" min={0} name="extraSocials" defaultValue={i.extraSocials} className="input" /></label>
                <label><span className="label"><T>Peinado</T></span><select name="hairInterest" defaultValue={i.hairInterest} className="input"><Opt value="yes">Sí</Opt><Opt value="unsure">Aún no sé</Opt><Opt value="no">No</Opt></select></label>
                <label><span className="label"><T>Hace el peinado de</T></span><select name="hairFor" defaultValue={i.hairFor} className="input">{(["both", "bride", "guests"] as const).map((x) => <option key={x} value={x}>{te("hairFor", x)}</option>)}</select></label>
                <label><span className="label"><T>Invitadas con peinado</T></span><input type="number" min={0} name="hairSocials" defaultValue={i.hairSocials} className="input" /></label>
                <label><span className="label"><T>Siguiente acción</T></span><input name="nextAction" defaultValue={i.nextAction ?? ""} className="input" /></label>
                <label><span className="label"><T>Fecha de la acción</T></span><input type="date" name="nextActionAt" defaultValue={i.nextActionAt ? i.nextActionAt.toISOString().slice(0, 10) : ""} className="input" /></label>
                <label><span className="label"><T>Responsable</T></span><select name="assignedTo" defaultValue={i.assignedTo ?? ""} className="input"><option value="">—</option>{d.staffList.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
                <label className="sm:col-span-2"><span className="label"><T>Notas internas</T></span><textarea name="notes" rows={3} defaultValue={i.notes ?? ""} className="input" /></label>
                <div className="sm:col-span-2"><SubmitButton className="btn-primary"><T>Guardar</T></SubmitButton> <span className="text-xs text-muted"><T>Al cambiar datos, genera una nueva versión de la cotización.</T></span></div>
              </form>
            </div>
          </details>
        </div>

        <div className="space-y-6">
          <Card title="Contacto" className="[&>div:last-child]:p-0!">
            <div className={row}><span className="w-24 shrink-0 text-muted"><T>Teléfono</T></span><span>{client?.phoneE164 ?? "—"}</span></div>
            <div className={row}><span className="w-24 shrink-0 text-muted">Instagram</span><span>{client?.instagramHandle ? `@${client.instagramHandle}` : "—"}</span></div>
            <div className={row}><span className="w-24 shrink-0 text-muted"><T>Correo</T></span><span className="min-w-0 truncate">{client?.email ?? "—"}</span></div>
            {client && <Link className={clsx(row, "items-center text-accent hover:bg-fill/40")} href={`/clients/${client.id}`}><span className="flex-1"><T>Ficha de la clienta</T></span><span className="text-muted/60"><Icon name="right" size={14} /></span></Link>}
          </Card>

          <Card title={tr("Disponibilidad del {date}", { date: fd(i.weddingDate, "d MMM") })} className="[&>div:last-child]:p-0!">
            <div className={clsx(row, "items-center")}>
              {lead ? <span className={clsx("rounded-[5px] px-1.5 py-px text-[11px] font-semibold", leadFree ? "bg-ok/12 text-ok" : "bg-bad/12 text-bad")}>{leadFree ? tr("libre") : tr(REASON[st[lead.id]?.reason ?? "busy"])}</span> : <span className="rounded-[5px] bg-warn/12 px-1.5 py-px text-[11px] font-semibold text-warn"><T>por asignar</T></span>}
              <span className="min-w-0">{lead?.name ?? <T>Artista de la novia</T>}{lead && st[lead.id]?.pending.length ? <span className="text-warn"> · {tr("cotización pendiente: {names}", { names: st[lead.id].pending.map((p) => day.pendingNames[p]).join(", ") })}</span> : null}</span>
            </div>
            <div className={clsx(row, "items-center")}>
              <span className={clsx("rounded-[5px] px-1.5 py-px text-[11px] font-semibold", freeSocials.length ? "bg-ok/12 text-ok" : "bg-bad/12 text-bad")}>{tr("{n} libres", { n: freeSocials.length })}</span>
              <span className="min-w-0"><T>para sociales</T>{freeSocials.length > 0 && `: ${freeSocials.map((x) => names[x]).filter(Boolean).join(", ")}`}</span>
            </div>
            {i.hairInterest !== "no" && (
              <div className={clsx(row, "items-center")}>
                <span className={clsx("rounded-[5px] px-1.5 py-px text-[11px] font-semibold", day.day.hair.available ? "bg-ok/12 text-ok" : "bg-warn/12 text-warn")}>{day.day.hair.available ? <T>libre</T> : <T>sin estilista libre</T>}</span>
                <span><T>Peinado</T></span>
              </div>
            )}
            <div className={clsx(row, "items-center")}>
              <span className={clsx("rounded-[5px] px-1.5 py-px text-[11px] font-semibold tabular-nums", d.sameDay.length ? "bg-[#ffcc00]/25 text-[#8a6d00] dark:text-[#ffd60a]" : "bg-fill text-ink/75")}>{d.sameDay.length}</span>
              <span className="min-w-0"><T>Otras novias ese día</T>{d.sameDay.map((x) => <Link key={x.i.id} className="block text-accent" href={`/brides/${x.i.id}`}>{x.name} · {[x.artist ?? tr("por asignar"), ...helpersOf(x.i.id)].join(", ")} · {te("stage", x.i.stage)}</Link>)}</span>
            </div>
            <div className={row}><span className="w-28 shrink-0 text-muted"><T>Horario estimado</T></span><span>{fdt(day.window.start, "d MMM HH:mm")} – {fdt(day.window.end, "HH:mm")}</span></div>
          </Card>
          {!d.booking && lead && !leadFree && <p className="-mt-4 text-sm text-bad">{tr("{name} ya no está libre ese día.", { name: lead.name })} {freeOthers.length > 0 && tr("Libres: {names}", { names: freeOthers.join(", ") })}</p>}
          <p className="-mt-4 px-1 text-xs text-muted"><T>La fecha solo se aparta con el anticipo. Si dos novias pagan el mismo día, la primera gana y la otra se marca “Fecha ocupada”.</T></p>

          <Card title="Siguiente acción" id="siguiente">
            <form action={updateInquiry} className="space-y-2">
              <input type="hidden" name="id" value={i.id} />
              {keep(["nextAction", "nextActionAt"])}
              <input name="nextAction" defaultValue={i.nextAction ?? ""} placeholder={tr("Ej. dar seguimiento a la cotización")} className="input" aria-label={tr("Siguiente acción")} />
              <div className="flex gap-2">
                <input type="date" name="nextActionAt" defaultValue={i.nextActionAt ? i.nextActionAt.toISOString().slice(0, 10) : ""} className="input min-w-0 flex-1" aria-label={tr("Fecha de la acción")} />
                <SubmitButton className="btn-primary"><T>Guardar</T></SubmitButton>
              </div>
            </form>
          </Card>

          {i.notes && <Card title="Notas internas"><p className="text-[13px] whitespace-pre-wrap">{i.notes}</p></Card>}

          {(answers.length > 0 || i.howFound) && (
            <Card title="Respuestas del formulario" className="[&>div:last-child]:p-0!">
              {i.howFound && <div className={row}><span className="w-36 shrink-0 text-muted"><T>Cómo nos conoció</T></span><span>{howFoundLabel(d.settings, i.howFound, locale)}</span></div>}
              {answers.map(([k, v]) => <div key={k} className={row}><span className="w-36 shrink-0 text-muted">{k}</span><span className="min-w-0">{String(v)}</span></div>)}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
