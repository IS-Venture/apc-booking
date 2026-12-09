import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { asStaff, db } from "@/lib/db";
import { chatNotices, clients, conversations, emailLog, messages } from "@/db/schema";
import { ingestMessageEvent } from "@/lib/inbox/ingest";
import type { ZernioMessageEvent } from "@/lib/inbox/zernio";
import { notifyClient } from "@/lib/notifications/notify";
import { dismissNotice, markNoticeSent, pendingNotices, sendNoticeNow } from "@/lib/notifications/notices";
import { prepareHandoff } from "@/lib/clients/link";
import { findHandoffCode } from "@/lib/clients/handoff";
import { findOrCreateClient } from "@/lib/clients/match";
import { staffId, uniq } from "./helpers";

function event(platform: "whatsapp" | "instagram", convId: string, text: string, sender: { phone?: string; username?: string; name?: string }): ZernioMessageEvent {
  const id = uniq("evt");
  return {
    id, event: "message.received",
    message: {
      id: `m_${id}`, platformMessageId: `p_${id}`, conversationId: convId, platform, direction: "incoming", text, attachments: [], sentAt: new Date().toISOString(),
      sender: { id: sender.phone?.replace(/\D/g, "") ?? sender.username, name: sender.name, username: sender.username, phoneNumber: sender.phone ?? null },
    },
    conversation: { participantName: sender.name, participantUsername: sender.username }, account: { accountId: "acc", platform },
  };
}

