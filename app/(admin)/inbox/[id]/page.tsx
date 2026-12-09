import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, gte, ne } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { appointments, bridalInquiries, clients, conversations, messages, quickReplies, services, staffUsers } from "@/db/schema";
import { PageHeader, Flash, Card, Badge, Dl, clsx } from "@/components/ui";
import { SubmitButton, AutoSubmitSelect } from "@/components/client";
import { Composer } from "../composer";
import { saveNote, updateConversation, regenerateDraft, createInquiryFromConversation } from "../actions";
import { getSettings } from "@/lib/settings";
import { replyMode, windowClosesAt, windowOpen } from "@/lib/messaging/rules";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { t } from "@/lib/i18n";
import { aiConfigured } from "@/lib/ai/client";

export default async function ConversationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const staff = await requireStaff("inbox");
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
      inquiries: c.clientId ? await tx.select().from(bridalInquiries).where(eq(bridalInquiries.clientId, c.clientId)).orderBy(desc(bridalInquiries.createdAt)) : [],
    };
  });
  if (!d) notFound();
  const { c, client } = d;
  const canReply = can(staff.role, "inbox.reply");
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
        subtitle={<span className="flex flex-wrap items-center gap-2"><Badge tone={c.channel === "whatsapp" ? "ok" : "accent"}>{t("channel", c.channel)}</Badge><Badge>{t("conversationStatus", c.status)}</Badge>{triage?.summary_es && <span>{triage.urgent ? "⚠️ " : ""}{triage.summary_es}</span>}{triage?.location && <Badge>📍 {triage.location}</Badge>}{triage?.language === "en" && <Badge>English</Badge>}</span>}
        actions={<Link href="/inbox" className="btn">← Inbox</Link>}
      />
      <Flash sp={sp} />
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          <div className="card max-h-[60vh] space-y-2 overflow-y-auto p-4" id="thread">
            {d.msgs.map(({ m, author }) => (
              <div key={m.id} className={clsx("flex", m.direction === "in" ? "justify-start" : "justify-end")}>
                <div className={clsx("max-w-[75%] rounded-lg px-3 py-2 text-sm", m.direction === "in" ? "bg-sand/70" : m.direction === "note" ? "border border-dashed border-warn/50 bg-warn/5" : "bg-ink text-white")}>
                  {m.direction === "note" && <div className="mb-1 text-[11px] font-semibold text-warn">Nota interna</div>}
                  <div className="whitespace-pre-wrap">{m.body}</div>
                  {m.attachments.map((a, i) => <div key={i} className="text-xs opacity-80">[{a.type === "story_mention" ? "Te mencionó en su historia" : a.type}] {a.url && <a className="underline" href={a.url} target="_blank">ver</a>}</div>)}
                  <div className={clsx("mt-1 text-[10px]", m.direction === "out" ? "text-white/60" : "text-muted")}>
                    {fmtDateTime(m.createdAt)}{author ? ` · ${author}` : ""}{m.sentVia === "app" ? " · desde el teléfono" : m.sentVia === "external" ? " · fuera de la app" : ""}{m.aiDraft ? " · borrador IA" : ""}
                  </div>
                </div>
              </div>
            ))}
          </div>
          <Card title="Responder" actions={canReply && (
            <form action={regenerateDraft}><input type="hidden" name="id" value={c.id} /><SubmitButton className="btn-sm btn-ghost" pendingText="Pensando…">{c.draftBody ? "Rehacer borrador" : "Sugerir respuesta"}</SubmitButton></form>
          )}>
            <Composer key={c.draftGeneratedAt?.toISOString() ?? "none"} id={c.id} draft={c.draftBody ?? ""} draftAi={aiConfigured()} mode={mode} canReply={canReply}
              quickReplies={d.qr.map((q) => ({ title: q.title, body: q.bodyEs }))} closesAt={closes ? fmtDateTime(closes, "HH:mm 'del' d MMM") : apiOk ? "" : null} />
          </Card>
          <Card title="Nota interna (no la ve la clienta)">
            <form action={saveNote} className="flex gap-2"><input type="hidden" name="id" value={c.id} /><input name="body" className="input" placeholder="Ej. ya le llamé, confirma mañana" /><SubmitButton>Agregar</SubmitButton></form>
          </Card>
        </div>
        <div className="space-y-4">
          <Card title="Clienta" actions={client && can(staff.role, "clients") && <Link className="link text-xs" href={`/clients/${client.id}`}>Ficha completa</Link>}>
            <Dl items={[["Nombre", client?.fullName], ["WhatsApp", client?.phoneE164], ["Instagram", client?.instagramHandle ? `@${client.instagramHandle}` : c.participantUsername], ["Notas", client?.notes]]} />
            {d.upcoming.length > 0 && <div className="mt-3"><div className="label">Próximas citas</div>{d.upcoming.map(({ a, s }) => <Link key={a.id} href={`/calendar/${a.id}`} className="block text-sm link">{fmtDateTime(a.startsAt)} · {s ?? "cita"}</Link>)}</div>}
          </Card>
          {canReply && (
            <Card title="Organizar">
              <form action={updateConversation} className="space-y-2">
                <input type="hidden" name="id" value={c.id} />
                <label className="block"><span className="label">Estado</span>
                  <AutoSubmitSelect name="status" defaultValue={c.status} className="input">
                    <option value="needs_reply">Por responder</option><option value="waiting_client">Esperando a la clienta</option><option value="closed">Cerrada</option>
                  </AutoSubmitSelect>
                </label>
              </form>
              <form action={updateConversation} className="mt-2"><input type="hidden" name="id" value={c.id} />
                <label className="block"><span className="label">Asignada a</span>
                  <AutoSubmitSelect name="assigneeId" defaultValue={c.assigneeId ?? ""} className="input"><option value="">Sin asignar</option>{d.staffList.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</AutoSubmitSelect>
                </label>
              </form>
              <form action={updateConversation} className="mt-2 space-y-1"><input type="hidden" name="id" value={c.id} /><input type="hidden" name="tags" value="" />
                <span className="label">Etiquetas</span>
                <div className="flex flex-wrap gap-2">{d.s["inbox.tags"].map((tg) => <label key={tg} className="flex items-center gap-1 text-sm"><input type="checkbox" name="tags" value={tg} defaultChecked={c.tags.includes(tg)} /> {tg}</label>)}</div>
                <SubmitButton className="btn-sm">Guardar etiquetas</SubmitButton>
              </form>
            </Card>
          )}
          {can(staff.role, "brides") && (
            <Card title="Novia">
              {d.inquiries.length ? d.inquiries.map((i) => (
                <Link key={i.id} href={`/brides/${i.id}`} className="block text-sm link">{fmtDate(i.weddingDate)} · {t("option", i.option)} · {t("stage", i.stage)}</Link>
              )) : (
                <form action={createInquiryFromConversation} className="space-y-2">
                  <input type="hidden" name="id" value={c.id} />
                  <p className="text-xs text-muted">¿Es una novia? Crea su solicitud para cotizar. {triage?.wedding_date ? "La IA detectó la fecha." : ""}</p>
                  <input type="date" name="weddingDate" defaultValue={triage?.wedding_date ?? ""} required className="input" />
                  <select name="option" className="input"><option value="team">Equipo APC</option><option value="ana_paula">Ana Paula</option></select>
                  <SubmitButton>Crear solicitud de novia</SubmitButton>
                </form>
              )}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
