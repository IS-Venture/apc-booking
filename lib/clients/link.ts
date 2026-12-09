/** Keeps one client record across Instagram and WhatsApp. Runs on the service connection (webhooks). */
import { eq } from "drizzle-orm";
import type { Executor } from "../db";
import { clients, conversations, messages } from "@/db/schema";
import { getSettings } from "../settings";
import { renderTemplate } from "../templates";
import { pick } from "../i18n";
import { waLink } from "../messaging/rules";
import { mergeClients } from "./match";
import { extractPhone, findHandoffCode, handoffWhatsappText, newHandoffCode } from "./handoff";

async function note(ex: Executor, conversationId: string, body: string) {
  await ex.insert(messages).values({ conversationId, direction: "note", body, sentVia: "staff_note" });
}

/**
 * After an inbound message:
 * - WhatsApp with a handoff code ("Ref K7Q2MX"): this chat's client is joined into the client the code belongs to.
 * - Instagram with a phone number in the text: saved as her WhatsApp when she has none, so her
 *   WhatsApp chat lands on the same record. If another record already has that number, nothing
 *   changes here: the conversation page offers to join them.
 */
export async function linkFromMessage(ex: Executor, p: { conversationId: string; clientId: string | null; channel: "whatsapp" | "instagram"; text: string | null; inbound: boolean }) {
  if (!p.inbound || !p.clientId) return null;
  if (p.channel === "whatsapp") {
    const code = findHandoffCode(p.text);
    if (!code) return null;
    const [owner] = await ex.select().from(clients).where(eq(clients.handoffCode, code));
    if (!owner || owner.id === p.clientId) return null;
    await mergeClients(ex, owner.id, p.clientId);
    await note(ex, p.conversationId, `Chat unido a la ficha de ${owner.fullName}: venía de Instagram (ref ${code}).`);
    return { joinedInto: owner.id };
  }
  const phone = extractPhone(p.text);
  if (!phone) return null;
  const [client] = await ex.select().from(clients).where(eq(clients.id, p.clientId));
  if (!client || client.phoneE164) return null;
  const [other] = await ex.select({ id: clients.id }).from(clients).where(eq(clients.phoneE164, phone));
  if (other) return { samePhone: other.id };
  await ex.update(clients).set({ phoneE164: phone }).where(eq(clients.id, client.id));
  await note(ex, p.conversationId, `Guardé ${phone} como WhatsApp de ${client.fullName} (lo escribió en este chat). Si escribe por WhatsApp desde ese número, su chat quedará en esta ficha.`);
  return { savedPhone: phone };
}

/** The client's handoff code, created the first time it is needed. */
export async function ensureHandoffCode(ex: Executor, clientId: string): Promise<string> {
  const [c] = await ex.select({ code: clients.handoffCode }).from(clients).where(eq(clients.id, clientId));
  if (!c) throw new Error("Cliente no encontrado");
  if (c.code) return c.code;
  for (let i = 0; i < 5; i++) {
    const code = newHandoffCode();
    const [taken] = await ex.select({ id: clients.id }).from(clients).where(eq(clients.handoffCode, code));
    if (taken) continue;
    await ex.update(clients).set({ handoffCode: code }).where(eq(clients.id, clientId));
    return code;
  }
  throw new Error("No se pudo crear el código, intenta de nuevo");
}

/** "Pasar a WhatsApp": puts the message with her personal WhatsApp link in the reply box of an Instagram chat. */
export async function prepareHandoff(ex: Executor, conversationId: string) {
  const [c] = await ex.select().from(conversations).where(eq(conversations.id, conversationId));
  if (!c?.clientId) throw new Error("Esta conversación no tiene clienta");
  const [client] = await ex.select().from(clients).where(eq(clients.id, c.clientId));
  const s = await getSettings(ex);
  const lang = client.language === "en" ? "en" : "es";
  const code = await ensureHandoffCode(ex, client.id);
  const link = waLink(s["studio.whatsapp_e164"], handoffWhatsappText(code, client.instagramHandle ?? c.participantUsername, lang));
  const tpl = pick(lang, s["notifications.handoff_text_es"], s["notifications.handoff_text_en"]);
  const text = tpl.includes("{{link}}") || tpl.includes("{{ link }}") ? renderTemplate(tpl, { link }) : `${tpl.trim()} ${link}`;
  await ex.update(conversations).set({ draftBody: text, draftGeneratedAt: new Date() }).where(eq(conversations.id, conversationId));
  return { code, link, text };
}
