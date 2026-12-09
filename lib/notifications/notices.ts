import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Executor } from "../db";
import { chatNotices, clients, conversations, messageTemplates } from "@/db/schema";
import { markRepliedExternally, sendReply } from "../inbox/service";
import { windowOpen } from "../messaging/rules";

/** Notices waiting to be sent from the phone (Today → "Avisos por enviar"), oldest first. */
export async function pendingNotices(ex: Executor, opts: { clientId?: string } = {}) {
  const rows = await ex.select({ n: chatNotices, client: clients, conv: conversations }).from(chatNotices)
    .innerJoin(clients, eq(clients.id, chatNotices.clientId)).leftJoin(conversations, eq(conversations.id, chatNotices.conversationId))
    .where(and(eq(chatNotices.status, "pending"), opts.clientId ? eq(chatNotices.clientId, opts.clientId) : undefined))
    .orderBy(asc(chatNotices.createdAt)).limit(50);
  const keys = [...new Set(rows.map((r) => r.n.templateKey))];
  const names = keys.length ? await ex.select({ key: messageTemplates.key, name: messageTemplates.name }).from(messageTemplates).where(inArray(messageTemplates.key, keys)) : [];
  const nameOf = new Map(names.map((x) => [x.key, x.name]));
  return rows.map((r) => ({
    ...r, title: nameOf.get(r.n.templateKey) ?? r.n.templateKey,
    // she wrote in the last 24 hours in this chat: the app can send it directly
    canSendNow: !!r.conv?.zernioConversationId && windowOpen(r.conv.lastInboundAt),
  }));
}

async function loadPending(ex: Executor, id: string) {
  const [n] = await ex.select().from(chatNotices).where(eq(chatNotices.id, id));
  if (!n) throw new Error("Aviso no encontrado");
  if (n.status !== "pending") throw new Error("Este aviso ya se envió o se descartó");
  return n;
}

/** Sends a pending notice through the API (only inside the 24-hour window). */
export async function sendNoticeNow(ex: Executor, id: string, staffId: string) {
  const n = await loadPending(ex, id);
  if (!n.conversationId) throw new Error("Esta clienta no tiene chat en la app. Envíalo desde el teléfono.");
  const r = await sendReply(ex, n.conversationId, n.body, staffId);
  await ex.update(chatNotices).set({ status: "sent", sentVia: "api", sentAt: new Date(), sentBy: staffId, error: null }).where(eq(chatNotices.id, id));
  return r;
}

/** Staff sent it from the phone (wa.me or Instagram): record it in the chat so the status moves on. */
export async function markNoticeSent(ex: Executor, id: string, staffId: string) {
  const n = await loadPending(ex, id);
  if (n.conversationId) await markRepliedExternally(ex, n.conversationId, n.body, staffId);
  await ex.update(chatNotices).set({ status: "sent", sentVia: "phone", sentAt: new Date(), sentBy: staffId }).where(eq(chatNotices.id, id));
}

export async function dismissNotice(ex: Executor, id: string, staffId: string) {
  await loadPending(ex, id);
  await ex.update(chatNotices).set({ status: "dismissed", sentBy: staffId }).where(eq(chatNotices.id, id));
}
