"use server";
import { redirect } from "next/navigation";
import { db, isOverlapViolation } from "@/lib/db";
import { BookingError, cancelByToken, rescheduleByToken } from "@/lib/booking";
import { asLocale, withLang } from "@/lib/i18n";

const isToken = (x: string) => /^[a-f0-9]{32,}$/.test(x);

/** Errors travel as a code (?error=slot_taken&h=48) so the page shows them in the visitor's language. */
const go = (token: string, q: string, fd: FormData) => redirect(withLang(`/manage/${token}?${q}`, asLocale(fd.get("lang"))));
const errQuery = (e: unknown, fallback: string) => {
  if (e instanceof BookingError) return `error=${e.code}${e.vars.hours ? `&h=${e.vars.hours}` : ""}`;
  if (isOverlapViolation(e)) return "error=slotTakenNow";
  return `error=${fallback}`;
};

export async function rescheduleAction(fd: FormData) {
  const token = String(fd.get("token") ?? "");
  let q = "ok=moved";
  try {
    await db.transaction((tx) => rescheduleByToken(tx, token, String(fd.get("date") ?? ""), String(fd.get("time") ?? "")));
  } catch (e) {
    q = errQuery(e, "rescheduleFailed");
  }
  go(token, q, fd);
}

export async function cancelAction(fd: FormData) {
  const token = String(fd.get("token") ?? "");
  // "only": the link of one appointment of a booking with several; the rest of the booking stays
  const only = String(fd.get("only") ?? "");
  let q = only ? "ok=removed" : "ok=cancelled";
  try {
    await db.transaction((tx) => cancelByToken(tx, isToken(only) ? only : token, { only: !!only }));
  } catch (e) {
    q = errQuery(e, "cancelFailed");
  }
  go(token, q, fd);
}
