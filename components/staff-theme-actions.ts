"use server";
import { sql } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";

/** Saves the look of the staff app for the signed-in person (Mi cuenta → Apariencia). */
export async function setStaffTheme(theme: string) {
  if (theme !== "system" && theme !== "light" && theme !== "dark") return;
  const staff = await requireStaff();
  await asStaff(staff.id, (tx) => tx.execute(sql`select app.set_staff_theme(${theme})`));
}
