import "server-only";
import { cookies, headers } from "next/headers";
import { asLocale, isLocale, type Locale } from "./i18n";
import { messages } from "@/messages/public";
import { db } from "./db";
import { getSettings } from "./settings";

/**
 * Language of the current public page: ?lang= on this request (set by proxy.ts), then the
 * visitor's saved choice, then the browser language. Spanish by default.
 */
export async function getLocale(): Promise<Locale> {
  const h = await headers();
  const forced = h.get("x-apc-lang");
  if (isLocale(forced)) return forced;
  const saved = (await cookies()).get("apc_lang")?.value;
  if (isLocale(saved)) return saved;
  return asLocale(preferredFromHeader(h.get("accept-language")));
}

/** First of es/en in an Accept-Language header, by quality. */
export function preferredFromHeader(header: string | null): Locale | null {
  if (!header) return null;
  const langs = header.split(",").map((part) => {
    const [tag, q] = part.trim().split(";q=");
    return { lang: tag.toLowerCase().slice(0, 2), q: q ? Number(q) : 1 };
  }).filter((x) => x.lang === "es" || x.lang === "en").sort((a, b) => b.q - a.q);
  return (langs[0]?.lang as Locale) ?? null;
}

/** Public texts for this request; when the studio sends no emails, pages promise WhatsApp instead. */
export async function getMessages() {
  const locale = await getLocale();
  const email = await emailEnabled();
  return { locale, email, m: messages(locale, { email }) };
}

export async function emailEnabled(): Promise<boolean> {
  return (await getSettings(db))["notifications.email_enabled"];
}
