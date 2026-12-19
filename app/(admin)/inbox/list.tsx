import Link from "next/link";
import { and, asc, desc, eq, isNull, or, sql } from "drizzle-orm";
import type { Executor } from "@/lib/db";
import { clients, conversations } from "@/db/schema";
import { Badge, clsx } from "@/components/ui";
import { isOverdue, waitingMinutes } from "@/lib/messaging/rules";
import { T } from "@/components/staff-lang";

export const STATUSES = ["needs_reply", "waiting_client", "closed", "all"] as const;
/** The query parameters that make up the Inbox filter (kept when opening a conversation, so the list beside it matches). */
export const FILTER_KEYS = ["status", "channel", "mine", "tag"] as const;

export function inboxFilter(sp: Record<string, string | undefined>) {
  const status = (STATUSES as readonly string[]).includes(sp.status ?? "") ? sp.status! : "needs_reply";
  return { status, channel: sp.channel, mine: sp.mine, tag: sp.tag };
}

/** "?status=…&channel=…" for the filter, without flash messages. */
export function filterQuery(sp: Record<string, string | undefined>) {
  const qs = new URLSearchParams(FILTER_KEYS.flatMap((k) => (sp[k] ? [[k, sp[k]!]] : [])));
  return qs.size ? `?${qs}` : "";
}

export async function loadConversations(tx: Executor, staffId: string, sp: Record<string, string | undefined>, limit = 200) {
  const f = inboxFilter(sp);
  return tx.select({ c: conversations, name: clients.fullName }).from(conversations).leftJoin(clients, eq(clients.id, conversations.clientId))
    .where(and(
      f.status === "all" ? undefined : eq(conversations.status, f.status as "needs_reply"),
      f.channel ? eq(conversations.channel, f.channel as "whatsapp") : undefined,
      f.mine ? or(eq(conversations.assigneeId, staffId), isNull(conversations.assigneeId)) : undefined,
      f.tag ? sql`${f.tag} = any(${conversations.tags})` : undefined,
    ))
    .orderBy(f.status === "needs_reply" ? asc(conversations.lastInboundAt) : desc(conversations.updatedAt)).limit(limit);
}

type Row = Awaited<ReturnType<typeof loadConversations>>[number];

/**
 * The conversation rows. `compact` is the narrow left pane next to an open conversation (wide screens):
 * one line of preview, the open one highlighted.
 */
export function ConversationRows({ rows, threshold, query, staffNames, dur, fdt, activeId, compact = false }: {
  rows: Row[]; threshold: number; query: string; staffNames: Record<string, string>;
  dur: (min: number) => string; fdt: (d: Date) => string; activeId?: string; compact?: boolean;
}) {
  const now = new Date();
  return (
    <ul className={clsx("divide-y divide-line", !compact && "card")}>
      {rows.map(({ c, name }) => {
        const wait = waitingMinutes(c, now);
        const late = isOverdue(c, threshold, now);
        const intent = (c.triage as { intent?: string } | null)?.intent;
        const active = c.id === activeId;
        return (
          <li key={c.id}>
            <Link href={`/inbox/${c.id}${query}`} aria-current={active ? "page" : undefined}
              className={clsx("flex items-center gap-3 hover:bg-fill/40", compact ? "px-3 py-2.5" : "px-4 py-3", active && "bg-primary/10 hover:bg-primary/10")}>
              <span className="relative shrink-0">
                <Badge tone={c.channel === "whatsapp" ? "ok" : "accent"}>{c.channel === "whatsapp" ? <T>WA</T> : <T>IG</T>}</Badge>
                {late && <span className="absolute -top-1 -right-1 size-2.5 rounded-full bg-bad ring-2 ring-surface" />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className={clsx("font-medium", compact && "truncate")}>{name ?? c.participantName ?? c.participantUsername ?? <T>Sin nombre</T>}</span>
                  {!compact && intent && intent !== "other" && <Badge>{intent === "bridal_inquiry" ? <T>novia</T> : intent === "booking" ? <T>cita</T> : intent === "price_question" ? <T>precio</T> : intent === "payment" ? <T>pago</T> : <T>cambio/cancelación</T>}</Badge>}
                  {!compact && c.tags.map((tg) => <Badge key={tg}>#{tg}</Badge>)}
                  {c.draftBody && <Badge tone="accent"><T>borrador listo</T></Badge>}
                </div>
                <div className="truncate text-sm text-muted">{c.lastMessagePreview}</div>
              </div>
              <div className="shrink-0 text-right text-xs">
                {wait !== null ? <span className={late ? "font-semibold whitespace-nowrap text-bad" : "whitespace-nowrap text-muted"}>{!compact && <span className="max-sm:hidden"><T>espera</T> </span>}{dur(wait)}</span> : <span className="text-muted">{c.updatedAt && fdt(c.updatedAt)}</span>}
                {!compact && <div className="text-muted">{(c.assigneeId && staffNames[c.assigneeId]) ?? ""}</div>}
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
