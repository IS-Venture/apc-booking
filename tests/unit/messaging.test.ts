import { describe, it, expect } from "vitest";
import { igLink, isOverdue, replyMode, statusAfterMessage, waitingMinutes, waLink, windowOpen } from "@/lib/messaging/rules";
import { normalizeEmail, normalizeHandle, normalizePhone } from "@/lib/clients/normalize";
import { renderTemplate, templateVariables } from "@/lib/templates";
import { buildIcs, fold } from "@/lib/ical";

const now = new Date("2027-01-10T12:00:00Z");
const h = (n: number) => new Date(+now - n * 3_600_000);

describe("24-hour window", () => {
  it("open for 24h after the client's last message", () => {
    expect(windowOpen(h(23.9), now)).toBe(true);
    expect(windowOpen(h(24), now)).toBe(false);
    expect(windowOpen(null, now)).toBe(false);
  });
  it("API inside the window; wa.me or ig.me outside", () => {
    const base = { draft: "Hola ✨", phoneE164: "+523312345678", instagramHandle: "novia.gdl", now };
    expect(replyMode({ ...base, channel: "whatsapp", lastInboundAt: h(1), apiConfigured: true })).toEqual({ mode: "api" });
    expect(replyMode({ ...base, channel: "whatsapp", lastInboundAt: h(30), apiConfigured: true })).toEqual({ mode: "wa_link", url: "https://wa.me/523312345678?text=Hola%20%E2%9C%A8" });
    expect(replyMode({ ...base, channel: "instagram", lastInboundAt: h(30), apiConfigured: true })).toEqual({ mode: "ig_copy", url: "https://ig.me/m/novia.gdl" });
    expect(replyMode({ ...base, channel: "whatsapp", lastInboundAt: h(1), apiConfigured: false }).mode).toBe("wa_link");
  });
});

describe("status and waiting timer", () => {
  it("needs reply when the client wrote last", () => {
    expect(statusAfterMessage("waiting_client", "in")).toBe("needs_reply");
    expect(statusAfterMessage("needs_reply", "out")).toBe("waiting_client");
    expect(statusAfterMessage("closed", "out")).toBe("closed");
    expect(statusAfterMessage("closed", "in")).toBe("needs_reply");
  });
  it("timer and overdue flag", () => {
    const c = { status: "needs_reply" as const, lastInboundAt: h(2) };
    expect(waitingMinutes(c, now)).toBe(120);
    expect(isOverdue(c, 60, now)).toBe(true);
    expect(isOverdue(c, 180, now)).toBe(false);
    expect(waitingMinutes({ status: "waiting_client", lastInboundAt: h(2) }, now)).toBeNull();
  });
  it("links", () => {
    expect(waLink("+52 33 1234 5678")).toBe("https://wa.me/523312345678");
    expect(igLink("@ana")).toBe("https://ig.me/m/ana");
  });
});

describe("normalization for client matching", () => {
  it("Mexican phone formats collapse to one E.164", () => {
    for (const p of ["33 1234 5678", "+52 33 1234 5678", "+52 1 33 1234 5678", "5213312345678", "(33) 1234-5678", "0052 33 1234 5678"]) {
      expect(normalizePhone(p)).toBe("+523312345678");
    }
    expect(normalizePhone("+1 (415) 555-0100")).toBe("+14155550100");
    expect(normalizePhone("123")).toBeNull();
    expect(normalizePhone("")).toBeNull();
  });
  it("instagram handles", () => {
    expect(normalizeHandle("@Novia.GDL")).toBe("novia.gdl");
    expect(normalizeHandle("https://www.instagram.com/novia.gdl/?hl=es")).toBe("novia.gdl");
    expect(normalizeHandle("no spaces allowed")).toBeNull();
    expect(normalizeEmail(" Ana@Mail.com ")).toBe("ana@mail.com");
  });
});

describe("templates", () => {
  it("fills placeholders and lists them", () => {
    expect(renderTemplate("Hola {{ name }}, tu cita es el {{date}}{{missing}}.", { name: "Ana", date: "lunes" })).toBe("Hola Ana, tu cita es el lunes.");
    expect(templateVariables("{{a}} {{b}} {{a}}")).toEqual(["a", "b"]);
  });
});

describe("iCal", () => {
  it("writes valid events with escaping and CRLF", () => {
    const ics = buildIcs({ name: "Agenda Carla", now, events: [{ uid: "x@apc", start: new Date("2027-01-11T16:00:00Z"), end: new Date("2027-01-11T17:00:00Z"), summary: "Social; María, invitada" }] });
    expect(ics).toContain("DTSTART:20270111T160000Z");
    expect(ics).toContain("SUMMARY:Social\\; María\\, invitada");
    expect(ics.split("\r\n")[0]).toBe("BEGIN:VCALENDAR");
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });
  it("folds long lines at 75 octets", () => {
    const folded = fold("DESCRIPTION:" + "á".repeat(80));
    for (const line of folded.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });
});
