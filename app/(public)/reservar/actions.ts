"use server";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { bookVisit, BookingError } from "@/lib/booking";
import { parseItems } from "@/lib/booking/combos";
import { isOverlapViolation } from "@/lib/db";
import { normalizeEmail, normalizePhone } from "@/lib/clients/normalize";
import { emailEnabled } from "@/lib/locale";
import { asLocale, withLang } from "@/lib/i18n";
import { messages } from "@/messages/public";

export async function bookAction(_prev: { error?: string }, fd: FormData): Promise<{ error?: string }> {
  const g = (k: string) => String(fd.get(k) ?? "").trim();
  const language = asLocale(g("lang"));
  const m = messages(language).errors;
  if (g("website")) redirect("/reservar");
  if (!g("fullName")) return { error: m.name };
  if (!normalizePhone(g("phone"))) return { error: m.phone };
  if (g("email") ? !normalizeEmail(g("email")) : await emailEnabled()) return { error: m.emailBooking };
  if (g("policy") !== "on") return { error: m.policy };
  if (g("privacy") !== "on") return { error: m.privacy };
  const items = parseItems(g("items"));
  if (!items || !/^\d{4}-\d{2}-\d{2}$/.test(g("date"))) return { error: m.retry };
  let dest = "";
  try {
    const r = await db.transaction((tx) => bookVisit(tx, {
      items, date: g("date"),
      fullName: g("fullName"), phone: g("phone"), email: g("email"), instagram: g("instagram"), notes: g("notes"), language,
    }));
    dest = withLang(r.payToken ? `/pay/${r.payToken}` : `/manage/${r.manageToken}?new=1`, language);
  } catch (e) {
    if (e instanceof BookingError) return { error: e.text(language) };
    if (isOverlapViolation(e)) return { error: m.slotTakenNow };
    console.error("booking failed", (e as Error).message);
    return { error: m.bookingFailed };
  }
  redirect(dest);
}
