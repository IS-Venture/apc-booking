"use server";
import { cookies } from "next/headers";
import { isLocale } from "@/lib/i18n";

/** Saves the visitor's language choice for the public pages (one year). */
export async function setLanguage(lang: string) {
  if (!isLocale(lang)) return;
  (await cookies()).set("apc_lang", lang, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
}
