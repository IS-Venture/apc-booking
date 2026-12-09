import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { clients, conversations, messages } from "@/db/schema";
import { claimWebhookEvent, ingestMessageEvent } from "@/lib/inbox/ingest";
import { verifyZernioSignature, type ZernioMessageEvent } from "@/lib/inbox/zernio";
import { sendReply } from "@/lib/inbox/service";
import { chatsFor } from "@/lib/clients/chats";
import { uniq } from "./helpers";

function waEvent(convId: string, text: string, opts: Partial<{ id: string; pmid: string; phone: string; direction: "incoming" | "outgoing"; event: string; source: string }> = {}): ZernioMessageEvent {
  const id = opts.id ?? uniq("evt");
  return {
    id, event: opts.event ?? "message.received",
    message: { id: `m_${id}`, platformMessageId: opts.pmid ?? `wamid.${id}`, conversationId: convId, platform: "whatsapp", direction: opts.direction ?? "incoming", text, attachments: [], sentAt: new Date().toISOString(),
      source: opts.source, sender: { id: "5213312340000", name: "Test Clienta", phoneNumber: opts.phone ?? "+5213312340000" } },
    conversation: { participantName: "Test Clienta" }, account: { accountId: "acc", platform: "whatsapp" },
  };
}

describe("Zernio webhook ingest", () => {
  it("verifies the HMAC signature of the raw body", () => {
    const body = JSON.stringify({ id: "x" });
    const sig = createHmac("sha256", "s3cret").update(body).digest("hex");
    expect(verifyZernioSignature(body, sig, "s3cret")).toBe(true);
    expect(verifyZernioSignature(body, sig, "other")).toBe(false);
    expect(verifyZernioSignature(body + " ", sig, "s3cret")).toBe(false);
    expect(verifyZernioSignature(body, null, "s3cret")).toBe(false);
  });

  it("claims each event id once (redeliveries are ignored)", async () => {
    const id = uniq("evt");
    expect(await claimWebhookEvent(db, "zernio", id, "message.received")).toBe(true);
    expect(await claimWebhookEvent(db, "zernio", id, "message.received")).toBe(false);
  });

  it("creates client + conversation, normalises the Mexican 521 prefix and sets needs_reply", async () => {
    const conv = uniq("zc");
    const r = await ingestMessageEvent(db, waEvent(conv, "Hola, ¿tienen lugar el sábado?", { phone: "+5213398760001" }));
    expect(r?.created).toBe(true);
    const [c] = await db.select().from(conversations).where(eq(conversations.zernioConversationId, conv));
    expect(c.status).toBe("needs_reply");
    const [cl] = await db.select().from(clients).where(eq(clients.id, c.clientId!));
    expect(cl.phoneE164).toBe("+523398760001");
  });

  it("matches an existing client by phone instead of creating a duplicate", async () => {
    const [existing] = await db.insert(clients).values({ fullName: "Ya Existe", phoneE164: "+523311990002" }).returning();
    const conv = uniq("zc");
    await ingestMessageEvent(db, waEvent(conv, "hola", { phone: "+5213311990002" }));
    const [c] = await db.select().from(conversations).where(eq(conversations.zernioConversationId, conv));
    expect(c.clientId).toBe(existing.id);
  });

  it("stores a message once even if delivered twice, and ignores the echo of our own send", async () => {
    const conv = uniq("zc");
    const ev = waEvent(conv, "primer mensaje");
    await ingestMessageEvent(db, ev);
    const again = await ingestMessageEvent(db, ev);
    expect(again?.created).toBe(false);
    const [c] = await db.select().from(conversations).where(eq(conversations.zernioConversationId, conv));
    const sent = await sendReply(db, c.id, "¡Hola! Sí tenemos lugar.", null); // mock mode: no Zernio key
    expect(sent.mock).toBe(true);
    const [after] = await db.select().from(conversations).where(eq(conversations.id, c.id));
    expect(after.status).toBe("waiting_client");
    // Zernio's message.sent echo for our message carries the same platform id
    const echo = await ingestMessageEvent(db, waEvent(conv, "¡Hola! Sí tenemos lugar.", { event: "message.sent", direction: "outgoing", pmid: sent.message.zernioMessageId! }));
    expect(echo?.created).toBe(false);
    const msgs = await db.select().from(messages).where(eq(messages.conversationId, c.id));
    expect(msgs.filter((m) => m.direction === "out")).toHaveLength(1);
  });

  it("records replies typed on the phone (coexistence) as sent from the app", async () => {
    const conv = uniq("zc");
    await ingestMessageEvent(db, waEvent(conv, "hola"));
    await ingestMessageEvent(db, waEvent(conv, "te respondo desde el cel", { event: "message.sent", direction: "outgoing", source: "whatsapp_business_app" }));
    const [c] = await db.select().from(conversations).where(eq(conversations.zernioConversationId, conv));
    const [m] = await db.select().from(messages).where(and(eq(messages.conversationId, c.id), eq(messages.direction, "out")));
    expect(m.sentVia).toBe("app");
    expect(c.status).toBe("waiting_client");
  });

  it("refuses to send through the API after the 24-hour window", async () => {
    const conv = uniq("zc");
    await ingestMessageEvent(db, waEvent(conv, "hola"));
    const [c] = await db.select().from(conversations).where(eq(conversations.zernioConversationId, conv));
    await db.update(conversations).set({ lastInboundAt: new Date(Date.now() - 25 * 3_600_000) }).where(eq(conversations.id, c.id));
    await expect(sendReply(db, c.id, "hola", null)).rejects.toThrow(/24 horas/);
  });
});

describe("client chat links", () => {
  it("one chat per channel for each client, the most recent one first", async () => {
    const [c] = await db.insert(clients).values({ fullName: "Chats Prueba", phoneE164: `+5233${Date.now().toString().slice(-8)}`, instagramHandle: uniq("ig") }).returning();
    const at = (h: number) => new Date(Date.now() - h * 3_600_000);
    const [, newWa, ig] = await db.insert(conversations).values([
      { clientId: c.id, channel: "whatsapp", lastInboundAt: at(48), status: "closed" },
      { clientId: c.id, channel: "whatsapp", lastInboundAt: at(1), status: "needs_reply" },
      { clientId: c.id, channel: "instagram", lastInboundAt: at(5), status: "waiting_client", participantUsername: "x" },
    ]).returning();
    const r = await chatsFor(db, [c.id, null]);
    expect(r[c.id].whatsapp).toMatchObject({ id: newWa.id, status: "needs_reply" });
    expect(r[c.id].instagram).toMatchObject({ id: ig.id, username: "x" });
    expect(await chatsFor(db, [])).toEqual({});
  });
});
