/** Counts next to the staff sidebar entries. */
import { and, count, eq, gte, inArray, lte, ne } from "drizzle-orm";
import type { Executor } from "./db";
import { can, type HasPermissions } from "./auth/permissions";
import { appointments, bridalInquiries, conversations, paymentInstallments } from "@/db/schema";
import { getSettings } from "./settings";
import { UNANSWERED_STAGES } from "./bridal/attention";
import { dayBounds, todayLocal } from "./time";

/**
 * `counts` are shown grey; `alerts` (only what is late: chats waiting past the reply time, overdue payments)
 * are shown red, so a red badge always means "act now". Run inside asStaff.
 */
export async function navBadges(tx: Executor, staff: HasPermissions, now = new Date()) {
  const counts: Record<string, number> = {};
  const alerts: Record<string, number> = {};
  if (can(staff, "inbox")) {
    const thresholdMin = (await getSettings(tx))["inbox.reply_threshold_min"];
    const lateBefore = new Date(+now - thresholdMin * 60_000);
    const [inbox] = await tx.select({ n: count() }).from(conversations).where(eq(conversations.status, "needs_reply"));
    const [late] = await tx.select({ n: count() }).from(conversations).where(and(eq(conversations.status, "needs_reply"), lte(conversations.lastInboundAt, lateBefore)));
    counts["/inbox"] = inbox.n;
    alerts["/inbox"] = late.n;
  }
  if (can(staff, "brides")) {
    const [brides] = await tx.select({ n: count() }).from(bridalInquiries).where(inArray(bridalInquiries.stage, [...UNANSWERED_STAGES]));
    counts["/brides"] = brides.n;
  }
  if (can(staff, "calendar.view") || can(staff, "calendar.own")) {
    const { start, end } = dayBounds(todayLocal(now));
    const [today] = await tx.select({ n: count() }).from(appointments).where(and(gte(appointments.startsAt, start), lte(appointments.startsAt, end), ne(appointments.status, "cancelled")));
    counts["/calendar"] = today.n;
  }
  if (can(staff, "payments.view")) {
    const [overdue] = await tx.select({ n: count() }).from(paymentInstallments).where(eq(paymentInstallments.status, "overdue"));
    alerts["/payments"] = overdue.n;
  }
  return { counts, alerts };
}
