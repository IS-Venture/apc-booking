import Link from "next/link";
import { and, asc, desc, eq, ilike, isNull, or, sql } from "drizzle-orm";
import type { Executor } from "@/lib/db";
import { clients, conversations } from "@/db/schema";
import { Badge, clsx } from "@/components/ui";
import { zernioConfigured } from "@/lib/inbox/zernio";
import { Icon } from "@/components/icons";
import { isOverdue, waitingMinutes } from "@/lib/messaging/rules";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";

export const STATUSES = ["needs_reply", "waiting_client", "closed", "all"] as const;
/** The query parameters that make up the Inbox filter (kept when opening a conversation, so the list beside it matches). */
export const FILTER_KEYS = ["status", "channel", "mine", "tag", "q"] as const;

export function inboxFilter(sp: Record<string, string | undefined>) {
  const status = (STATUSES as readonly string[]).includes(sp.status ?? "") ? sp.status! : "needs_reply";
  return { status, channel: sp.channel, mine: sp.mine, tag: sp.tag, q: sp.q?.trim().slice(0, 80) || undefined };
}

/** "?status=…&channel=…" for the filter, without flash messages. */
export function filterQuery(sp: Record<string, string | undefined>) {
  const qs = new URLSearchParams(FILTER_KEYS.flatMap((k) => (sp[k] ? [[k, sp[k]!]] : [])));
  return qs.size ? `?${qs}` : "";
}

