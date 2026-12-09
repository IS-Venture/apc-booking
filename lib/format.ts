import { formatInTimeZone } from "date-fns-tz";
import { es, enUS } from "date-fns/locale";
import { TZ } from "./time";
import { messages } from "@/messages/public";

export function money(cents: number | null | undefined, currency = "MXN"): string {
  const v = (cents ?? 0) / 100;
  return new Intl.NumberFormat("es-MX", {
    style: "currency",
    currency,
    minimumFractionDigits: v % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(v);
}

/** Parse "1,500.50" / "1500" / "$1 500" into integer cents. */
export function parseMoneyToCents(input: string | number | null | undefined): number {
  if (input === null || input === undefined || input === "") return 0;
  if (typeof input === "number") return Math.round(input * 100);
  const cleaned = input.replace(/[^0-9.,-]/g, "").replace(/,(?=\d{3}(\D|$))/g, "").replace(",", ".");
  const n = Number(cleaned);
  if (!Number.isFinite(n)) throw new Error(`Monto inválido: ${input}`);
  return Math.round(n * 100);
}

export function centsToInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "";
  return (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2);
}

const DATE_LOCALES = { es, en: enUS };

/** Dates are shown in Spanish unless a public page or client email passes "en". */
export function fmtDate(d: Date | string | null | undefined, pattern = "EEE d MMM yyyy", lang: "es" | "en" = "es"): string {
  if (!d) return "";
  const date = typeof d === "string" ? (d.length === 10 ? new Date(`${d}T12:00:00Z`) : new Date(d)) : d;
  const tz = typeof d === "string" && d.length === 10 ? "UTC" : TZ;
  return formatInTimeZone(date, tz, pattern, { locale: DATE_LOCALES[lang] });
}

export function fmtDateTime(d: Date | string | null | undefined, pattern = "EEE d MMM, HH:mm", lang: "es" | "en" = "es"): string {
  if (!d) return "";
  return formatInTimeZone(typeof d === "string" ? new Date(d) : d, TZ, pattern, { locale: DATE_LOCALES[lang] });
}

export function fmtTime(d: Date | string | null | undefined): string {
  if (!d) return "";
  return formatInTimeZone(typeof d === "string" ? new Date(d) : d, TZ, "HH:mm");
}

export function fmtDuration(minutes: number, lang: "es" | "en" = "es"): string {
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const h = Math.floor(minutes / 60);
  if (h < 48) return `${h} h ${Math.round(minutes % 60)} min`;
  return `${Math.floor(h / 24)} ${lang === "en" ? "days" : "días"}`;
}

/** Client-facing date in the client's language: "long" (sábado 14 de marzo 2026 / Saturday, March 14, 2026), "dayMonth", "short", "time". */
export function fmtFor(d: Date | string | null | undefined, kind: "long" | "dayMonth" | "short" | "time", lang: "es" | "en" = "es"): string {
  return fmtDate(d, messages(lang).date[kind], lang);
}
