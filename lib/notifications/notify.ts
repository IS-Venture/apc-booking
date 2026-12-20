import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import type { Executor } from "../db";
import { chatNotices, clients, conversations, messageTemplates, messages } from "@/db/schema";
import { getSettings } from "../settings";
import { renderTemplate } from "../templates";
import { pick, type Locale } from "../i18n";
import { noticeRoute } from "../messaging/notice-route";
import { statusAfterMessage } from "../messaging/rules";
import { zernioSend } from "../inbox/zernio";
import { sendTemplateEmail } from "./email";

type Client = Pick<typeof clients.$inferSelect, "id" | "email" | "phoneE164" | "instagramHandle">;
type Vars = Record<string, string | number | null | undefined>;

export type NoticeResult =
  | { ok: true; via: "email" | "chat_api" | "pending"; noticeId?: string }
  | { ok: false; via: "none"; error: string };

/**
 * Sends a client notice (quote sent, payment link, receipt, reminders…).
 * Email when Ajustes → "Avisos por correo" is on and she has an email. Otherwise by chat:
 * through the API in the chat where she wrote in the last 24 hours, or, outside that window,
 * as a pending notice on Today that staff send from the phone (wa.me / Instagram).
 * Runs on the caller's executor so it sees a client created in the same transaction.
 */
export async function notifyClient(ex: Executor, key: string, client: Client | null | undefined, vars: Vars, locale: Locale = "es"): Promise<NoticeResult> {
  if (!client) return { ok: false, via: "none", error: "no_client" };
  const s = await getSettings(ex);
  const convs = await ex.select({ id: conversations.id, channel: conversations.channel, lastInboundAt: conversations.lastInboundAt, zernioConversationId: conversations.zernioConversationId })
    .from(conversations).where(eq(conversations.clientId, client.id));
  const route = noticeRoute({
    emailEnabled: s["notifications.email_enabled"], autoSend: s["notifications.chat_auto_send"],
    email: client.email, phoneE164: client.phoneE164, instagramHandle: client.instagramHandle, conversations: convs,
  });
  if (route.via === "email") {
    const r = await sendTemplateEmail(key, client.email, vars, locale);
    return r.ok ? { ok: true, via: "email" } : { ok: false, via: "none", error: r.error ?? "email_failed" };
  }

  const text = await chatText(ex, key, { studio: s["studio.name"], studio_whatsapp: s["studio.whatsapp_e164"], ...vars }, locale);
  if (!text) return { ok: false, via: "none", error: "template_missing" };

  let error: string | null = null;
  if (route.via === "chat_api") {
    try {
      // savepoint: if this role may not write the chat (RLS) or the API refuses, the caller's transaction goes on
      const id = await ex.transaction(async (sp) => {
        const [c] = await sp.select().from(conversations).where(eq(conversations.id, route.conversationId));
        const idem = randomUUID();
        const [m] = await sp.insert(messages).values({ conversationId: c.id, direction: "out", body: text, sentVia: "api", zernioMessageId: `local_${idem}` }).returning();
        const sent = await zernioSend({ conversationId: c.zernioConversationId!, text, idempotencyKey: idem });
        if (sent.messageId) await sp.update(messages).set({ zernioMessageId: sent.messageId }).where(eq(messages.id, m.id));
        await sp.update(conversations).set({ status: statusAfterMessage(c.status, "out"), lastOutboundAt: new Date(), lastMessagePreview: text.slice(0, 160) }).where(eq(conversations.id, c.id));
        const [n] = await sp.insert(chatNotices).values({
          clientId: client.id, conversationId: c.id, channel: route.channel, templateKey: key, body: text, status: "sent", sentVia: "api", sentAt: new Date(),
        }).returning({ id: chatNotices.id });
        return n.id;
      });
      return { ok: true, via: "chat_api", noticeId: id };
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
  const conv = route.via === "chat_api" ? { conversationId: route.conversationId, channel: route.channel } : route;
  const [n] = await ex.insert(chatNotices).values({
    clientId: client.id, conversationId: conv.conversationId, channel: conv.channel, templateKey: key, body: text, status: "pending", error,
  }).returning({ id: chatNotices.id });
  return { ok: true, via: "pending", noticeId: n.id };
}

/**
 * The language a notice goes out in: the client's, unless the studio left that template's English
 * text empty (Ajustes allows it: "empty = the Spanish text"). Then the whole notice is Spanish, so
 * the Spanish template never gets English dates, service names or policy filled in.
 * Callers format their vars with this language, not the client's.
 */
export async function noticeLocale(ex: Executor, key: string, wanted: Locale): Promise<Locale> {
  if (wanted === "es") return "es";
  const rows = await ex.select().from(messageTemplates).where(and(inArray(messageTemplates.key, [`wa_${key}`, key]), eq(messageTemplates.active, true)));
  const blank = (x: string | null) => !x?.trim();
  const english = rows.every((t) => !blank(t.bodyEn) && (blank(t.subjectEs) || !blank(t.subjectEn)));
  return rows.length && english ? wanted : "es";
}

/** Chat text of a notice: the WhatsApp version of the template (wa_<key>) when there is one, else the email body. */
export async function chatText(ex: Executor, key: string, vars: Vars, locale: Locale): Promise<string | null> {
  const rows = await ex.select().from(messageTemplates).where(and(inArray(messageTemplates.key, [`wa_${key}`, key]), eq(messageTemplates.active, true)));
  const tpl = rows.find((r) => r.key === `wa_${key}`) ?? rows.find((r) => r.key === key);
  if (!tpl) return null;
  return renderTemplate(pick(locale, tpl.bodyEs, tpl.bodyEn), vars).replace(/\n{3,}/g, "\n\n").trim();
}