async function setSetting(key: string, value: unknown) {
  await db.execute(sql`insert into settings (key, value, category) values (${key}, ${JSON.stringify(value)}::jsonb, 'notifications')
    on conflict (key) do update set value = excluded.value`);
}
const phone = () => `+5233${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
const vars = { name: "Sofía", wedding_date: "14 de noviembre de 2027", quote_url: "https://x.test/quote/abc", valid_until: "1 de abril" };
const clientOf = async (convId: string) => {
  const [c] = await db.select().from(conversations).where(eq(conversations.zernioConversationId, convId));
  return c;
};

describe("client notices by chat (email off)", () => {
  beforeAll(() => setSetting("notifications.email_enabled", false));
  afterAll(() => db.execute(sql`delete from settings where key like 'notifications.%'`));

  it("sends through the API in the chat where she wrote in the last 24 hours", async () => {
    const z = uniq("zc");
    await ingestMessageEvent(db, event("whatsapp", z, "Hola, quiero cotizar", { phone: phone(), name: "Sofía Notice" }));
    const conv = await clientOf(z);
    const [client] = await db.select().from(clients).where(eq(clients.id, conv.clientId!));
    await db.update(clients).set({ email: `${uniq("s")}@example.com` }).where(eq(clients.id, client.id)); // has an email, but emails are off
    const r = await db.transaction(async (tx) => notifyClient(tx, "quote_sent", { ...client, email: "x@example.com" }, vars));
    expect(r.via).toBe("chat_api");
    const out = await db.select().from(messages).where(and(eq(messages.conversationId, conv.id), eq(messages.direction, "out")));
    expect(out).toHaveLength(1);
    expect(out[0].body).toContain("https://x.test/quote/abc");
    expect(out[0].sentVia).toBe("api");
    const [n] = await db.select().from(chatNotices).where(eq(chatNotices.id, r.ok ? r.noticeId! : ""));
    expect(n).toMatchObject({ status: "sent", sentVia: "api", channel: "whatsapp" });
    expect((await clientOf(z)).status).toBe("waiting_client");
  });

  it("without an open chat the notice waits for staff, who send it from the phone or dismiss it", async () => {
    const owner = await staffId("ines@example.com");
    const c = await findOrCreateClient(db, { fullName: "Lucía Web", phone: phone(), source: "test" });
    const r = await db.transaction((tx) => notifyClient(tx, "payment_link", c, { name: "Lucía", label: "anticipo", amount: "$1,000.00", pay_url: "https://x.test/pay/1", due_date: "1 de abril" }));
    expect(r).toMatchObject({ ok: true, via: "pending" });
    const list = await asStaff(owner, (tx) => pendingNotices(tx, { clientId: c.id }));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ canSendNow: false, title: "Enlace de pago" });
    expect(list[0].n).toMatchObject({ channel: "whatsapp", conversationId: null });
    expect(list[0].n.body).toContain("https://x.test/pay/1");
    await expect(asStaff(owner, (tx) => sendNoticeNow(tx, list[0].n.id, owner))).rejects.toThrow(/teléfono/);
    await asStaff(owner, (tx) => markNoticeSent(tx, list[0].n.id, owner));
    expect((await db.select().from(chatNotices).where(eq(chatNotices.id, list[0].n.id)))[0]).toMatchObject({ status: "sent", sentVia: "phone", sentBy: owner });
    await expect(asStaff(owner, (tx) => dismissNotice(tx, list[0].n.id, owner))).rejects.toThrow(/ya se envió/);
  });

  it("a quoter's quote notice falls back to pending without breaking her transaction", async () => {
    const quoter = await staffId("camila@example.com");
    const z = uniq("zc");
    await ingestMessageEvent(db, event("instagram", z, "Hola! Me caso en noviembre", { username: uniq("ig").toLowerCase(), name: "Ana IG" }));
    const conv = await clientOf(z);
    const [client] = await db.select().from(clients).where(eq(clients.id, conv.clientId!));
    const r = await asStaff(quoter, async (tx) => {
      const res = await notifyClient(tx, "quote_sent", client, vars); // quoters may not write chats (RLS): savepoint rolls back
      await tx.select().from(clients).where(eq(clients.id, client.id)); // the transaction is still usable
      return res;
    });
    expect(r.via).toBe("pending");
    const [n] = await db.select().from(chatNotices).where(eq(chatNotices.clientId, client.id));
    expect(n).toMatchObject({ status: "pending", channel: "instagram", conversationId: conv.id });
    expect(n.error).toBeTruthy();
    expect(await db.select().from(messages).where(and(eq(messages.conversationId, conv.id), eq(messages.direction, "out")))).toHaveLength(0);
  });
});

describe("client notices by email (default)", () => {
  it("emails a client who has an email, and uses the chat for one who has none", async () => {
    const email = `${uniq("m")}@example.com`;
    const withEmail = await findOrCreateClient(db, { fullName: "Con Correo", phone: phone(), email, source: "test" });
    expect((await db.transaction((tx) => notifyClient(tx, "quote_sent", withEmail, vars))).via).toBe("email");
    expect(await db.select().from(emailLog).where(eq(emailLog.toEmail, email))).toHaveLength(1);
    const noEmail = await findOrCreateClient(db, { fullName: "Sin Correo", phone: phone(), source: "test" });
    expect((await db.transaction((tx) => notifyClient(tx, "quote_sent", noEmail, vars))).via).toBe("pending");
  });
});

describe("one client for Instagram and WhatsApp", () => {
  it("the 'Pasar a WhatsApp' link joins her WhatsApp chat to her Instagram record", async () => {
    const owner = await staffId("ines@example.com");
    const handle = uniq("bride").toLowerCase();
    const ig = uniq("zig");
    await ingestMessageEvent(db, event("instagram", ig, "Hola, ¿tienen fecha el 14 de noviembre?", { username: handle, name: "Valeria Ruiz" }));
    const igConv = await clientOf(ig);
    const h = await asStaff(owner, (tx) => prepareHandoff(tx, igConv.id));
    expect(h.text).toContain("https://wa.me/");
    expect((await clientOf(ig)).draftBody).toBe(h.text);
    // she taps the link: WhatsApp opens with the studio's number and the text with her code
    const waText = decodeURIComponent(new URL(h.link).searchParams.get("text")!);
    expect(findHandoffCode(waText)).toBe(h.code);
    const num = phone();
    const wa = uniq("zwa");
    await ingestMessageEvent(db, event("whatsapp", wa, waText, { phone: num, name: "Vale" }));
    const waConv = await clientOf(wa);
    expect(waConv.clientId).toBe(igConv.clientId);
    const [c] = await db.select().from(clients).where(eq(clients.id, igConv.clientId!));
    expect(c).toMatchObject({ instagramHandle: handle, phoneE164: num, fullName: "Valeria Ruiz" });
    const notes = await db.select().from(messages).where(and(eq(messages.conversationId, waConv.id), eq(messages.direction, "note")));
    expect(notes[0].body).toMatch(/venía de Instagram/);
    // later WhatsApp messages from that number stay on the same record
    await ingestMessageEvent(db, event("whatsapp", wa, "¿Me mandas la cotización?", { phone: num }));
    expect((await db.select().from(clients).where(eq(clients.phoneE164, num)))).toHaveLength(1);
  });

  it("a phone number she types on Instagram is saved, so her WhatsApp chat lands on the same record", async () => {
    const handle = uniq("bride").toLowerCase();
    const ig = uniq("zig");
    const num = phone();
    await ingestMessageEvent(db, event("instagram", ig, "Hola!", { username: handle, name: "Renata" }));
    await ingestMessageEvent(db, event("instagram", ig, `Claro, mi WhatsApp es ${num.slice(3, 5)} ${num.slice(5, 9)} ${num.slice(9)}`, { username: handle }));
    const igConv = await clientOf(ig);
    expect((await db.select().from(clients).where(eq(clients.id, igConv.clientId!)))[0].phoneE164).toBe(num);
    const wa = uniq("zwa");
    await ingestMessageEvent(db, event("whatsapp", wa, "Hola, soy Renata de Instagram", { phone: num }));
    expect((await clientOf(wa)).clientId).toBe(igConv.clientId);
  });

  it("does not take a number that is already another client's (staff decide on the conversation page)", async () => {
    const num = phone();
    const other = await findOrCreateClient(db, { fullName: "Otra", phone: num, source: "test" });
    const ig = uniq("zig");
    await ingestMessageEvent(db, event("instagram", ig, `mi cel ${num}`, { username: uniq("x").toLowerCase(), name: "Nueva" }));
    const igConv = await clientOf(ig);
    expect(igConv.clientId).not.toBe(other.id);
    expect((await db.select().from(clients).where(eq(clients.id, igConv.clientId!)))[0].phoneE164).toBeNull();
  });
});
