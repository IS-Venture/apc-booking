import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, gte, ne, sql } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { appointments, artists, bridalInquiries, clients, conversations, messages, quickReplies, services, staffUsers } from "@/db/schema";
import { PageHeader, Flash, Card, Badge, clsx } from "@/components/ui";
import { Icon } from "@/components/icons";
import { SubmitButton, AutoSubmitSelect } from "@/components/client";
import { Composer } from "../composer";
import { ChatAvatar, InboxPane, InboxSubtitle, MineToggle, filterQuery, loadConversations, statusCounts } from "../list";
import { updateConversation, createInquiryFromConversation, handoffToWhatsapp, joinClient } from "../actions";
import { NoticeList } from "../../today/notices";
import { pendingNotices } from "@/lib/notifications/notices";
import { extractPhone } from "@/lib/clients/handoff";
import { getSettings } from "@/lib/settings";
import { replyMode, waitingMinutes, windowClosesAt, windowOpen } from "@/lib/messaging/rules";

import { aiConfigured } from "@/lib/ai/client";
import { T, Opt } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { serviceNameIn } from "@/lib/calendar";

export default async function ConversationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const staff = await requireStaff("inbox");
  const { tr, te, fd, fdt, dur, locale } = await getStaffI18n();
  const d = await asStaff(staff.id, async (tx) => {
    const [c] = await tx.select().from(conversations).where(eq(conversations.id, id));
    if (!c) return null;
    const [client] = c.clientId ? await tx.select().from(clients).where(eq(clients.id, c.clientId)) : [];
    return {
      c, client, s: await getSettings(tx),
      msgs: await tx.select({ m: messages, author: staffUsers.name }).from(messages).leftJoin(staffUsers, eq(staffUsers.id, messages.authorId)).where(eq(messages.conversationId, id)).orderBy(asc(messages.createdAt)).limit(300),
      qr: await tx.select().from(quickReplies).orderBy(asc(quickReplies.sort)),
      staffList: await tx.select({ id: staffUsers.id, name: staffUsers.name }).from(staffUsers).where(and(eq(staffUsers.active, true), ne(staffUsers.role, "artist"))),
      upcoming: c.clientId ? await tx.select({ a: appointments, s: serviceNameIn(locale) }).from(appointments).leftJoin(services, eq(services.id, appointments.serviceId))
        .where(and(eq(appointments.clientId, c.clientId), gte(appointments.startsAt, new Date()), ne(appointments.status, "cancelled"))).orderBy(asc(appointments.startsAt)).limit(5) : [],
      inquiries: c.clientId ? (await tx.select({ i: bridalInquiries, artist: artists.name }).from(bridalInquiries).leftJoin(artists, eq(artists.id, bridalInquiries.artistId))
        .where(eq(bridalInquiries.clientId, c.clientId)).orderBy(desc(bridalInquiries.createdAt))).map((r) => ({ ...r.i, artistName: r.artist })) : [],
      otherConvs: c.clientId ? await tx.select().from(conversations).where(and(eq(conversations.clientId, c.clientId), ne(conversations.id, c.id))).orderBy(desc(conversations.lastInboundAt)) : [],
      notices: c.clientId ? await pendingNotices(tx, { clientId: c.clientId }) : [],
      // the list beside the conversation on wide screens, with the filter she came from
      list: await loadConversations(tx, staff.id, sp, 60),
      counts: await statusCounts(tx, staff.id, sp),
      pastCount: c.clientId ? (await tx.select({ n: sql<number>`count(*)::int` }).from(appointments).where(eq(appointments.clientId, c.clientId)))[0].n : 0,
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
  const name = client?.fullName ?? c.participantName ?? c.participantUsername;
  const lastIn = [...d.msgs].reverse().find(({ m }) => m.direction === "in")?.m.id;
  const waitingMin = c.status === "needs_reply" ? waitingMinutes(c, new Date()) : null;
  const dayKey = (x: Date) => fd(x, "yyyy-MM-dd");
  const today = dayKey(new Date());
  const row = "flex items-center gap-3 border-b border-line px-3.5 py-2.5 last:border-0 text-[13px]";
  const selectCls = "input h-8! w-auto! py-0! pr-7! font-medium sm:text-[13px]!";
  const statusSelect = clsx(selectCls, c.status === "needs_reply" && "text-bad");
  return (
    <>
      <PageHeader
        title={<><span className="max-xl:hidden"><T>Inbox</T></span><span className="xl:hidden">{name ?? <T>Conversación</T>}</span></>}
        subtitle={<span className="max-xl:hidden"><InboxSubtitle /></span>}
        actions={<><span className="max-xl:hidden"><MineToggle sp={sp} /></span><Link href={`/inbox${filterQuery(sp)}`} className="btn btn-sm xl:hidden"><T>← Inbox</T></Link></>}
      />
      <div className="lg:-mx-8 lg:-mt-6 lg:-mb-8 lg:grid lg:h-[calc(100dvh-52px)] lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[330px_minmax(0,1fr)_300px]">
        <nav aria-label={tr("Conversaciones")} className="overflow-y-auto border-r border-line bg-surface max-xl:hidden" data-testid="inbox-pane">
          <InboxPane sp={sp} rows={d.list} counts={d.counts} activeId={c.id} tags={d.s["inbox.tags"]} threshold={d.s["inbox.reply_threshold_min"]} staffNames={{}} />
        </nav>

        <div className="flex min-w-0 flex-col lg:min-h-0 lg:border-r lg:border-line lg:bg-surface">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-line pb-3 lg:border-b lg:px-5 lg:py-3">
            <ChatAvatar name={name} channel={c.channel} size={36} />
            <div className="min-w-[8rem] flex-1">
              <div className="truncate text-[15px] font-semibold max-xl:hidden">{name ?? <T>Sin nombre</T>}</div>
              <div className="truncate text-xs text-muted">{te("channel", c.channel)}{client?.phoneE164 ? ` · ${client.phoneE164}` : c.participantUsername ? ` · @${c.participantUsername}` : ""}</div>
            </div>
            {canReply ? (
              <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
                <form action={updateConversation} className="flex items-center gap-1.5"><input type="hidden" name="id" value={c.id} />
                  <span className="sr-only 2xl:not-sr-only"><T>Estado</T></span>
                  <AutoSubmitSelect name="status" defaultValue={c.status} className={statusSelect} aria-label={tr("Estado")}>
                    <Opt value="needs_reply">Por responder</Opt><Opt value="waiting_client">Esperando a la clienta</Opt><Opt value="closed">Cerrada</Opt>
                  </AutoSubmitSelect>
                </form>
                <form action={updateConversation} className="flex items-center gap-1.5"><input type="hidden" name="id" value={c.id} />
                  <span className="sr-only 2xl:not-sr-only"><T>Asignada a</T></span>
                  <AutoSubmitSelect name="assigneeId" defaultValue={c.assigneeId ?? ""} className={selectCls} aria-label={tr("Asignada a")}><Opt value="">Sin asignar</Opt>{d.staffList.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</AutoSubmitSelect>
                </form>
              </div>
            ) : <Badge>{te("conversationStatus", c.status)}</Badge>}
            {(triage?.summary_es || triage?.location || triage?.language === "en") && (
              <div className="flex w-full flex-wrap items-center gap-2 text-xs text-muted">
                {triage?.summary_es && <span>{triage.urgent ? "⚠️ " : ""}{triage.summary_es}</span>}
                {triage?.location && <Badge>📍 {triage.location}</Badge>}
                {triage?.language === "en" && <Badge><T>English</T></Badge>}
              </div>
            )}
          </div>
          <div className="lg:px-0"><div className="lg:px-5 lg:pt-3 empty:hidden"><Flash sp={sp} /></div></div>
          <Composer key={c.draftGeneratedAt?.toISOString() ?? "none"} id={c.id} draft={c.draftBody ?? ""} draftAi={aiConfigured()} mode={mode} canReply={canReply} channel={c.channel}
            quickReplies={d.qr.map((q) => ({ title: q.title, body: q.bodyEs }))} closesAt={closes ? fdt(closes, "HH:mm 'del' d MMM") : apiOk ? "" : null}>
            {d.msgs.map(({ m, author }, i) => {
              const prev = d.msgs[i - 1]?.m;
              const next = d.msgs[i + 1]?.m;
              const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
              // messages from the same side within a few minutes form a group, as in WhatsApp and Instagram
              const joins = (x: typeof m | undefined, y: typeof m) => !!x && x.direction === y.direction && y.direction !== "note" && Math.abs(+y.createdAt - +x.createdAt) < 5 * 60_000 && dayKey(x.createdAt) === dayKey(y.createdAt);
              const first = !joins(prev, m);
              const last = !joins(next, m) || (next && dayKey(next.createdAt) !== dayKey(m.createdAt));
              const mine = m.direction !== "in";
              const wa = c.channel === "whatsapp";
              const time = fdt(m.createdAt, "HH:mm");
              const extra = [author, m.sentVia === "app" ? tr("desde el teléfono") : m.sentVia === "external" ? tr("fuera de la app") : null, m.aiDraft ? tr("borrador IA") : null].filter(Boolean).join(" · ");
              const waiting = m.id === lastIn && waitingMin !== null;
              return (
                <div key={m.id} className={clsx(first ? "mt-2.5" : "mt-0.5", newDay && "mt-0")}>
                  {newDay && (
                    <div className="flex justify-center pt-1 pb-2.5">
                      <span className="chat-day rounded-lg px-2.5 py-1 text-[12px] font-medium">{dayKey(m.createdAt) === today ? <T>Hoy</T> : fd(m.createdAt, "EEEE d 'de' MMMM")}</span>
                    </div>
                  )}
                  {m.direction === "note" ? (
                    <div className="flex justify-center">
                      <div className="max-w-[85%] rounded-xl border border-dashed border-warn/50 bg-[#fff8db] px-3.5 py-2 text-[13.5px] leading-snug text-ink [overflow-wrap:anywhere] dark:bg-[#2b2410]">
                        <div className="mb-0.5 text-[11px] font-semibold text-warn"><T>Nota interna</T> · {time}{author ? ` · ${author}` : ""}</div>
                        <div className="whitespace-pre-wrap">{!author ? <T>{m.body ?? ""}</T> : linkify(m.body ?? "")}</div>
                      </div>
                    </div>
                  ) : (
                    <div className={clsx("flex flex-col", mine ? "items-end" : "items-start")}>
                      <div className={clsx(
                        "relative max-w-[82%] text-[14.5px] leading-[1.38] [overflow-wrap:anywhere] sm:max-w-[68%]",
                        mine ? "bub-out" : "bub-in",
                        wa ? clsx("rounded-[8px] px-2.5 pt-1.5 pb-1.5", first && "bub-tail", first && (mine ? "rounded-tr-none" : "rounded-tl-none"))
                          : clsx("rounded-[20px] px-3.5 py-2", mine ? clsx(!first && "rounded-tr-[5px]", !last && "rounded-br-[5px]") : clsx(!first && "rounded-tl-[5px]", !last && "rounded-bl-[5px]")),
                      )}>
                        <span className="whitespace-pre-wrap">{linkify(m.body ?? "")}</span>
                        {m.attachments.map((a, j) => <div key={j} className="text-xs opacity-80">[{a.type === "story_mention" ? <T>Te mencionó en su historia</T> : a.type}] {a.url && <a href={a.url} target="_blank" rel="noopener"><T>ver</T></a>}</div>)}
                        {wa && <>
                          {/* room for the time on the last line, then the time in the corner */}
                          <span aria-hidden className="inline-block w-11" />
                          <span className="bub-meta absolute right-2 bottom-1 text-[11px] leading-none tabular-nums">{time}</span>
                        </>}
                      </div>
                      {(last && (!wa || extra)) || waiting ? (
                        <div className="mt-1 mb-0.5 px-1.5 text-[11px] text-muted">
                          {[!wa ? time : null, extra || null].filter(Boolean).join(" · ")}
                          {waiting && <span className="font-semibold text-bad">{!wa || extra ? " · " : ""}{tr("espera hace {time}", { time: dur(waitingMin!) })}</span>}
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>
              );
            })}
          </Composer>
        </div>

        <aside className="space-y-5 max-lg:mt-8 lg:overflow-y-auto lg:px-4 lg:py-5" aria-label={tr("Clienta")}>
          <div className="text-center">
            <div className="flex justify-center"><ChatAvatar name={name} channel={c.channel} size={56} /></div>
            <div className="mt-2 text-[15px] font-semibold">{name ?? <T>Sin nombre</T>}</div>
            <div className="text-xs text-muted">{!client ? <T>sin ficha</T> : d.pastCount === 0 ? <T>clienta nueva</T> : d.pastCount === 1 ? <T>1 cita</T> : tr("{n} citas", { n: d.pastCount })} · {c.channel === "whatsapp" ? <T>llegó por WhatsApp</T> : <T>llegó por Instagram</T>}</div>
          </div>
          <div className="card overflow-hidden">
            <div className={row}><span className="w-20 shrink-0 text-muted"><T>Teléfono</T></span><span className="min-w-0 truncate">{client?.phoneE164 ?? "—"}</span></div>
            <div className={row}><span className="w-20 shrink-0 text-muted">Instagram</span><span className="min-w-0 truncate">{client?.instagramHandle ? `@${client.instagramHandle}` : c.participantUsername ? `@${c.participantUsername}` : "—"}</span></div>
            <div className={row}><span className="w-20 shrink-0 text-muted"><T>Idioma</T></span><span>{(client?.language ?? triage?.language) === "en" ? "English" : "Español"}</span></div>
            {client?.notes && <div className={row}><span className="w-20 shrink-0 self-start text-muted"><T>Notas</T></span><span className="min-w-0 whitespace-pre-wrap">{client.notes}</span></div>}
            {client && can(staff, "clients") && <Link className={clsx(row, "text-accent hover:bg-fill/40")} href={`/clients/${client.id}`}><span className="flex-1"><T>Ficha completa</T></span><span className="text-muted/60"><Icon name="right" size={14} /></span></Link>}
          </div>
          {d.otherConvs.length > 0 && (
            <Card title="Sus otros chats" className="[&>div:last-child]:p-0!">
              {d.otherConvs.map((o) => <Link key={o.id} href={`/inbox/${o.id}`} className={clsx(row, "hover:bg-fill/40")}><Badge tone={o.channel === "whatsapp" ? "ok" : "accent"}>{te("channel", o.channel)}</Badge><span className="truncate text-accent">{o.lastMessagePreview}</span></Link>)}
            </Card>
          )}
          {samePhone && samePhone.id !== client?.id && can(staff, "clients") && (
            <div className="space-y-2 rounded-xl bg-warn/10 p-3 text-[13px]">
              <p>{tr("Escribió el número {phone}, que ya está en la ficha de {name}. Si es la misma persona, une las fichas.", { phone: typedPhone!, name: samePhone.fullName })}</p>
              <form action={joinClient}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="from" value={samePhone.id} />
                <SubmitButton className="btn-sm" confirm={tr("¿Unir a {name} en esta ficha? No se puede deshacer.", { name: samePhone.fullName })}><T>Unir en esta ficha</T></SubmitButton></form>
            </div>
          )}
          <Card title="Próximas citas" className="[&>div:last-child]:p-0!">
            {d.upcoming.length ? d.upcoming.map(({ a, s }) => <Link key={a.id} href={`/calendar/${a.id}`} className={clsx(row, "hover:bg-fill/40")}><span className="flex-1 truncate">{fdt(a.startsAt, "EEE d MMM, HH:mm")} · {s ?? <T>cita</T>}</span><span className="text-muted/60"><Icon name="right" size={14} /></span></Link>)
              : <div className={clsx(row, "text-muted")}><T>Ninguna todavía</T></div>}
            {client && can(staff, "calendar.edit") && <Link href={`/calendar/new?client=${client.id}`} className={clsx(row, "text-accent hover:bg-fill/40")}><Icon name="plus" size={14} /><T>Agendar cita</T></Link>}
          </Card>
          <Card title="Etiquetas">
            {canReply ? (
              <form action={updateConversation} className="space-y-2.5"><input type="hidden" name="id" value={c.id} /><input type="hidden" name="tags" value="" />
                <div className="flex flex-wrap gap-1.5">{d.s["inbox.tags"].map((tg) => (
                  <label key={tg} className="cursor-pointer rounded-[6px] bg-fill px-2 py-0.5 text-xs font-semibold text-ink/80 has-checked:bg-primary/12 has-checked:text-primary">
                    <input type="checkbox" name="tags" value={tg} defaultChecked={c.tags.includes(tg)} className="sr-only" /><T>{tg}</T>
                  </label>
                ))}</div>
                <SubmitButton className="btn-sm"><T>Guardar etiquetas</T></SubmitButton>
              </form>
            ) : <div className="flex flex-wrap gap-1.5">{c.tags.length ? c.tags.map((tg) => <Badge key={tg}><T>{tg}</T></Badge>) : <span className="text-sm text-muted">—</span>}</div>}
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
              <form action={handoffToWhatsapp}><input type="hidden" name="id" value={c.id} /><SubmitButton className="btn-sm h-auto! py-1.5! text-left whitespace-normal!"><T>Poner enlace de WhatsApp en la respuesta</T></SubmitButton></form>
            </Card>
          )}
          <div className="card overflow-hidden">
            {can(staff, "brides") && (d.inquiries.length ? d.inquiries.map((i) => (
              <Link key={i.id} href={`/brides/${i.id}`} className={clsx(row, "hover:bg-fill/40")}><span className="text-novia"><Icon name="heart" size={14} /></span><span className="min-w-0 flex-1 truncate">{fd(i.weddingDate)} · {i.artistName ?? tr("artista por asignar")} · {te("stage", i.stage)}</span></Link>
            )) : (
              <details className="group border-b border-line last:border-0">
                <summary className={clsx(row, "cursor-pointer list-none border-0 text-accent hover:bg-fill/40")}><span className="text-novia"><Icon name="heart" size={14} /></span><T>¿Es novia? Crear solicitud</T></summary>
                <form action={createInquiryFromConversation} className="space-y-2 px-3.5 pb-3">
                  <input type="hidden" name="id" value={c.id} />
                  <p className="text-xs text-muted"><T>Crea su solicitud y asígnale artista en su página.</T> {triage?.wedding_date ? <T>La IA detectó la fecha.</T> : ""}</p>
                  <input type="date" name="weddingDate" defaultValue={triage?.wedding_date ?? ""} required className="input" aria-label={tr("Fecha de la boda")} />
                  <SubmitButton className="btn-sm btn-primary"><T>Crear solicitud de novia</T></SubmitButton>
                </form>
              </details>
            ))}
            {client && can(staff, "clients") && <Link className={clsx(row, "text-accent hover:bg-fill/40")} href={`/clients/${client.id}#unir`}><span className="text-accent"><Icon name="people" size={14} /></span><T>¿Escribió por otro canal? Unir</T></Link>}
          </div>
        </aside>
      </div>
    </>
  );
}

/** Web addresses in a message become links (they open in a new tab); everything else stays text. */
function linkify(text: string): React.ReactNode[] {
  return text.split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]'])/g).map((part, i) =>
    i % 2 ? <a key={i} href={part} target="_blank" rel="noopener noreferrer">{part}</a> : part);
}
