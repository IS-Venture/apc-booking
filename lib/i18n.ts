import es from "@/messages/es.json";
import en from "@/messages/en.json";

/** Spanish or English: client-facing pages and emails follow the client, the staff app each staff member's choice. */
export const LOCALES = ["es", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "es";
export const isLocale = (x: unknown): x is Locale => x === "es" || x === "en";
export const asLocale = (x: unknown): Locale => (isLocale(x) ? x : DEFAULT_LOCALE);

type Dict = typeof es;
const EN = en as Partial<Record<keyof Dict, Record<string, string>>>;

/** Label for an enum value, e.g. t("stage", "quote_sent"). English falls back to Spanish, then to the raw value. */
export function t<G extends keyof Dict>(group: G, key: string | null | undefined, locale: Locale = "es"): string {
  if (!key) return "";
  if (locale === "en") {
    const v = EN[group]?.[key];
    if (v) return v;
  }
  return (es[group] as Record<string, string>)[key] ?? key;
}

/** Picks the English text when the locale is English and one was written; otherwise the Spanish one. */
export function pick(locale: Locale, esText: string, enText: string | null | undefined): string;
export function pick(locale: Locale, esText: string | null | undefined, enText: string | null | undefined): string | null;
export function pick(locale: Locale, esText: string | null | undefined, enText: string | null | undefined) {
  return locale === "en" && enText && enText.trim() ? enText : esText ?? null;
}

/** Adds ?lang=en to links we send to English-speaking clients, so the page opens in their language. */
export function withLang(url: string, locale: Locale | null | undefined): string {
  if (locale !== "en") return url;
  return `${url}${url.includes("?") ? "&" : "?"}lang=en`;
}

export { es };
