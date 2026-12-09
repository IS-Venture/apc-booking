/** Stores Zernio message events: client matching, conversation upsert, status rules. Runs on the service connection. */
import { and, eq } from "drizzle-orm";
import type { Executor } from "../db";
import { conversations, messages, webhookEvents } from "@/db/schema";
import { findOrCreateClient } from "../clients/match";
import { linkFromMessage } from "../clients/link";
import { statusAfterMessage } from "../messaging/rules";
import type { ZernioMessageEvent } from "./zernio";

/** Records the event id; false when it was already processed (Zernio may redeliver). */
export async function claimWebhookEvent(ex: Executor, provider: string, eventId: string, eventType: string | null): Promise<boolean> {
  const rows = await ex.insert(webhookEvents).values({ provider, eventId, eventType }).onConflictDoNothing().returning({ id: webhookEvents.id });
  return rows.length > 0;
}

export type IngestResult = { conversationId: string; messageId: string | null; inbound: boolean; created: boolean } | null;

export async function ingestMessageEvent(ex: Executor, e: ZernioMessageEvent): Promise<IngestResult> {
  const m = e.message;
  const channel = m.platform === "whatsapp" ? "whatsapp" : m.platform === "instagram" ? "instagram" : null;
  if (!channel) return null; // other platforms are not used by the studio
  const inbound = e.event === "message.received" && m.direction === "incoming";
  const at = new Date(m.sentAt || Date.now());
  const platformId = m.platformMessageId || m.id;

  // Conversation
  let [conv] = await ex.select().from(conversations).where(eq(conversations.zernioConversationId, m.conversationId));
  if (!conv) {
    const s = inbound ? m.sender : undefined;
    const client = await findOrCreateClient(ex, {
      fullName: s?.name || e.conversation?.participantName || null,
      phone: channel === "whatsapp" ? s?.phoneNumber ?? (s?.id && /^\d{10,15}$/.test(s.id) ? `+${s.id}` : null) : null,
      whatsappBsuid: channel === "whatsapp" ? s?.businessScopedUserId ?? null : null,
      instagram: channel === "instagram" ? s?.username || e.conversation?.participantUsername || null : null,
      source: channel,
    });
    [conv] = await ex.insert(conversations).values({
      channel, clientId: client.id, zernioConversationId: m.conversationId, zernioAccountId: e.account?.accountId ?? null,
      participantId: e.conversation?.participantId ?? s?.id ?? null, participantName: e.conversation?.participantName ?? s?.name ?? null,
      participantUsername: e.conversation?.participantUsername ?? s?.username ?? s?.whatsappUsername ?? null, status: inbound ? "needs_reply" : "waiting_client",
    }).onConflictDoNothing().returning();
    if (!conv) [conv] = await ex.select().from(conversations).where(eq(conversations.zernioConversationId, m.conversationId));
  } else if (inbound && channel === "whatsapp" && conv.clientId && (m.sender?.phoneNumber || m.sender?.businessScopedUserId)) {
    // fill in phone/BSUID as they become known
    await findOrCreateClient(ex, { phone: m.sender?.phoneNumber, whatsappBsuid: m.sender?.businessScopedUserId, fullName: m.sender?.name });
  }

  // Message (dedupe on platform message id; our own API sends are stored before their echo arrives)
  const [dupe] = await ex.select({ id: messages.id }).from(messages).where(and(eq(messages.conversationId, conv.id), eq(messages.zernioMessageId, platformId)));
  if (dupe) return { conversationId: conv.id, messageId: dupe.id, inbound, created: false };
  const attachments = (m.attachments ?? []).map((a) => ({ type: a.originalType === "story_mention" ? "story_mention" : a.type, url: channel === "instagram" ? undefined : a.url }));
  const sentVia = inbound ? null : m.source === "whatsapp_business_app" ? "app" : m.sentVia === "api" ? "api" : "external";
  const [msg] = await ex.insert(messages).values({
    conversationId: conv.id, direction: inbound ? "in" : "out", body: m.text ?? "", attachments, sentVia, zernioMessageId: platformId, createdAt: at,
  }).onConflictDoNothing().returning();
  if (!msg) return { conversationId: conv.id, messageId: null, inbound, created: false };

  const preview = (m.text || (attachments[0] ? `[${attachments[0].type}]` : "")).slice(0, 160);
  await ex.update(conversations).set({
    lastMessagePreview: preview,
    status: statusAfterMessage(conv.status, inbound ? "in" : "out"),
    ...(inbound ? { lastInboundAt: at, draftBody: null, draftGeneratedAt: null } : { lastOutboundAt: at }),
  }).where(eq(conversations.id, conv.id));
  // one record per person: a handoff code on WhatsApp, or a phone number typed on Instagram
  await linkFromMessage(ex, { conversationId: conv.id, clientId: conv.clientId, channel, text: m.text, inbound });
  return { conversationId: conv.id, messageId: msg.id, inbound, created: true };
}
