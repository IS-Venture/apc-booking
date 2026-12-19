import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, gte, ne } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { appointments, artists, bridalInquiries, clients, conversations, messages, quickReplies, services, staffUsers } from "@/db/schema";
import { PageHeader, Flash, Card, Badge, Dl, clsx } from "@/components/ui";
import { SubmitButton, AutoSubmitSelect } from "@/components/client";
import { Composer } from "../composer";
import { ConversationRows, filterQuery, loadConversations } from "../list";
import { saveNote, updateConversation, regenerateDraft, createInquiryFromConversation, handoffToWhatsapp, joinClient } from "../actions";
import { NoticeList } from "../../today/notices";
import { pendingNotices } from "@/lib/notifications/notices";
import { extractPhone } from "@/lib/clients/handoff";
import { getSettings } from "@/lib/settings";
import { replyMode, windowClosesAt, windowOpen } from "@/lib/messaging/rules";

import { aiConfigured } from "@/lib/ai/client";
import { T, Opt } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";

export default async function ConversationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const staff = await requireStaff("inbox");
  const { tr, te, fd, fdt, dur } = await getStaffI18n();
  const d = await asStaff(staff.id, async (tx) => {
    const [c] = await tx.select().from(conversations).where(eq(conversations.id, id));
    if (!c) return null;
    const [client] = c.clientId ? await tx.select().from(clients).where(eq(clients.id, c.clientId)) : [];
    return {
      c, client, s: await getSettings(tx),
      msgs: await tx.select({ m: messages, author: staffUsers.name }).from(messages).leftJoin(staffUsers, eq(staffUsers.id, messages.authorId)).where(eq(messages.conversationId, id)).orderBy(asc(messages.createdAt)).limit(300),
      qr: await tx.select().from(quickReplies).orderBy(asc(quickReplies.sort)),
      staffList: await tx.select({ id: staffUsers.id, name: staffUsers.name }).from(staffUsers).where(and(eq(staffUsers.active, true), ne(staffUsers.role, "artist"))),
      upcoming: c.clientId ? await tx.select({ a: appointments, s: services.nameEs }).from(appointments).leftJoin(services, eq(services.id, appointments.serviceId))
        .where(and(eq(appointments.clientId, c.clientId), gte(appointments.startsAt, new Date()), ne(appointments.status, "cancelled"))).orderBy(asc(appointments.startsAt)).limit(5) : [],
      inquiries: c.clientId ? (await tx.select({ i: bridalInquiries, artist: artists.name }).from(bridalInquiries).leftJoin(artists, eq(artists.id, bridalInquiries.artistId))
        .where(eq(bridalInquiries.clientId, c.clientId)).orderBy(desc(bridalInquiries.createdAt))).map((r) => ({ ...r.i, artistName: r.artist })) : [],
      otherConvs: c.clientId ? await tx.select().from(conversations).where(and(eq(conversations.clientId, c.clientId), ne(conversations.id, c.id))).orderBy(desc(conversations.lastInboundAt)) : [],
      notices: c.clientId ? await pendingNotices(tx, { clientId: c.clientId }) : [],
      // the list beside the conversation on wide screens, with the filter she came from
      list: await loadConversations(tx, staff.id, sp, 60),
    };
  });
  if (!d) notFound();
  const { c, client } = d;
  // she typed a phone number here that already belongs to another record (usually her WhatsApp one)
  const typedPhone = client && !client.phoneE164 ? d.msgs.filter(({ m }) => m.direction === "in").map(({ m }) => extractPhone(m.body)).find(Boolean) : null;
  const samePhone = typedPhone ? await asStaff(staff.id, async (tx) => (await tx.select({ id: clients.id, fullName: clients.fullName }).from(clients).where(eq(clients.phoneE164, typedPhone)))[0]) : null;
  const hasWhatsapp = c.channel === "whatsapp" || d.otherConvs.some((o) => o.channel === "whatsapp");
  const canReply = can(staff, "inbox.reply");
  // Without a Zernio key sends are mocked (stored locally), so the API path stays testable.
  const apiOk = !!c.zernioConversationId;
  const rm = replyMode({ channel: c.channel, lastInboundAt: c.lastInboundAt, apiConfigured: apiOk, draft: c.draftBody ?? "", phoneE164: client?.phoneE164, instagramHandle: client?.instagramHandle ?? c.participantUsername });
  const mode = rm.mode === "wa_link" ? { mode: "wa_link" as const, phone: client?.phoneE164 ?? "" } : rm.mode === "ig_copy" ? { mode: "ig_copy" as const, url: rm.url } : rm;
  const closes = windowOpen(c.lastInboundAt) ? windowClosesAt(c.lastInboundAt) : null;
  const triage = c.triage as { intent?: string; summary_es?: string; urgent?: boolean; wedding_date?: string | null; location?: string | null; language?: string; source?: string } | null;
  return (
    <>
      <PageHeader
        title={client?.fullName ?? c.participantName ?? "Conversación"}
        subtitle={<span className="flex flex-wrap items-center gap-2"><Badge tone={c.channel === "whatsapp" ? "ok" : "accent"}>{te("channel", c.channel)}</Badge><Badge>{te("conversationStatus", c.status)}</Badge>{triage?.summary_es && <span>{triage.urgent ? "⚠️ " : ""}{triage.summary_es}</span>}{triage?.location && <Badge>📍 {triage.location}</Badge>}{triage?.language === "en" && <Badge><T>English</T></Badge>}</span>}
        actions={<Link href={`/inbox${filterQuery(sp)}`} className="btn xl:hidden"><T>← Inbox</T></Link>}
      />
      <Flash sp={sp} />
      <div className="grid gap-4 lg:grid-cols-[1fr_340px] xl:grid-cols-[300px_minmax(0,1fr)_320px]">
        <nav aria-label={tr("Conversaciones")} className="card sticky top-4 max-h-[calc(100vh-2rem)] self-start overflow-hidden max-xl:hidden" data-testid="inbox-pane">
          <div className="flex items-center justify-between border-b border-line px-3 py-2.5">
            <Link href={`/inbox${filterQuery(sp)}`} className="text-sm font-semibold"><T>Inbox</T></Link>
            <span className="text-xs text-muted tabular-nums">{d.list.length}</span>
          </div>
          <div className="max-h-[calc(100vh-5rem)] overflow-y-auto">
            {d.list.length ? <ConversationRows compact rows={d.list} activeId={c.id} threshold={d.s["inbox.reply_threshold_min"]} query={filterQuery(sp)} staffNames={{}} dur={dur} fdt={(x) => fdt(x, "d MMM")} />
              : <p className="px-3 py-6 text-center text-sm text-muted"><T>Sin conversaciones.</T></p>}
          </div>
        </nav>
        <div className="min-w-0 space-y-4">
          <div className="card max-h-[60vh] space-y-2 overflow-y-auto p-4" id="thread">
            {d.msgs.map(({ m, author }) => (
              <div key={m.id} className={clsx("flex", m.direction === "in" ? "justify-start" : "justify-end")}>
                <div className={clsx("max-w-[75%] rounded-lg px-3 py-2 text-sm", m.direction === "in" ? "bg-sand/70" : m.direction === "note" ? "border border-dashed border-warn/50 bg-warn/5" : "bg-primary text-white")}>
                  {m.direction === "note" && <div className="mb-1 text-[11px] font-semibold text-warn"><T>Nota interna</T></div>}
                  <div className="whitespace-pre-wrap">{m.direction === "note" && !author ? <T>{m.body ?? ""}</T> : m.body}</div>
                  {m.attachments.map((a, i) => <div key={i} className="text-xs opacity-80">[{a.type === "story_mention" ? <T>Te mencionó en su historia</T> : a.type}] {a.url && <a className="underline" href={a.url} target="_blank"><T>ver</T></a>}</div>)}
                  <div className={clsx("mt-1 text-[10px]", m.direction === "out" ? "text-white/60" : "text-muted")}>
                    {fdt(m.createdAt)}{author ? ` · ${author}` : ""}{m.sentVia === "app" ? <T> · desde el teléfono</T> : m.sentVia === "external" ? <T> · fuera de la app</T> : ""}{m.aiDraft ? <T> · borrador IA</T> : ""}
                  </div>
                </div>
              </div>
            ))}
          </div>
          <Card title="Responder" actions={canReply && (
            <form action={regenerateDraft}><input type="hidden" name="id" value={c.id} /><SubmitButton className="btn-sm btn-ghost" pendingText="Pensando…">{c.draftBody ? <T>Rehacer borrador</T> : <T>Sugerir respuesta</T>}</SubmitButton></form>
          )}>
            <Composer key={c.draftGeneratedAt?.toISOString() ?? "none"} id={c.id} draft={c.draftBody ?? ""} draftAi={aiConfigured()} mode={mode} canReply={canReply}
              quickReplies={d.qr.map((q) => ({ title: q.title, body: q.bodyEs }))} closesAt={closes ? fdt(closes, "HH:mm 'del' d MMM") : apiOk ? "" : null} />
          </Card>
          <Card title="Nota interna (no la ve la clienta)">
            <form action={saveNote} className="flex gap-2"><input type="hidden" name="id" value={c.id} /><input name="body" className="input" placeholder={tr("Ej. ya le llamé, confirma mañana")} /><SubmitButton><T>Agregar</T></SubmitButton></form>
          </Card>
        </div>
        <div className="space-y-4">
          <Card title="Clienta" actions={client && can(staff, "clients") && <Link className="link text-xs" href={`/clients/${client.id}`}><T>Ficha completa</T></Link>}>
            <Dl items={[["Nombre", client?.fullName], ["WhatsApp", client?.phoneE164], ["Instagram", client?.instagramHandle ? `@${client.instagramHandle}` : c.participantUsername], ["Notas", client?.notes]]} />
            {d.otherConvs.length > 0 && (
              <div className="mt-3"><div className="label"><T>Sus otros chats</T></div>
                {d.otherConvs.map((o) => <Link key={o.id} href={`/inbox/${o.id}`} className="flex items-center gap-2 py-0.5 text-sm"><Badge tone={o.channel === "whatsapp" ? "ok" : "accent"}>{te("channel", o.channel)}</Badge><span className="truncate link">{o.lastMessagePreview}</span></Link>)}
              </div>
            )}
            {samePhone && samePhone.id !== client?.id && can(staff, "clients") && (
              <div className="mt-3 space-y-2 rounded-md bg-sand/60 p-3 text-sm">
                <p>{tr("Escribió el número {phone}, que ya está en la ficha de {name}. Si es la misma persona, une las fichas.", { phone: typedPhone!, name: samePhone.fullName })}</p>
                <form action={joinClient}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="from" value={samePhone.id} />
                  <SubmitButton className="btn-sm" confirm={tr("¿Unir a {name} en esta ficha? No se puede deshacer.", { name: samePhone.fullName })}><T>Unir en esta ficha</T></SubmitButton></form>
              </div>
            )}
            {client && can(staff, "clients") && <Link className="mt-3 block text-xs link" href={`/clients/${client.id}#unir`}><T>¿Escribió también por otro canal? Unir fichas</T></Link>}
            {d.upcoming.length > 0 && <div className="mt-3"><div className="label"><T>Próximas citas</T></div>{d.upcoming.map(({ a, s }) => <Link key={a.id} href={`/calendar/${a.id}`} className="block text-sm link">{fdt(a.startsAt)} · {s ?? <T>cita</T>}</Link>)}</div>}
          </Card>
          {d.notices.length > 0 && (
            <Card title="Avisos por enviar">
              <NoticeList items={d.notices} canSend={canReply} ret={`/inbox/${c.id}`} showClient={false} fdt={(x) => fdt(x)} tr={tr} />
            </Card>
          )}
          {canReply && c.channel === "instagram" && client && (
            <Card title="Pasar a WhatsApp">
              <p className="mb-2 text-xs text-muted"><T>Pone en la respuesta un enlace a WhatsApp del estudio con su código. Cuando lo envíe, su chat de WhatsApp quedará en esta misma ficha.</T></p>
              {hasWhatsapp && <p className="mb-2 text-sm text-ok"><T>Ya escribe también por WhatsApp.</T></p>}
              <form action={handoffToWhatsapp}><input type="hidden" name="id" value={c.id} /><SubmitButton className="btn-sm"><T>Poner enlace de WhatsApp en la respuesta</T></SubmitButton></form>
            </Card>
          )}
          {canReply && (
            <Card title="Organizar">
              <form action={updateConversation} className="space-y-2">
                <input type="hidden" name="id" value={c.id} />
                <label className="block"><span className="label"><T>Estado</T></span>
                  <AutoSubmitSelect name="status" defaultValue={c.status} className="input">
                    <Opt value="needs_reply">Por responder</Opt><Opt value="waiting_client">Esperando a la clienta</Opt><Opt value="closed">Cerrada</Opt>
                  </AutoSubmitSelect>
                </label>
              </form>
              <form action={updateConversation} className="mt-2"><input type="hidden" name="id" value={c.id} />
                <label className="block"><span className="label"><T>Asignada a</T></span>
                  <AutoSubmitSelect name="assigneeId" defaultValue={c.assigneeId ?? ""} className="input"><Opt value="">Sin asignar</Opt>{d.staffList.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</AutoSubmitSelect>
                </label>
              </form>
              <form action={updateConversation} className="mt-2 space-y-1"><input type="hidden" name="id" value={c.id} /><input type="hidden" name="tags" value="" />
                <span className="label"><T>Etiquetas</T></span>
                <div className="flex flex-wrap gap-2">{d.s["inbox.tags"].map((tg) => <label key={tg} className="flex items-center gap-1 text-sm"><input type="checkbox" name="tags" value={tg} defaultChecked={c.tags.includes(tg)} /> {tg}</label>)}</div>
                <SubmitButton className="btn-sm"><T>Guardar etiquetas</T></SubmitButton>
              </form>
            </Card>
          )}
          {can(staff, "brides") && (
            <Card title="Novia">
              {d.inquiries.length ? d.inquiries.map((i) => (
                <Link key={i.id} href={`/brides/${i.id}`} className="block text-sm link">{fd(i.weddingDate)} · {i.artistName ?? tr("artista por asignar")} · {te("stage", i.stage)}</Link>
              )) : (
                <form action={createInquiryFromConversation} className="space-y-2">
                  <input type="hidden" name="id" value={c.id} />
                  <p className="text-xs text-muted"><T>¿Es una novia? Crea su solicitud y asígnale artista en su página.</T> {triage?.wedding_date ? <T>La IA detectó la fecha.</T> : ""}</p>
                  <input type="date" name="weddingDate" defaultValue={triage?.wedding_date ?? ""} required className="input" />
                  <SubmitButton><T>Crear solicitud de novia</T></SubmitButton>
                </form>
              )}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
