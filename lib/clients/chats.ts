/** A client's inbox conversations, newest first per channel (only what RLS lets the staff member see). */
import { desc, inArray, sql } from "drizzle-orm";
import type { Executor } from "../db";
import { conversations, type ConversationStatus } from "@/db/schema";

export type ClientChat = { id: string; channel: "whatsapp" | "instagram"; status: ConversationStatus; username: string | null };
export type ClientChats = Partial<Record<ClientChat["channel"], ClientChat>>;

export async function chatsFor(ex: Executor, clientIds: (string | null | undefined)[]): Promise<Record<string, ClientChats>> {
  const ids = [...new Set(clientIds.filter((x): x is string => !!x))];
  if (!ids.length) return {};
  const rows = await ex.select({ id: conversations.id, clientId: conversations.clientId, channel: conversations.channel, status: conversations.status, username: conversations.participantUsername })
    .from(conversations).where(inArray(conversations.clientId, ids))
    .orderBy(sql`${conversations.lastInboundAt} desc nulls last`, desc(conversations.updatedAt));
  const out: Record<string, ClientChats> = {};
  for (const r of rows) {
    const mine = (out[r.clientId!] ??= {});
    mine[r.channel] ??= { id: r.id, channel: r.channel, status: r.status, username: r.username };
  }
  return out;
}
