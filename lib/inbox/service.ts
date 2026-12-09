import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, ne } from "drizzle-orm";
import type { Executor } from "../db";
import { appointments, artists, bridalInquiries, clients, conversations, faqEntries, messages, services } from "@/db/schema";
import { zernioSend, zernioConfigured } from "./zernio";
import { windowOpen, statusAfterMessage } from "../messaging/rules";
import { triageMessage } from "../ai/triage";
import { draftReply, type DraftContext } from "../ai/draft";
import { getSettings } from "../settings";
import { appUrl } from "../actions-shared";
import { fmtDate, fmtDateTime } from "../format";
import { todayLocal } from "../time";
import { bridalDayFor } from "../bridal/service";
import { t, withLang } from "../i18n";

/** Sends through Zernio (only inside the 24h window) and stores the message. */
export async function sendReply(ex: Executor, conversationId: string, body: string, staffId: string | null) {
  const text = body.trim();
  if (!text) throw new Error("El mensaje está vacío");
  const [c] = await ex.select().from(conversations).where(eq(conversations.id, conversationId));
  if (!c) throw new Error("Conversación no encontrada");
  if (!windowOpen(c.lastInboundAt)) throw new Error("Pasaron más de 24 horas desde el último mensaje de la clienta. Usa el botón de WhatsApp/Instagram para responder desde el teléfono.");
  if (!c.zernioConversationId) throw new Error("Esta conversación no está conectada a Zernio");
  const key = randomUUID();
  const sent = await zernioSend({ conversationId: c.zernioConversationId, text, idempotencyKey: key });
  const [m] = await ex.insert(messages).values({
    conversationId, direction: "out", body: text, sentVia: "api", zernioMessageId: sent.messageId ?? `local_${key}`, authorId: staffId, aiDraft: !!c.draftBody && c.draftBody.trim() === text,
  }).returning();
  await ex.update(conversations).set({ status: statusAfterMessage(c.status, "out"), lastOutboundAt: new Date(), lastMessagePreview: text.slice(0, 160), draftBody: null, draftGeneratedAt: null })
    .where(eq(conversations.id, conversationId));
  return { message: m, mock: sent.mock };
}

/** Staff marks a reply typed on the phone (wa.me / Instagram app) so the status moves on. */
export async function markRepliedExternally(ex: Executor, conversationId: string, body: string | null, staffId: string) {
  const [c] = await ex.select().from(conversations).where(eq(conversations.id, conversationId));
  if (!c) throw new Error("Conversación no encontrada");
  if (body?.trim()) await ex.insert(messages).values({ conversationId, direction: "out", body: body.trim(), sentVia: "external", authorId: staffId });
  await ex.update(conversations).set({ status: statusAfterMessage(c.status, "out"), lastOutboundAt: new Date(), draftBody: null }).where(eq(conversations.id, conversationId));
}

export async function addNote(ex: Executor, conversationId: string, body: string, staffId: string) {
  if (!body.trim()) throw new Error("La nota está vacía");
  await ex.insert(messages).values({ conversationId, direction: "note", body: body.trim(), sentVia: "staff_note", authorId: staffId });
}

