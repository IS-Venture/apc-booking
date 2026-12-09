import { describe, expect, it } from "vitest";
import { noticeRoute, type NoticeConversation } from "@/lib/messaging/notice-route";
import { extractPhone, findHandoffCode, handoffWhatsappText, newHandoffCode } from "@/lib/clients/handoff";
import { messages, NO_EMAIL } from "@/messages/public";

const now = new Date("2027-03-10T18:00:00Z");
const hoursAgo = (h: number) => new Date(+now - h * 3_600_000);
const conv = (id: string, channel: "whatsapp" | "instagram", lastInboundAt: Date | null, zernio = true): NoticeConversation =>
  ({ id, channel, lastInboundAt, zernioConversationId: zernio ? `z_${id}` : null });
const base = { emailEnabled: false, autoSend: true, email: null, phoneE164: "+523312345678", instagramHandle: "sofi", conversations: [] as NoticeConversation[], now };

describe("where a client notice goes", () => {
  it("email when the studio sends emails and she has one", () => {
    expect(noticeRoute({ ...base, emailEnabled: true, email: "a@b.mx" })).toEqual({ via: "email" });
  });

  it("chat when emails are off, or she has no email", () => {
    expect(noticeRoute({ ...base, email: "a@b.mx", conversations: [conv("w", "whatsapp", hoursAgo(2))] }).via).toBe("chat_api");
    expect(noticeRoute({ ...base, emailEnabled: true, conversations: [conv("w", "whatsapp", hoursAgo(2))] }).via).toBe("chat_api");
  });

  it("sends in the chat where she wrote last, only inside the 24-hour window", () => {
    const convs = [conv("ig", "instagram", hoursAgo(1)), conv("wa", "whatsapp", hoursAgo(5))];
    expect(noticeRoute({ ...base, conversations: convs })).toEqual({ via: "chat_api", conversationId: "ig", channel: "instagram" });
    expect(noticeRoute({ ...base, conversations: [conv("wa", "whatsapp", hoursAgo(30))] })).toEqual({ via: "pending", conversationId: "wa", channel: "whatsapp" });
  });

  it("waits for staff when automatic sending is off, keeping the open chat", () => {
    expect(noticeRoute({ ...base, autoSend: false, conversations: [conv("ig", "instagram", hoursAgo(1))] })).toEqual({ via: "pending", conversationId: "ig", channel: "instagram" });
  });

  it("outside the window prefers WhatsApp, then Instagram", () => {
    expect(noticeRoute(base)).toEqual({ via: "pending", conversationId: null, channel: "whatsapp" });
    expect(noticeRoute({ ...base, phoneE164: null, conversations: [conv("ig", "instagram", hoursAgo(48))] })).toEqual({ via: "pending", conversationId: "ig", channel: "instagram" });
    expect(noticeRoute({ ...base, phoneE164: null, instagramHandle: null })).toEqual({ via: "pending", conversationId: null, channel: null });
  });

  it("a chat not connected to Zernio is never sent through the API", () => {
    expect(noticeRoute({ ...base, conversations: [conv("wa", "whatsapp", hoursAgo(1), false)] }).via).toBe("pending");
  });
});

describe("Instagram → WhatsApp handoff", () => {
  it("codes are 6 easy-to-read characters", () => {
    for (let i = 0; i < 50; i++) expect(newHandoffCode()).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  });

  it("the pre-filled WhatsApp text carries a code that is found again", () => {
    const es = handoffWhatsappText("K7Q2MX", "@sofi.hdz", "es");
    expect(es).toBe("¡Hola! Vengo de Instagram (@sofi.hdz). Ref K7Q2MX");
    expect(findHandoffCode(es)).toBe("K7Q2MX");
    expect(findHandoffCode(handoffWhatsappText("ABC234", null, "en"))).toBe("ABC234");
    expect(findHandoffCode("hola ref: k7q2mx gracias")).toBe("K7Q2MX");
    expect(findHandoffCode("hola, me refiero a la cita")).toBeNull();
    expect(findHandoffCode(null)).toBeNull();
  });

  it("finds a phone number typed in a chat, not dates or prices", () => {
    expect(extractPhone("mi cel es 33 1234 5678, gracias")).toBe("+523312345678");
    expect(extractPhone("Escríbeme al +52 1 33 9876 5432")).toBe("+523398765432");
    expect(extractPhone("(33) 1234-5678")).toBe("+523312345678");
    expect(extractPhone("Me caso el 14/11/2027 y mi presupuesto es $18,000")).toBeNull();
    expect(extractPhone("somos 4 personas")).toBeNull();
    expect(extractPhone(undefined)).toBeNull();
  });
});

describe("public texts without email", () => {
  it("promise WhatsApp instead of email and make the email field optional", () => {
    for (const l of ["es", "en"] as const) {
      const m = messages(l, { email: false });
      expect(m.bridal.email).toBe(NO_EMAIL[l].bridal.email);
      expect(m.pay.paid).toMatch(/WhatsApp/);
      expect(m.bridal.thanksText).not.toMatch(/correo|email/i);
      expect(m.book.title).toBe(messages(l).book.title); // everything else unchanged
      expect(messages(l).pay.paid).toMatch(/correo|email/i);
    }
  });
});
