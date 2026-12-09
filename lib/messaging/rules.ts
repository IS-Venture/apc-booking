/** Messaging rules: 24-hour window, reply status, deep links. Pure functions. */
import type { ConversationStatus } from "@/db/schema";

export const WINDOW_HOURS = 24;

export function windowOpen(lastInboundAt: Date | null | undefined, now = new Date(), hours = WINDOW_HOURS): boolean {
  if (!lastInboundAt) return false;
  return +now - +lastInboundAt < hours * 3_600_000;
}

export function windowClosesAt(lastInboundAt: Date | null | undefined, hours = WINDOW_HOURS): Date | null {
  return lastInboundAt ? new Date(+lastInboundAt + hours * 3_600_000) : null;
}

/** A conversation needs a reply when the last message is from the client. */
export function statusAfterMessage(current: ConversationStatus, direction: "in" | "out"): ConversationStatus {
  if (direction === "in") return "needs_reply";
  return current === "closed" ? "closed" : "waiting_client";
}

export function waitingMinutes(c: { status: ConversationStatus; lastInboundAt: Date | null }, now = new Date()): number | null {
  if (c.status !== "needs_reply" || !c.lastInboundAt) return null;
  return Math.max(0, Math.round((+now - +c.lastInboundAt) / 60_000));
}

export function isOverdue(c: { status: ConversationStatus; lastInboundAt: Date | null }, thresholdMin: number, now = new Date()): boolean {
  const w = waitingMinutes(c, now);
  return w !== null && w >= thresholdMin;
}

export function waLink(phoneE164: string, text?: string): string {
  const digits = phoneE164.replace(/\D/g, "");
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

export function igLink(handle: string): string {
  return `https://ig.me/m/${handle.replace(/^@/, "")}`;
}

export type ReplyMode = { mode: "api" } | { mode: "wa_link"; url: string } | { mode: "ig_copy"; url: string } | { mode: "none"; reason: string };

export function replyMode(p: {
  channel: "whatsapp" | "instagram"; lastInboundAt: Date | null; apiConfigured: boolean; draft: string;
  phoneE164?: string | null; instagramHandle?: string | null; now?: Date;
}): ReplyMode {
  if (p.apiConfigured && windowOpen(p.lastInboundAt, p.now)) return { mode: "api" };
  if (p.channel === "whatsapp") {
    if (!p.phoneE164) return { mode: "none", reason: "Sin número de WhatsApp" };
    return { mode: "wa_link", url: waLink(p.phoneE164, p.draft) };
  }
  if (!p.instagramHandle) return { mode: "none", reason: "Sin usuario de Instagram" };
  return { mode: "ig_copy", url: igLink(p.instagramHandle) };
}
