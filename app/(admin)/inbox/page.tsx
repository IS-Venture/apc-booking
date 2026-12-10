import Link from "next/link";
import { and, asc, desc, eq, isNull, or, sql } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { clients, conversations, staffUsers } from "@/db/schema";
import { PageHeader, Flash, Badge, Empty, Tabs, clsx } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { getSettings } from "@/lib/settings";
import { isOverdue, waitingMinutes } from "@/lib/messaging/rules";

import { simulateInbound } from "./actions";
import { zernioConfigured } from "@/lib/inbox/zernio";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";

const STATUSES = ["needs_reply", "waiting_client", "closed", "all"] as const;

export default async function InboxPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("inbox");
  const { tr, fdt, dur } = await getStaffI18n();
  const sp = await searchParams;
  const status = (STATUSES as readonly string[]).includes(sp.status) ? sp.status : "needs_reply";
  const { rows, s, staffList } = await asStaff(staff.id, async (tx) => ({
    s: await getSettings(tx),
    staffList: await tx.select({ id: staffUsers.id, name: staffUsers.name }).from(staffUsers).where(eq(staffUsers.active, true)),
    rows: await tx.select({ c: conversations, name: clients.fullName }).from(conversations).leftJoin(clients, eq(clients.id, conversations.clientId))
      .where(and(
        status === "all" ? undefined : eq(conversations.status, status as "needs_reply"),
        sp.channel ? eq(conversations.channel, sp.channel as "whatsapp") : undefined,
        sp.mine ? or(eq(conversations.assigneeId, staff.id), isNull(conversations.assigneeId)) : undefined,
        sp.tag ? sql`${sp.tag} = any(${conversations.tags})` : undefined,
      ))
      .orderBy(status === "needs_reply" ? asc(conversations.lastInboundAt) : desc(conversations.updatedAt)).limit(200),
  }));
  const threshold = s["inbox.reply_threshold_min"];
  const q = (patch: Record<string, string | undefined>) => {
    const all: Record<string, string | undefined> = { ...sp, ok: undefined, error: undefined, ...patch };
    return "/inbox?" + new URLSearchParams(Object.entries(all).filter((e): e is [string, string] => !!e[1])).toString();
  };
  return (
    <>
      <PageHeader title="Inbox" subtitle={<><T>Instagram y WhatsApp en un solo lugar. Las más antiguas primero.</T> {!zernioConfigured() && <Badge tone="warn"><T>Modo prueba: Zernio sin conectar</T></Badge>}</>} />
      <Flash sp={sp} />
      <Tabs active={status} items={STATUSES.map((k) => ({ key: k, href: q({ status: k }), label: k === "all" ? "Todas" : k === "needs_reply" ? "Por responder" : k === "waiting_client" ? "Esperando clienta" : "Cerradas" }))} />
      <div className="mb-3 flex flex-wrap gap-2 text-sm">
        <Link className={clsx("btn btn-sm", !sp.channel && "btn-primary")} href={q({ channel: undefined })}><T>Todos</T></Link>
        <Link className={clsx("btn btn-sm", sp.channel === "whatsapp" && "btn-primary")} href={q({ channel: "whatsapp" })}>WhatsApp</Link>
        <Link className={clsx("btn btn-sm", sp.channel === "instagram" && "btn-primary")} href={q({ channel: "instagram" })}>Instagram</Link>
        <Link className={clsx("btn btn-sm", sp.mine && "btn-primary")} href={q({ mine: sp.mine ? undefined : "1" })}><T>Mías y sin asignar</T></Link>
        {s["inbox.tags"].map((tg) => <Link key={tg} className={clsx("btn btn-sm", sp.tag === tg && "btn-primary")} href={q({ tag: sp.tag === tg ? undefined : tg })}>#{tg}</Link>)}
      </div>
      {rows.length ? (
        <ul className="card divide-y divide-line">
          {rows.map(({ c, name }) => {
            const wait = waitingMinutes(c);
            const late = isOverdue(c, threshold);
            const intent = (c.triage as { intent?: string } | null)?.intent;
            return (
              <li key={c.id}>
                <Link href={`/inbox/${c.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-sand/40">
                  <Badge tone={c.channel === "whatsapp" ? "ok" : "accent"}>{c.channel === "whatsapp" ? <T>WA</T> : <T>IG</T>}</Badge>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="font-medium">{name ?? c.participantName ?? c.participantUsername ?? <T>Sin nombre</T>}</span>
                      {intent && intent !== "other" && <Badge>{intent === "bridal_inquiry" ? <T>novia</T> : intent === "booking" ? <T>cita</T> : intent === "price_question" ? <T>precio</T> : intent === "payment" ? <T>pago</T> : <T>cambio/cancelación</T>}</Badge>}
                      {c.tags.map((tg) => <Badge key={tg}>#{tg}</Badge>)}
                      {c.draftBody && <Badge tone="accent"><T>borrador listo</T></Badge>}
                    </div>
                    <div className="truncate text-sm text-muted">{c.lastMessagePreview}</div>
                  </div>
                  <div className="shrink-0 text-right text-xs">
                    {wait !== null ? <span className={late ? "font-semibold whitespace-nowrap text-bad" : "whitespace-nowrap text-muted"}><span className="max-sm:hidden"><T>espera</T> </span>{dur(wait)}</span> : <span className="text-muted">{c.updatedAt && fdt(c.updatedAt)}</span>}
                    <div className="text-muted">{staffList.find((x) => x.id === c.assigneeId)?.name ?? ""}</div>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : <Empty>{status === "needs_reply" ? <T>¡Todo respondido! 🎉</T> : <T>Sin conversaciones.</T>}</Empty>}
      {can(staff.role, "inbox.reply") && (!zernioConfigured() || process.env.NODE_ENV !== "production") && (
        <details className="card mt-6 p-4">
          <summary className="cursor-pointer text-sm font-medium"><T>Simular un mensaje entrante (pruebas)</T></summary>
          <form action={simulateInbound} className="mt-3 grid gap-2 sm:grid-cols-4">
            <select name="channel" className="input"><option value="whatsapp">WhatsApp</option><option value="instagram">Instagram</option></select>
            <input name="from" placeholder={tr("+523312345678 o usuario IG")} className="input" />
            <input name="name" placeholder={tr("Nombre")} className="input" />
            <input name="text" placeholder={tr("Hola, me caso el 14 de marzo de 2027…")} className="input sm:col-span-4" />
            <SubmitButton className="btn-primary sm:col-span-1"><T>Simular</T></SubmitButton>
          </form>
        </details>
      )}
    </>
  );
}