/** Everything in the filter but the status: shared by the list and the counts on the status tabs. */
function filterWhere(staffId: string, f: ReturnType<typeof inboxFilter>) {
  const like = f.q ? `%${f.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : "";
  return and(
    f.channel ? eq(conversations.channel, f.channel as "whatsapp") : undefined,
    f.mine ? or(eq(conversations.assigneeId, staffId), isNull(conversations.assigneeId)) : undefined,
    f.tag ? sql`${f.tag} = any(${conversations.tags})` : undefined,
    f.q ? or(ilike(clients.fullName, like), ilike(conversations.participantName, like), ilike(conversations.participantUsername, like), ilike(conversations.lastMessagePreview, like)) : undefined,
  );
}

export async function loadConversations(tx: Executor, staffId: string, sp: Record<string, string | undefined>, limit = 200) {
  const f = inboxFilter(sp);
  return tx.select({ c: conversations, name: clients.fullName }).from(conversations).leftJoin(clients, eq(clients.id, conversations.clientId))
    .where(and(f.status === "all" ? undefined : eq(conversations.status, f.status as "needs_reply"), filterWhere(staffId, f)))
    .orderBy(f.status === "needs_reply" ? asc(conversations.lastInboundAt) : desc(conversations.updatedAt)).limit(limit);
}

/** How many conversations each status tab holds with the rest of the filter applied. */
export async function statusCounts(tx: Executor, staffId: string, sp: Record<string, string | undefined>) {
  const rows = await tx.select({ status: conversations.status, n: sql<number>`count(*)::int` }).from(conversations).leftJoin(clients, eq(clients.id, conversations.clientId))
    .where(filterWhere(staffId, inboxFilter(sp))).groupBy(conversations.status);
  const by = Object.fromEntries(rows.map((r) => [r.status, r.n])) as Record<string, number>;
  return { ...by, all: rows.reduce((a, r) => a + r.n, 0) } as Record<string, number>;
}

/** Two initials for a name ("Andrea Ruiz" → AR), or the channel when she has none. */
export function initialsOf(name: string | null | undefined, channel: string) {
  const parts = (name ?? "").replace(/[^\p{L} ]/gu, "").split(" ").filter(Boolean);
  const i = parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] ?? "").slice(0, 2);
  return i.toUpperCase() || (channel === "whatsapp" ? "WA" : "IG");
}

/** A round avatar with her initials, tinted by channel (WhatsApp green, Instagram pink). */
export function ChatAvatar({ name, channel, size = 36, onBlue = false }: { name: string | null | undefined; channel: string; size?: number; onBlue?: boolean }) {
  const tint = channel === "whatsapp" ? (onBlue ? "bg-white text-ok" : "bg-ok/15 text-ok") : onBlue ? "bg-white text-[#c1124f]" : "bg-[#E1306C]/12 text-[#c1124f] dark:text-[#ff6b9d]";
  return (
    <span aria-hidden className={clsx("inline-flex shrink-0 items-center justify-center rounded-full font-semibold", tint)}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.34) }}>{initialsOf(name, channel)}</span>
  );
}

const INTENT: Record<string, string> = { bridal_inquiry: "novia", booking: "cita", price_question: "precio", payment: "pago", reschedule_cancel: "cambio/cancelación" };

type Row = Awaited<ReturnType<typeof loadConversations>>[number];

/**
 * The conversation rows: avatar, name and wait, channel, last message and chips.
 * `activeId` is the open conversation (filled blue). `card` puts the list in a white card (the phone list page).
 */
export function ConversationRows({ rows, threshold, query, staffNames, dur, fdt, activeId, card = false }: {
  rows: Row[]; threshold: number; query: string; staffNames: Record<string, string>;
  dur: (min: number) => string; fdt: (d: Date) => string; activeId?: string; card?: boolean;
}) {
  const now = new Date();
  return (
    <ul className={clsx(card ? "card divide-y divide-line overflow-hidden" : "space-y-0.5 px-1.5 py-1")}>
      {rows.map(({ c, name }) => {
        const wait = waitingMinutes(c, now);
        const late = isOverdue(c, threshold, now);
        const intent = (c.triage as { intent?: string } | null)?.intent;
        const active = c.id === activeId;
        const who = name ?? c.participantName ?? c.participantUsername;
        const chip = clsx("rounded-[5px] px-1.5 py-px text-[11px] font-semibold", active ? "bg-white/20 text-white" : "bg-fill text-ink/80");
        const assignee = c.assigneeId ? staffNames[c.assigneeId] : undefined;
        return (
          <li key={c.id}>
            <Link href={`/inbox/${c.id}${query}`} aria-current={active ? "page" : undefined}
              className={clsx("relative flex gap-3 py-2.5 pr-3 pl-4", !card && "rounded-xl", active ? "bg-primary text-white" : "hover:bg-fill/60")}>
              {c.status === "needs_reply" && <span className={clsx("absolute top-3 left-1.5 size-2 rounded-full", active ? "bg-white" : late ? "bg-bad" : "bg-info")} />}
              <ChatAvatar name={who} channel={c.channel} onBlue={active} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className="min-w-0 flex-1 truncate font-semibold">{who ?? <T>Sin nombre</T>}</span>
                  <span className={clsx("shrink-0 text-xs tabular-nums whitespace-nowrap", active ? "text-white/85" : late ? "font-semibold text-bad" : "text-muted")}>
                    {wait !== null ? dur(wait) : c.updatedAt && fdt(c.updatedAt)}
                  </span>
                </div>
                <div className={clsx("text-xs", active ? "text-white/80" : "text-muted")}>{c.channel === "whatsapp" ? "WhatsApp" : "Instagram"}{assignee ? ` · ${assignee}` : ""}</div>
                <div className={clsx("truncate text-[13px]", active ? "text-white/90" : "text-muted")}>{c.lastMessagePreview}</div>
                {((intent && intent !== "other") || c.tags.length > 0 || c.draftBody) && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {intent && intent !== "other" && <span className={chip}><T>{INTENT[intent] ?? intent}</T></span>}
                    {c.tags.filter((tg) => tg !== INTENT[intent ?? ""]).map((tg) => <span key={tg} className={chip}><T>{tg}</T></span>)}
                    {c.draftBody && <span className={clsx("inline-flex items-center gap-0.5 rounded-[5px] px-1.5 py-px text-[11px] font-semibold", active ? "bg-white text-primary" : "bg-primary/12 text-primary")}>✦ <T>borrador listo</T></span>}
                  </div>
                )}
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The Inbox column: search, status tabs with counts, channel and tag chips, the conversations.
 * Used by the list page (full width on phones) and beside an open conversation (wide screens).
 */
export async function InboxPane({ sp, rows, counts, tags, threshold, staffNames, activeId, card = false }: {
  sp: Record<string, string | undefined>; rows: Row[]; counts: Record<string, number>; tags: string[]; threshold: number;
  staffNames: Record<string, string>; activeId?: string; card?: boolean;
}) {
  const { tr, fdt, dur } = await getStaffI18n();
  const f = inboxFilter(sp);
  const q = (patch: Record<string, string | undefined>) => {
    const all: Record<string, string | undefined> = { ...Object.fromEntries(FILTER_KEYS.map((k) => [k, sp[k]])), ...patch };
    const qs = new URLSearchParams(Object.entries(all).filter((e): e is [string, string] => !!e[1])).toString();
    return "/inbox" + (qs ? `?${qs}` : "");
  };
  const chip = (on: boolean) => clsx("rounded-full px-2.5 py-0.5 text-xs font-medium", on ? "bg-ink text-paper" : "bg-fill text-ink/80 hover:bg-fill/80");
  const label: Record<string, string> = { needs_reply: "Por responder", waiting_client: "Esperando", closed: "Cerradas", all: "Todas" };
  return (
    <>
      <div className="space-y-2.5 pt-1 pb-3 lg:px-3 lg:pt-3 lg:pb-2">
        <form action="/inbox" className="relative">
          {FILTER_KEYS.filter((k) => k !== "q" && sp[k]).map((k) => <input key={k} type="hidden" name={k} value={sp[k]} />)}
          <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted"><Icon name="search" size={14} /></span>
          <input type="search" name="q" defaultValue={f.q ?? ""} placeholder={tr("Buscar en Inbox")} aria-label={tr("Buscar en Inbox")}
            className="h-8 w-full rounded-lg border-0 bg-fill pr-3 pl-8 text-[13px] outline-none placeholder:text-muted focus:ring-2 focus:ring-primary/40" />
        </form>
        <nav className="seg flex! w-full" aria-label={tr("Estado")}>
          {STATUSES.map((k) => (
            <Link key={k} href={q({ status: k === "needs_reply" ? undefined : k })} aria-current={f.status === k ? "page" : undefined} className="flex-1 px-2! text-center">
              <T>{label[k]}</T>{k !== "closed" && k !== "all" && counts[k] ? <span className="tabular-nums"> · {counts[k]}</span> : null}
            </Link>
          ))}
        </nav>
        <div className="flex flex-wrap gap-1.5">
          <Link className={chip(sp.channel === "whatsapp")} href={q({ channel: sp.channel === "whatsapp" ? undefined : "whatsapp" })}>WhatsApp</Link>
          <Link className={chip(sp.channel === "instagram")} href={q({ channel: sp.channel === "instagram" ? undefined : "instagram" })}>Instagram</Link>
          {tags.map((tg) => <Link key={tg} className={chip(sp.tag === tg)} href={q({ tag: sp.tag === tg ? undefined : tg })}>#<T>{tg}</T></Link>)}
        </div>
      </div>
      {rows.length ? (
        <ConversationRows card={card} rows={rows} activeId={activeId} threshold={threshold} query={filterQuery(sp)} staffNames={staffNames} dur={dur} fdt={(x) => fdt(x, "d MMM")} />
      ) : (
        <p className="px-3 py-10 text-center text-sm text-muted">{f.status === "needs_reply" && !f.q ? <T>¡Todo respondido! 🎉</T> : <T>Sin conversaciones.</T>}</p>
      )}
    </>
  );
}

/** "Mías y sin asignar | Todos" in the toolbar. */
export function MineToggle({ sp, base = "/inbox" }: { sp: Record<string, string | undefined>; base?: string }) {
  const href = (mine?: string) => {
    const qs = new URLSearchParams(FILTER_KEYS.flatMap((k) => (k === "mine" ? (mine ? [[k, mine]] : []) : sp[k] ? [[k, sp[k]!]] : []))).toString();
    return base + (qs ? `?${qs}` : "");
  };
  return (
    <div className="seg">
      <Link href={href("1")} aria-current={sp.mine ? "page" : undefined}><T>Mías y sin asignar</T></Link>
      <Link href={href()} aria-current={!sp.mine ? "page" : undefined}><T>Todos</T></Link>
    </div>
  );
}

/** The subtitle under "Inbox" in the toolbar. */
export function InboxSubtitle() {
  return <><T>Instagram y WhatsApp en un solo lugar · las más antiguas primero</T>{!zernioConfigured() && <> · <Badge tone="warn"><T>Modo prueba: Zernio sin conectar</T></Badge></>}</>;
}

