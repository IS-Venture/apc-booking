"use server";
import { sql } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { isLocale } from "@/lib/i18n";
import { setLanguage } from "./lang-actions";

/** Saves the signed-in staff member's language for the staff app. */
export async function setStaffLanguage(lang: string) {
  if (!isLocale(lang)) return;
  const staff = await requireStaff();
  await asStaff(staff.id, (tx) => tx.execute(sql`select app.set_staff_language(${lang})`));
  await setLanguage(lang); // the login page (signed out) follows the same choice
}
