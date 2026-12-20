/**
 * Staff app text in Spanish or English (each staff member chooses). Texts are written in
 * Spanish in the code and looked up in messages/staff-en.ts, keyed by the Spanish text; a
 * missing English entry shows the Spanish text (tests/unit/staff-i18n.test.ts lists them).
 * Safe in client components.
 */
import { STAFF_EN } from "@/messages/staff-en";
import { fmt, messages } from "@/messages/public";
import type { Locale } from "./i18n";

export type Vars = Record<string, string | number | null | undefined>;

export function trStaff(text: string, locale: Locale, vars?: Vars): string {
  const s = locale === "en" ? english(text) : text;
  if (!vars) return s;
  return fmt(s, Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, v ?? ""])) as Record<string, string | number>);
}

/**
 * Exact entry first. Otherwise a text built from a pattern entry ("Pago vencido: {label} {amount}"),
 * e.g. a task title stored in Spanish, is matched against the pattern, and its pieces are
 * translated too ("Anticipo" → "Deposit").
 */
function english(text: string): string {
  const en = dict();
  if (Object.hasOwn(en, text)) return en[text];
  // "<T> (reglas + IA)</T>": the key is the trimmed text; keep the spaces around it
  const core = text.trim();
  if (core !== text && core) {
    const at = text.indexOf(core);
    return text.slice(0, at) + english(core) + text.slice(at + core.length);
  }
  for (const p of patterns()) {
    const m = p.re.exec(text);
    if (m) return en[p.key].replace(/\{(\w+)\}/g, (_, k: string) => {
      const v = m.groups?.[k] ?? "";
      return Object.hasOwn(en, v) ? en[v] : englishDate(v);
    });
  }
  return text;
}

/**
 * STAFF_EN plus every client-facing text (messages/public.ts), so an error or label the client
 * also sees (e.g. a CodedError message on a staff screen) is translated the same way.
 */
let merged: Record<string, string> | null = null;
function dict() {
  if (!merged) {
    merged = {};
    const walk = (es: unknown, en: unknown) => {
      if (typeof es === "string" && typeof en === "string") { if (es !== en && !Object.hasOwn(merged!, es)) merged![es] = en; return; }
      if (es && en && typeof es === "object" && typeof en === "object")
        for (const k of Object.keys(es)) walk((es as Record<string, unknown>)[k], (en as Record<string, unknown>)[k]);
    };
    walk(messages("es"), messages("en"));
    Object.assign(merged, STAFF_EN);
  }
  return merged;
}

let compiled: { key: string; re: RegExp }[] | null = null;
function patterns() {
  if (!compiled) {
    const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // a key needs some fixed text around its {placeholders}: "{amount}" alone would match anything
    compiled = Object.keys(dict()).filter((k) => /\{\w+\}/.test(k) && k.replace(/\{\w+\}/g, "").trim().length >= 3).map((key) => {
      const seen = new Set<string>();
      const src = key.split(/(\{\w+\})/).map((part) => {
        const v = /^\{(\w+)\}$/.exec(part);
        if (!v) return esc(part);
        if (seen.has(v[1])) return ".+?";
        seen.add(v[1]);
        return `(?<${v[1]}>.+?)`;
      }).join("");
      return { key, re: new RegExp(`^${src}$`, "s") };
    }).sort((a, b) => b.key.length - a.key.length); // the most specific pattern wins
  }
  return compiled;
}

const ES_DAYS: Record<string, string> = { dom: "Sun", lun: "Mon", mar: "Tue", "mié": "Wed", jue: "Thu", vie: "Fri", "sáb": "Sat" };
const ES_MONTHS: Record<string, string> = { ene: "Jan", feb: "Feb", mar: "Mar", abr: "Apr", may: "May", jun: "Jun", jul: "Jul", ago: "Aug", sep: "Sep", sept: "Sep", oct: "Oct", nov: "Nov", dic: "Dec" };

/** A date stored inside a Spanish text ("sáb 22 may 2027", the default fmtDate) in English ("Sat, May 22, 2027"). */
function englishDate(v: string): string {
  const m = /^(?:(dom|lun|mar|mié|jue|vie|sáb)\.? )?(\d{1,2}) (ene|feb|mar|abr|may|jun|jul|ago|sept?|oct|nov|dic)\.?(?: (\d{4}))?$/.exec(v);
  if (!m) return v;
  const [, day, d, mon, y] = m;
  return `${day ? `${ES_DAYS[day]}, ` : ""}${ES_MONTHS[mon]} ${d}${y ? `, ${y}` : ""}`;
}

/** Turns the Spanish date-fns patterns used in the staff app into English ones ("d 'de' MMMM" → "MMMM d"). */
export function enPattern(p: string): string {
  return p
    .replace(/\bd 'de' (MMMM|MMM)\b/g, "$1 d")
    .replace(/\bd (MMMM|MMM)\b/g, "$1 d")
    .replace(/ 'de' /g, " ")
    .replace(/\b(MMMM|MMM) d,? (yyyy|yy)\b/g, "$1 d, $2")
    .replace(/^(EEEE|EEE) (MMMM|MMM)/, "$1, $2")
    .replace(/\bHH:mm\b/g, "h:mm a");
}
