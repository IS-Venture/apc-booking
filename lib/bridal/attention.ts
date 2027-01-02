/** Which brides need a person today (Hoy and the sidebar count). */
import { and, asc, desc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { Executor } from "../db";
import { brideNameSql } from "./bride-name";
import { bridalInquiries, clients } from "@/db/schema";

/** She wrote and has no quote yet. New until staff work on her quote (also when the form drafted it by itself), then drafted until it is sent. */
export const UNANSWERED_STAGES = ["new_inquiry", "quote_drafted"] as const;

/**
 * Brides to attend up to `end`: every unanswered one (unless staff set a later date for a drafted quote),
 * then those whose next action is due. Unanswered first, newest first, so a new bride is never cut off by the limit.
 */
export async function bridesToAttend(tx: Executor, end: Date, limit = 50) {
  const fresh = sql<boolean>`(${bridalInquiries.stage} = 'new_inquiry' or (${bridalInquiries.stage} = 'quote_drafted' and ${bridalInquiries.nextActionAt} is null))`;
  return tx.select({ i: bridalInquiries, name: brideNameSql }).from(bridalInquiries).innerJoin(clients, eq(clients.id, bridalInquiries.clientId))
    .where(or(
      eq(bridalInquiries.stage, "new_inquiry"),
      and(eq(bridalInquiries.stage, "quote_drafted"), isNull(bridalInquiries.nextActionAt)),
      and(lte(bridalInquiries.nextActionAt, end), inArray(bridalInquiries.stage, ["quote_drafted", "quote_sent", "accepted", "deposit_paid", "balance_due", "date_taken"])),
    ))
    .orderBy(desc(fresh), sql`case when ${fresh} then ${bridalInquiries.createdAt} end desc`, asc(bridalInquiries.nextActionAt)).limit(limit);
}
