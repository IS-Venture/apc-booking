import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, ne } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { appointments, artists, bridalBookingArtists, bridalInquiries, bridalInquiryArtists, clients, destinations, quoteLines, quotes, staffUsers, type Stage } from "@/db/schema";
import { Flash, Badge, clsx } from "@/components/ui";
import { Icon } from "@/components/icons";
import { apptVars } from "@/lib/colors";
import { SubmitButton, CopyButton, QuoteShareButtons } from "@/components/client";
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
import { brideNameOf, brideNameSql, formNameOf } from "@/lib/bridal/bride-name";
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
      sameDay: await tx.select({ i: bridalInquiries, name: brideNameSql, artist: artists.name }).from(bridalInquiries).innerJoin(clients, eq(clients.id, bridalInquiries.clientId))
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
  const vars = { name: (client ? brideNameOf(i, client.fullName) : undefined)?.split(" ")[0], wedding_date: fmtFor(i.weddingDate, "dayMonth", lang).replace(/^\w+,? /, ""), option: lead?.name ?? "", other_option: freeOthers.join(lang === "en" ? " or " : " o "), quote_url: d.current ? quoteUrl(d.current.publicToken, lang) : "" };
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
  const hairLeadDetail = i.hairFor === "bride" ? tr("solo novia") : i.hairFor === "guests" ? tr("solo sociales ({n})", { n: hairLeadGuests }) : tr("novia + {n} sociales", { n: hairLeadGuests });
  const teamCards = [
    ...(i.artistId ? [{ id: i.artistId, name: lead?.name ?? "", title: tr("Maquillaje de la novia"), detail: tr("Novia · principal") }] : []),
    ...day.assignment.socialIds.map((sid, n) => ({ id: sid, name: names[sid] ?? "", title: tr("Maquillaje de sociales"), detail: tr("{n} sociales", { n: (day.assignment.socialCounts ?? [])[n] ?? 0 }) })),
    ...(day.assignment.hairId ? [{ id: day.assignment.hairId, name: names[day.assignment.hairId] ?? "", title: tr("Peinado"), detail: hairLeadDetail }] : []),
    ...savedHelpers.map((hid, n) => ({ id: hid, name: names[hid] ?? "", title: tr("Peinadora adicional"), detail: day.hairPlan.helpers[n] ? tr("{n} sociales", { n: day.hairPlan.helpers[n] }) : "" })),
  ].filter((x) => x.name);
  const teamFree = teamCards.length > 0 && teamCards.every((x) => st[x.id]?.free || d.booking);
  const ini = (n: string) => { const p = n.split(" ").filter(Boolean); return (p.length > 1 ? p[0][0] + p[1][0] : n.slice(0, 2)).toUpperCase(); };
  const row = "flex items-baseline gap-4 border-b border-line py-3 text-[15px] last:border-0";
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
  const answers = Object.entries(i.answers).filter(([k]) => k !== "formName");
  // the quote PDF to share with the bride, in her quote's language: the file itself (phones) or a
  // message with its download link to paste in WhatsApp or Instagram (a sent or accepted quote only)
  const qLang = d.current?.language === "en" ? "en" : "es";
  const shareable = !!d.current && ["sent", "accepted"].includes(d.current.status);
  // hair for guests only is priced by hand: still at $0 → ask before it goes to the bride
  const hairUnpriced = !!d.current?.flags.includes("hair_manual") && d.lines.some((l) => l.kind === "hair" && l.selected && l.unitCents === 0);
  const pdfFile = d.current ? `${publicMessages(qLang).pdf.file}-v${d.current.version}.pdf` : "";
  const pdfShareText = d.current ? fmt(publicMessages(qLang).pdf.shareText, {
    name: (client ? brideNameOf(i, client.fullName) : undefined)?.split(" ")[0] ?? "", pdf_url: quotePdfUrl(d.current.publicToken, qLang), quote_url: quoteUrl(d.current.publicToken, qLang),
  }) : "";
  const total = d.current ? money(d.current.totalCents, d.current.currency) : null;
  const deposit = !d.booking ? d.inst.find((x) => x.kind === "deposit") : undefined;
  const stageTone = closed ? "bg-bad/12 text-bad" : stepAt >= 3 ? "bg-ok/12 text-ok" : stepAt === 2 ? "bg-primary/12 text-primary" : "bg-fill text-ink/80";
  // the next step, coloured by when it is due: late = red, today = orange, later = a plain card
  const actionLate = actionDue && actionDay !== today;
  const tile = "card flex min-w-0 flex-col gap-1 rounded-2xl! px-4 py-3.5";
  const tileKey = "text-[13px] text-muted";
  const tileVal = "truncate text-[17px] font-semibold";
  const h2 = "text-[22px] font-bold tracking-tight";
  const dot = (tone: "ok" | "bad" | "warn" | "none") => <span className={clsx("mt-1.5 size-2.5 shrink-0 rounded-full", tone === "ok" ? "bg-ok" : tone === "bad" ? "bg-bad" : tone === "warn" ? "bg-warn" : "bg-[#c7c7cc]")} />;
  const place = tr(day.location === "studio" ? "En el estudio" : day.location === "travel" ? "Otra ciudad" : "Guadalajara");
  // the big buttons use her language; this one downloads the PDF in the other language
  const otherLang = qLang === "en" ? "es" : "en";
  const otherPdf = d.current ? (
    <a href={`/quote/${d.current.publicToken}/pdf?lang=${otherLang}`} download className="btn btn-ghost btn-sm text-accent"><Icon name="download" size={13} />{otherLang === "es" ? <T>PDF en español</T> : <T>PDF en inglés</T>}</a>
  ) : null;
  const bigBtn = "min-h-16 flex-1 basis-56 rounded-2xl px-4 text-[15px] font-semibold";
  return (
    <div className="mx-auto max-w-[1240px]">
      <Link href="/brides" className="inline-flex items-center gap-1 text-[13px] text-accent hover:underline"><Icon name="left" size={13} /><T>Novias</T></Link>

      <header className="mt-3 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className={clsx("rounded-full px-2.5 py-1 text-[13px] font-semibold", stageTone)}>{te("stage", i.stage)}{closed && i.lostReason ? ` · ${i.lostReason}` : ""}</span>
            {d.current?.status === "sent" && d.current.validUntil && <span className="text-[13px] text-muted">{tr("La cotización vence el {date}.", { date: fd(d.current.validUntil, "d 'de' MMMM") })}</span>}
          </div>
          <h1 className="mt-2 text-[32px] leading-tight font-bold tracking-tight text-balance sm:text-[40px]">{client ? brideNameOf(i, client.fullName) : tr("Novia")}</h1>
          {client && formNameOf(i) && <p className="mt-1 text-[14px] text-warn">{tr("Registrada como clienta: {name}", { name: client.fullName })}</p>}
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[17px] text-ink/75">
            <span className="first-letter:uppercase">{fd(i.weddingDate, "EEEE d 'de' MMMM yyyy")}</span>
            <span>· {dest?.name ?? i.destinationOther ?? tr("destino por definir")}</span>
            <span>· {lead ? tr("con {name}", { name: lead.name }) : tr("Cualquier artista (por asignar)")}</span>
            {lang === "en" && <Badge><T>Inglés</T></Badge>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ChatLinks phone={client?.phoneE164} instagram={client?.instagramHandle} chats={d.chats} inbox={can(staff, "inbox")} />
          {client?.phoneE164 && waText && <a className="btn min-h-10 px-4 text-[14px]" href={waLink(client.phoneE164, waText)} target="_blank"><T>WhatsApp con mensaje</T></a>}
          <details className="relative">
            <summary className="btn min-h-10 cursor-pointer list-none px-4 text-[14px]">{te("stage", i.stage)} <span className="text-muted">▾</span></summary>
            <div className="card absolute right-0 z-30 mt-2 w-72 p-3 shadow-lg">
              <form action={setStage} className="space-y-2">
                <input type="hidden" name="id" value={i.id} />
                <select name="stage" defaultValue={i.stage} className="input" aria-label={tr("Etapa")}>{STAGES.map((x) => <option key={x} value={x}>{te("stage", x)}</option>)}</select>
                <input name="lostReason" placeholder={tr("Motivo (si se perdió)")} defaultValue={i.lostReason ?? ""} className="input" />
                <SubmitButton className="btn-primary w-full"><T>Cambiar etapa</T></SubmitButton>
              </form>
              <p className="mt-2 text-xs text-muted"><T>La mayoría de los cambios de etapa son automáticos (enviar cotización, aceptar, pagos).</T></p>
            </div>
          </details>
        </div>
      </header>

      {!closed && (
        <ol className="mt-6 grid grid-cols-8 gap-1.5" data-testid="stage-steps">
          {STEPS.map((x, n) => (
            <li key={x.label} aria-current={n === stepAt ? "step" : undefined} className="min-w-0">
              <div className={clsx("h-1 rounded-full", n <= stepAt ? "bg-primary" : "bg-[#d2d2d7] dark:bg-line")} />
              <div className={clsx("mt-1.5 text-xs", n === stepAt ? "font-bold whitespace-nowrap text-ink" : clsx("truncate max-sm:invisible", n < stepAt ? "text-ink/75" : "text-muted"))}><T>{x.label}</T></div>
            </li>
          ))}
        </ol>
      )}

      <div className="mt-6"><Flash sp={sp} /></div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[auto_1fr]">
        {/* the next step: first on phones, top of the right column on a computer */}
        <section id="siguiente" aria-label={tr("Siguiente acción")} className={clsx("scroll-mt-20 rounded-[20px] p-5 lg:col-start-2 lg:row-start-1",
          actionLate ? "bg-bad/10" : actionDue ? "bg-warn/12" : "card")}>
          <div className={clsx("text-[13px] font-semibold", actionLate ? "text-bad" : actionDue ? "text-warn" : "text-muted")}>
            {!i.nextAction ? <T>Siguiente acción</T> : actionLate ? tr("Atrasada · era para el {date}", { date: fd(i.nextActionAt, "d MMM") }) : actionDue ? <T>Siguiente acción · hoy</T> : tr("Siguiente acción · {date}", { date: fd(i.nextActionAt, "EEE d MMM") })}
          </div>
          {i.nextAction ? (
            <>
              <p className="mt-1.5 text-[19px] leading-snug font-semibold">{tr(i.nextAction)}</p>
              {actionDue && d.current?.validUntil && <p className="mt-1 text-xs text-muted">{tr("La cotización vence el {date}.", { date: fd(d.current.validUntil, "d 'de' MMMM") })}</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                {client?.phoneE164 && waText && <a className="btn min-h-10 border-transparent! bg-ink! px-4 text-[14px] text-paper!" href={waLink(client.phoneE164, waText)} target="_blank"><T>Escribirle por WhatsApp</T></a>}
                <form action={updateInquiry}>
                  <input type="hidden" name="id" value={i.id} />
                  {keep(["nextAction", "nextActionAt"])}
                  <SubmitButton className="min-h-10 px-4 text-[14px]"><T>Hecho</T></SubmitButton>
                </form>
              </div>
            </>
          ) : <p className="mt-1 text-[13px] text-muted"><T>Sin acción pendiente.</T></p>}
          <details className="mt-3" open={!i.nextAction}>
            <summary className={clsx("cursor-pointer text-[13px] text-accent", !i.nextAction && "hidden")}><T>Posponer o cambiar</T></summary>
            <form action={updateInquiry} className="mt-2 space-y-2">
              <input type="hidden" name="id" value={i.id} />
              {keep(["nextAction", "nextActionAt"])}
              <input name="nextAction" defaultValue={i.nextAction ? tr(i.nextAction) : ""} placeholder={tr("Ej. dar seguimiento a la cotización")} className="input" aria-label={tr("Siguiente acción")} />
              <div className="flex gap-2">
                <input type="date" name="nextActionAt" defaultValue={i.nextActionAt ? i.nextActionAt.toISOString().slice(0, 10) : ""} className="input min-w-0 flex-1" aria-label={tr("Fecha de la acción")} />
                <SubmitButton className="btn-primary"><T>Guardar</T></SubmitButton>
              </div>
            </form>
          </details>
        </section>

        <div className="min-w-0 space-y-8 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          {/* the quote: the total, the ways to hand it to the bride, then its lines */}
          <section aria-label={tr("Cotización")} className="card rounded-[20px]! p-5 sm:p-7">
            {d.current ? (
              <div className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-[15px] font-semibold text-muted">
                      <T>Cotización</T>
                      <Link href={`/brides/${i.id}/quotes/${d.current.id}`} className={clsx("rounded-full px-2 py-0.5 text-xs font-semibold hover:underline", d.current.status === "accepted" ? "bg-ok/12 text-ok" : d.current.status === "sent" ? "bg-primary/12 text-primary" : "bg-fill text-ink/75")}>v{d.current.version} · {te("quoteStatus", d.current.status)}</Link>
                      {d.current.flags.length > 0 && d.current.status === "draft" && <Badge tone="warn"><T>revisar</T></Badge>}
                    </div>
                    <div className="mt-1.5 text-[44px] leading-none font-bold tracking-tight tabular-nums" data-testid="quote-total">{total}</div>
                    <div className="mt-2 text-[14px] text-muted">
                      {d.current.currency}
                      {deposit && <> · {tr("anticipo de {amount} para apartar la fecha", { amount: money(deposit.amountCents, deposit.currency) })}</>}
                      {d.current.validUntil && <> · {tr("vigente hasta {date}", { date: fd(d.current.validUntil, "d MMM yyyy") })}</>}
                    </div>
                  </div>
                  <Link href={`/brides/${i.id}/quotes/${d.current.id}`} className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-fill px-4 text-[15px] font-semibold text-accent hover:bg-[rgb(118_118_128/0.2)]">
                    {can(staff, "quotes") && ["draft", "sent"].includes(d.current.status) ? <T>Editar cotización</T> : <T>Abrir cotización</T>}<Icon name="right" size={14} />
                  </Link>
                </div>

                {hairUnpriced && (
                  <Link href={`/brides/${i.id}/quotes/${d.current.id}`} className="flex items-start gap-3 rounded-2xl bg-warn/10 px-4 py-3 text-[13px] text-warn hover:bg-warn/15">
                    <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-warn text-xs font-bold text-white">!</span>
                    <span className="pt-0.5"><strong className="font-semibold"><T>Falta un precio.</T></strong> <T>El peinado de sociales sigue en $0: escríbelo en la cotización.</T></span>
                  </Link>
                )}

                {shareable ? (
                  <div className="space-y-2">
                    <QuoteShareButtons pdfUrl={withLang(`/quote/${d.current.publicToken}/pdf`, d.current.language)} fileName={pdfFile} message={pdfShareText} />
                    <div className="flex flex-wrap items-center justify-end gap-1">{otherPdf}<CopyButton text={quoteUrl(d.current.publicToken)} label="Copiar enlace" className="btn-ghost btn-sm text-accent" /></div>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-3">
                    {can(staff, "quotes") && d.current.status === "draft" && (
                      <form action={sendQuoteAction} className="flex flex-1 basis-56">
                        <input type="hidden" name="inquiryId" value={i.id} /><input type="hidden" name="quoteId" value={d.current.id} /><input type="hidden" name="ret" value="bride" />
                        <SubmitButton className={clsx("btn-primary w-full", bigBtn)} disabled={issues.length > 0} confirm={hairUnpriced ? "El peinado de sociales sigue en $0. ¿Marcar como enviada de todos modos?" : undefined}><T>Marcar como enviada para compartir el PDF</T></SubmitButton>
                      </form>
                    )}
                    <a href={withLang(`/quote/${d.current.publicToken}/pdf`, d.current.language)} download className={clsx("inline-flex flex-col items-center justify-center bg-fill text-ink hover:bg-[rgb(118_118_128/0.2)]", bigBtn)}>
                      <span><T>Descargar PDF</T></span><span className="text-xs font-normal text-muted">{pdfFile}</span>
                    </a>
                    <div className="flex w-full justify-end">{otherPdf}</div>
                  </div>
                )}

                <div className="border-t border-line">
                  {d.lines.filter((l) => l.selected).map((l) => (
                    <div key={l.id} className="flex items-baseline gap-4 border-b border-line py-3 text-[15px] last:border-0">
                      <span className="min-w-0 flex-1">{l.qty > 1 && l.kind !== "socials" && l.kind !== "hair" ? `${l.qty} × ` : ""}{pick(locale, l.labelEs, l.labelEn)}</span>
                      <span className={clsx("tabular-nums", l.kind === "discount" && "text-ok")}>{money(l.qty * l.unitCents, d.current!.currency)}</span>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4 text-[13px]">
                  {can(staff, "quotes") && <form action={createQuote}><input type="hidden" name="id" value={i.id} /><SubmitButton className="btn-sm" pendingText="Calculando…" disabled={issues.length > 0}><T>Recalcular nueva versión</T></SubmitButton></form>}
                  {can(staff, "quotes") && <form action={newVersion}><input type="hidden" name="inquiryId" value={i.id} /><input type="hidden" name="quoteId" value={d.current.id} /><SubmitButton className="btn-sm"><T>Copiar como nueva versión</T></SubmitButton></form>}
                  {d.qs.length > 1 && (
                    <span className="ml-auto flex flex-wrap gap-x-3 text-muted">
                      <T>Otras versiones:</T>
                      {d.qs.filter((q) => q.id !== d.current!.id).map((q) => <Link key={q.id} href={`/brides/${i.id}/quotes/${q.id}`} className="text-accent hover:underline">v{q.version} · {money(q.totalCents, q.currency)} · {te("quoteStatus", q.status)}</Link>)}
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-start gap-4">
                <div>
                  <h2 className="text-[22px] font-bold tracking-tight"><T>Cotización</T></h2>
                  <p className="mt-1 max-w-prose text-[15px] text-muted">{issues.length ? <T>Asigna primero las artistas (abajo, en “Equipo asignado”); luego “Generar” calcula la cotización.</T> : <T>Aún no hay cotización. “Generar” calcula todo con las reglas de precios (paquete, sociales, peinado, traslado, hospedaje, extras).</T>}</p>
                </div>
                {can(staff, "quotes") && <form action={createQuote}><input type="hidden" name="id" value={i.id} /><SubmitButton className="btn-primary min-h-12 rounded-2xl px-6 text-[15px] font-semibold" pendingText="Calculando…" disabled={issues.length > 0}><T>Generar cotización</T></SubmitButton></form>}
              </div>
            )}
          </section>

          <section aria-label={tr("Datos de la boda")}>
            <div className="mb-3 flex items-baseline justify-between gap-3">
              <h2 className={h2}><T>Datos de la boda</T></h2>
              <Link href={`/brides/${i.id}?edit=1#editar-datos`} className="text-[15px] text-accent"><T>Editar</T></Link>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className={tile}><span className={tileKey}><T>Fecha</T></span><span className={tileVal}>{fd(i.weddingDate, "EEE d MMM yyyy")}</span></div>
              <div className={tile}><span className={tileKey}><T>Hora de estar lista</T></span><span className={clsx(tileVal, !i.readyByTime && "text-muted")}>{i.readyByTime?.slice(0, 5) ?? tr("Por definir")}</span></div>
              <div className={tile}><span className={tileKey}><T>Destino</T></span><span className={tileVal}>{dest?.name ?? i.destinationOther ?? "—"}</span>{place !== (dest?.name ?? i.destinationOther) && <span className="text-xs text-muted">{place}</span>}</div>
              <div className={tile}><span className={tileKey}><T>Lugar</T></span><span className={clsx(tileVal, !i.venue && "text-muted")}>{i.venue ?? tr("Por definir")}</span></div>
              <div className={tile}><span className={tileKey}><T>Sociales adicionales</T></span><span className={tileVal}>{i.extraSocials}</span></div>
              <div className={tile}><span className={tileKey}><T>Peinado</T></span><span className={tileVal}>{i.hairInterest === "no" ? <T>No</T> : hairWho}</span>{i.hairInterest === "unsure" && <span className="text-xs text-muted"><T>Aún no sé</T></span>}</div>
              <div className={tile}><span className={tileKey}><T>Idioma</T></span><span className={tileVal}>{lang === "en" ? <T>Inglés</T> : <T>Español</T>}</span></div>
              {i.assignedTo && <div className={tile}><span className={tileKey}><T>Responsable</T></span><span className={tileVal}>{d.staffList.find((x) => x.id === i.assignedTo)?.name ?? "—"}</span></div>}
            </div>
          </section>

          <section id="artistas" aria-label={tr("Equipo asignado")} className="scroll-mt-20">
            <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 className={h2}><T>Equipo asignado</T></h2>
              {teamFree && <span className="rounded-full bg-ok/12 px-2.5 py-0.5 text-[13px] font-semibold text-ok"><T>todas libres ese día</T></span>}
            </div>
            {teamCards.length > 0 && (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {teamCards.map((m) => (
                  <div key={m.id + m.title} className="card flex flex-col gap-3 rounded-2xl! p-4" style={{ ...apptVars(color(m.id)), boxShadow: `inset 0 4px 0 ${color(m.id)}, var(--shadow-card)` }}>
                    <span className="text-xs font-semibold text-muted">{m.title}</span>
                    <div className="flex items-center gap-3">
                      <span className="avatar-s inline-flex size-11 shrink-0 items-center justify-center rounded-full text-[14px] font-bold">{ini(m.name)}</span>
                      <div className="min-w-0">
                        <div className="truncate text-[17px] font-semibold">{m.name}</div>
                        <div className="truncate text-[13px] text-muted">{[m.detail, !d.booking && st[m.id] && !st[m.id].free ? tr(REASON[st[m.id].reason ?? "busy"]) : ""].filter(Boolean).join(" · ")}</div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {d.appts.length > 0 && <div className="mt-3 flex flex-wrap gap-x-3 text-[13px]">{d.appts.map((a) => <Link key={a.id} className="text-accent hover:underline" href={`/calendar/${a.id}`}>{a.artist}: {fdt(a.start, "d MMM HH:mm")}–{fdt(a.end, "HH:mm")}</Link>)}</div>}
            {editArtists ? <div className="card mt-3 rounded-2xl! p-5">{artistsForm}</div> : (
              <details className="mt-3">
                <summary className="cursor-pointer text-[15px] text-accent"><T>Cambiar artistas</T></summary>
                <div className="card mt-3 rounded-2xl! p-5">{artistsForm}</div>
              </details>
            )}
            {d.booking && <p className="mt-2 text-xs text-muted"><T>Para cambiar de artista, cámbiala en “Artistas”: el calendario se actualiza y el sistema evita que se empalme.</T></p>}
          </section>

          {(d.booking || d.inst.length > 0) && can(staff, "payments.view") && (
            <section aria-label={tr("Pagos")}>
              <h2 className={clsx(h2, "mb-3")}>{d.booking ? <T>Boda confirmada: pagos</T> : <T>Plan de pagos (aún sin anticipo)</T>}</h2>
              <div className="card rounded-2xl! px-5">
                {d.inst.map((x) => (
                  <div key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-3 text-[15px] last:border-0">
                    <span className="min-w-0 flex-1">{installmentLabel(x, locale)} <span className="text-muted">· {fd(x.dueDate, "d MMM yyyy")}</span></span>
                    {x.paidCents > 0 && x.status !== "paid" && <span className="text-xs text-muted">{money(x.paidCents)} <T>pagado</T></span>}
                    <span className="font-semibold tabular-nums">{money(x.amountCents, x.currency)}</span>
                    <span className={clsx("rounded-full px-2 py-0.5 text-xs font-semibold", x.status === "paid" ? "bg-ok/12 text-ok" : x.status === "overdue" ? "bg-bad/12 text-bad" : "bg-fill text-ink/75")}>{te("installmentStatus", x.status)}</span>
                    {x.status !== "paid" && x.status !== "void" && <CopyButton text={payUrl(x.publicToken)} label="Enlace de pago" className="btn-sm" />}
                  </div>
                ))}
                {can(staff, "payments.record") && d.inst.some((x) => x.status !== "paid" && x.status !== "void") && (
                  <details className="border-t border-line py-3">
                    <summary className="cursor-pointer text-[15px] text-accent"><T>Registrar pago</T></summary>
                    <div className="mt-3"><RecordPaymentForm installments={d.inst.filter((x) => x.status !== "paid" && x.status !== "void").map((x) => ({ id: x.id, label: `${installmentLabel(x, locale)} (${money(x.amountCents - x.paidCents)})` }))} ret={`/brides/${i.id}`} /></div>
                  </details>
                )}
              </div>
            </section>
          )}

          <details id="editar-datos" className="group scroll-mt-20" open={sp.edit === "1"}>
            <summary className="cursor-pointer list-none text-[15px] font-semibold"><span className="text-accent"><T>Editar datos de la boda</T></span></summary>
            <div className="card mt-3 rounded-2xl! p-5">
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
                <label><span className="label"><T>Siguiente acción</T></span><input name="nextAction" defaultValue={i.nextAction ? tr(i.nextAction) : ""} className="input" /></label>
                <label><span className="label"><T>Fecha de la acción</T></span><input type="date" name="nextActionAt" defaultValue={i.nextActionAt ? i.nextActionAt.toISOString().slice(0, 10) : ""} className="input" /></label>
                <label><span className="label"><T>Responsable</T></span><select name="assignedTo" defaultValue={i.assignedTo ?? ""} className="input"><option value="">—</option>{d.staffList.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
                <label className="sm:col-span-2"><span className="label"><T>Notas internas</T></span><textarea name="notes" rows={3} defaultValue={i.notes ?? ""} className="input" /></label>
                <div className="sm:col-span-2"><SubmitButton className="btn-primary"><T>Guardar</T></SubmitButton> <span className="text-xs text-muted"><T>Al cambiar datos, genera una nueva versión de la cotización.</T></span></div>
              </form>
            </div>
          </details>
        </div>

        <aside className="min-w-0 space-y-4 lg:col-start-2 lg:row-start-2">
          <section aria-label={tr("Contacto")} className="card rounded-[20px]! px-5 py-1">
            <div className={row}><span className="w-24 shrink-0 text-muted"><T>Teléfono</T></span><span className="min-w-0 truncate">{client?.phoneE164 ?? "—"}</span></div>
            <div className={row}><span className="w-24 shrink-0 text-muted">Instagram</span><span className="min-w-0 truncate">{client?.instagramHandle ? `@${client.instagramHandle}` : "—"}</span></div>
            <div className={row}><span className="w-24 shrink-0 text-muted"><T>Correo</T></span><span className="min-w-0 truncate">{client?.email ?? "—"}</span></div>
            {client && <Link className={clsx(row, "items-center text-accent")} href={`/clients/${client.id}`}><span className="flex-1"><T>Ficha de la clienta</T></span><Icon name="right" size={14} /></Link>}
          </section>

          <section aria-label={tr("Disponibilidad")} className="card rounded-[20px]! p-5">
            <h2 className="text-[17px] font-semibold">{tr("Disponibilidad del {date}", { date: fd(i.weddingDate, "d MMM") })}</h2>
            <ul className="mt-3 space-y-2.5 text-[15px]">
              <li className="flex gap-2.5">{dot(lead ? (leadFree ? "ok" : "bad") : "warn")}
                <span className="min-w-0">{lead ? `${lead.name} · ${leadFree ? tr("libre") : tr(REASON[st[lead.id]?.reason ?? "busy"])}` : <><T>Artista de la novia</T> · <T>por asignar</T></>}
                  {lead && st[lead.id]?.pending.length ? <span className="block text-[13px] text-warn">{tr("cotización pendiente: {names}", { names: st[lead.id].pending.map((p) => day.pendingNames[p]).join(", ") })}</span> : null}</span>
              </li>
              <li className="flex gap-2.5">{dot(freeSocials.length ? "ok" : "bad")}
                <span className="min-w-0">{tr("{n} libres", { n: freeSocials.length })} <T>para sociales</T>{freeSocials.length > 0 && <span className="block text-[13px] text-muted">{freeSocials.map((x) => names[x]).filter(Boolean).join(", ")}</span>}</span>
              </li>
              {i.hairInterest !== "no" && <li className="flex gap-2.5">{dot(day.day.hair.available ? "ok" : "warn")}<span><T>Peinado</T> · {day.day.hair.available ? <T>libre</T> : <T>sin estilista libre</T>}</span></li>}
              <li className="flex gap-2.5">{dot(d.sameDay.length ? "warn" : "none")}
                <span className="min-w-0"><T>Otras novias ese día</T>: {d.sameDay.length}
                  {d.sameDay.map((x) => <Link key={x.i.id} className="block text-[13px] text-accent" href={`/brides/${x.i.id}`}>{x.name} · {[x.artist ?? tr("por asignar"), ...helpersOf(x.i.id)].join(", ")} · {te("stage", x.i.stage)}</Link>)}</span>
              </li>
            </ul>
            <p className="mt-3 text-[13px] text-muted"><T>Horario estimado</T> {fdt(day.window.start, "d MMM HH:mm")} – {fdt(day.window.end, "HH:mm")}</p>
            {!d.booking && lead && !leadFree && <p className="mt-2 text-[13px] text-bad">{tr("{name} ya no está libre ese día.", { name: lead.name })} {freeOthers.length > 0 && tr("Libres: {names}", { names: freeOthers.join(", ") })}</p>}
            <p className="mt-2 text-xs text-muted"><T>La fecha solo se aparta con el anticipo. Si dos novias pagan el mismo día, la primera gana y la otra se marca “Fecha ocupada”.</T></p>
          </section>

          {i.notes && <section aria-label={tr("Notas internas")} className="card rounded-[20px]! p-5"><h2 className="text-[17px] font-semibold"><T>Notas internas</T></h2><p className="mt-2 text-[14px] whitespace-pre-wrap">{i.notes}</p></section>}

          {(answers.length > 0 || i.howFound) && (
            <section aria-label={tr("Respuestas del formulario")} className="card rounded-[20px]! px-5 py-4">
              <h2 className="text-[17px] font-semibold"><T>Respuestas del formulario</T></h2>
              {i.howFound && <div className={clsx(row, "text-[14px]")}><span className="w-32 shrink-0 text-muted"><T>Cómo nos conoció</T></span><span>{howFoundLabel(d.settings, i.howFound, locale)}</span></div>}
              {answers.map(([k, v]) => <div key={k} className={clsx(row, "text-[14px]")}><span className="w-32 shrink-0 text-muted">{k}</span><span className="min-w-0">{String(v)}</span></div>)}
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
