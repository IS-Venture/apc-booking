"use client";
import Link from "next/link";
import clsx from "clsx";
import { useTr } from "@/components/staff-lang";
import { igLink, waLink } from "@/lib/messaging/rules";
import type { ClientChats } from "@/lib/clients/chats";

const CHANNELS = {
  whatsapp: { label: "WhatsApp", short: "WA", dot: "bg-[#25D366]", app: "Abrir en WhatsApp" },
  instagram: { label: "Instagram", short: "IG", dot: "bg-[#E1306C]", app: "Abrir en Instagram" },
} as const;

/**
 * One button per channel the client can be reached on. With a chat in the inbox (and inbox access)
 * the button opens it in the app, and the ↗ next to it opens the WhatsApp / Instagram app; otherwise
 * the button opens the app directly. A dot marks a chat waiting for a reply.
 */
export function ChatLinks({ phone, instagram, chats = {}, inbox, compact }: {
  phone?: string | null; instagram?: string | null; chats?: ClientChats; inbox: boolean;
  /** short labels (WA / IG) for tables */
  compact?: boolean;
}) {
  const { tr } = useTr();
  const handle = instagram ?? chats.instagram?.username ?? null;
  const external = { whatsapp: phone ? waLink(phone) : null, instagram: handle ? igLink(handle) : null };
  const items = (["whatsapp", "instagram"] as const).map((ch) => ({ ch, chat: inbox ? chats[ch] : undefined, url: external[ch] })).filter((x) => x.chat || x.url);
  if (!items.length) return null;
  const size = compact ? "btn-sm px-1.5" : "btn-sm";
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="chat-links">
      {items.map(({ ch, chat, url }) => {
        const c = CHANNELS[ch];
        const label = (
          <>
            <span className={clsx("size-2 shrink-0 rounded-full", c.dot)} />
            {compact ? c.short : c.label}
            {chat?.status === "needs_reply" && <span className="size-1.5 rounded-full bg-bad" title={tr("Por responder")} />}
          </>
        );
        return (
          <span key={ch} className="inline-flex">
            {chat ? (
              <Link href={`/inbox/${chat.id}`} className={clsx("btn", size, url && "rounded-r-none")} title={tr("Abrir el chat en el Inbox")}>{label}</Link>
            ) : (
              <a href={url!} target="_blank" rel="noopener" className={clsx("btn", size)} title={tr(c.app)}>{label} <span aria-hidden>↗</span></a>
            )}
            {chat && url && (
              <a href={url} target="_blank" rel="noopener" className={clsx("btn", size, "-ml-px rounded-l-none")} title={tr(c.app)} aria-label={tr(c.app)}>↗</a>
            )}
          </span>
        );
      })}
    </div>
  );
}