/** Triage the latest inbound message and prepare a draft reply. Never sends anything. */
export async function prepareDraft(ex: Executor, conversationId: string, opts: { force?: boolean } = {}) {
  const s = await getSettings(ex);
  const [c] = await ex.select().from(conversations).where(eq(conversations.id, conversationId));
  if (!c) return null;
  const history = (await ex.select().from(messages).where(and(eq(messages.conversationId, conversationId), ne(messages.direction, "note")))
    .orderBy(desc(messages.createdAt)).limit(14)).reverse();
  const lastIn = [...history].reverse().find((m) => m.direction === "in");
  if (!lastIn) return null;
  const today = todayLocal();
  const triage = await triageMessage({ text: lastIn.body ?? "", recent: history.slice(0, -1).slice(-4).map((m) => `${m.direction === "in" ? "Client" : "Studio"}: ${m.body}`), model: s["ai.triage_model"], today });
  await ex.update(messages).set({ triage }).where(eq(messages.id, lastIn.id));
  await ex.update(conversations).set({ triage }).where(eq(conversations.id, conversationId));
  if (!s["ai.enabled"] && !opts.force) return { triage, draft: null };

  let [client] = c.clientId ? await ex.select().from(clients).where(eq(clients.id, c.clientId)) : [];
  // A client who writes in English gets English emails, quotes and drafts from now on (staff can change it on the client page).
  if (client && triage.language === "en" && client.language !== "en") [client] = await ex.update(clients).set({ language: "en" }).where(eq(clients.id, client.id)).returning();
  const lang = triage.language === "en" || client?.language === "en" ? "en" : "es";
  const upcoming = c.clientId ? await ex.select({ a: appointments, s: services.nameEs }).from(appointments).leftJoin(services, eq(services.id, appointments.serviceId))
    .where(and(eq(appointments.clientId, c.clientId), gte(appointments.startsAt, new Date()), ne(appointments.status, "cancelled"))).orderBy(asc(appointments.startsAt)).limit(5) : [];
  const bridal = c.clientId ? await ex.select().from(bridalInquiries).where(eq(bridalInquiries.clientId, c.clientId)) : [];
  const artistNames: Record<string, string> = bridal.some((b) => b.artistId)
    ? Object.fromEntries((await ex.select({ id: artists.id, name: artists.name }).from(artists)).map((a) => [a.id, a.name])) : {};
  const facts: string[] = [];
  const date = triage.wedding_date && /^\d{4}-\d{2}-\d{2}$/.test(triage.wedding_date) ? triage.wedding_date : bridal[0]?.weddingDate;
  if (triage.intent === "bridal_inquiry" && date && date >= today) {
    const { day, artists } = await bridalDayFor(ex, { date, settings: s });
    const offered = artists.filter((a) => a.active && a.bridal?.offered && a.skills.includes("makeup"));
    const free = offered.filter((a) => day.status[a.id].free).map((a) => a.name);
    const busy = offered.filter((a) => !day.status[a.id].free).map((a) => a.name);
    facts.push(`Bridal artists on ${fmtDate(date)} (before any deposit, not reserved): free: ${free.join(", ") || "none"}; not available: ${busy.join(", ") || "none"}.`
      + (s["bridal.offer_any_artist"] ? ` "Any artist from the team" option: ${day.any.available ? "available" : "NOT available"}.` : ""));
  }
  const faq = await ex.select().from(faqEntries).where(eq(faqEntries.active, true)).orderBy(asc(faqEntries.sort));
  const ctx: DraftContext = {
    model: s["ai.draft_model"], tone: s["ai.tone_es"], today,
    studio: { name: s["studio.name"], address: s["studio.address"], bookingUrl: withLang(appUrl("/reservar"), lang), bridalUrl: withLang(appUrl("/novias"), lang) },
    client: {
      name: client?.fullName ?? c.participantName ?? "", notes: client?.notes,
      upcoming: upcoming.map((u) => `${u.s ?? "cita"} ${fmtDateTime(u.a.startsAt)} (${t("appointmentStatus", u.a.status)})`),
      bridal: bridal.map((b) => `wedding ${b.weddingDate}, artist: ${artistNames[b.artistId ?? ""] ?? "any artist (not assigned yet)"}, stage: ${t("stage", b.stage)}`),
    },
    messages: history.map((m) => ({ direction: m.direction as "in" | "out", body: m.body ?? "", at: fmtDateTime(m.createdAt) })),
    faq: faq.map((f) => ({ q: f.questionEs, a: f.answerEs })), facts, intent: triage.intent, language: lang,
  };
  const draft = await draftReply(ctx);
  await ex.update(conversations).set({ draftBody: draft.text, draftGeneratedAt: new Date() }).where(eq(conversations.id, conversationId));
  return { triage, draft };
}

export { zernioConfigured };
