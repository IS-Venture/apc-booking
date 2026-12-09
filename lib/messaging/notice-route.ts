/** Where a client notice goes: email, the chat API, or a pending notice staff send from the phone. Pure. */
import { windowOpen } from "./rules";

export type NoticeConversation = { id: string; channel: "whatsapp" | "instagram"; lastInboundAt: Date | null; zernioConversationId: string | null };

export type NoticeRoute =
  | { via: "email" }
  | { via: "chat_api"; conversationId: string; channel: "whatsapp" | "instagram" }
  | { via: "pending"; conversationId: string | null; channel: "whatsapp" | "instagram" | null };

export function noticeRoute(p: {
  emailEnabled: boolean; autoSend: boolean; email: string | null; phoneE164: string | null; instagramHandle: string | null;
  conversations: NoticeConversation[]; now?: Date;
}): NoticeRoute {
  if (p.emailEnabled && p.email) return { via: "email" };
  // the chat where she wrote last; only there may the API send (24-hour window)
  const byRecent = [...p.conversations].sort((a, b) => +(b.lastInboundAt ?? 0) - +(a.lastInboundAt ?? 0));
  const open = byRecent.find((c) => c.zernioConversationId && windowOpen(c.lastInboundAt, p.now));
  if (open && p.autoSend) return { via: "chat_api", conversationId: open.id, channel: open.channel };
  if (open) return { via: "pending", conversationId: open.id, channel: open.channel };
  // window closed: staff send it from the phone. WhatsApp first (that is where clients end up), then Instagram.
  const channel = p.phoneE164 ? "whatsapp" : p.instagramHandle ? "instagram" : byRecent[0]?.channel ?? null;
  const conv = byRecent.find((c) => c.channel === channel) ?? null;
  return { via: "pending", conversationId: conv?.id ?? null, channel };
}
