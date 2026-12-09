import "server-only";
import { cache } from "react";
import { getStaff } from "./auth/session";
import { getLocale } from "./locale";
import { fmtDate, fmtDateTime, fmtDuration } from "./format";
import { t as tEnum, type Locale } from "./i18n";
import { trStaff, enPattern, type Vars } from "./staff-i18n";

/** Text and date helpers in the signed-in staff member's language (Spanish by default). Cached per request. */
export const getStaffI18n = cache(async () => {
  const staff = await getStaff();
  const locale: Locale = staff ? staff.language : await getLocale();
  const p = (pattern: string) => (locale === "en" ? enPattern(pattern) : pattern);
  return {
    locale,
    tr: (text: string, vars?: Vars) => trStaff(text, locale, vars),
    /** enum label, e.g. te("stage", "quote_sent") */
    te: (group: Parameters<typeof tEnum>[0], key: string | null | undefined) => tEnum(group, key, locale),
    fd: (d: Date | string | null | undefined, pattern = "EEE d MMM yyyy") => fmtDate(d, p(pattern), locale),
    fdt: (d: Date | string | null | undefined, pattern = "EEE d MMM, HH:mm") => fmtDateTime(d, p(pattern), locale),
    dur: (minutes: number) => fmtDuration(minutes, locale),
  };
});

/** Translates a message from a server action or lib error for the staff member who triggered it. */
export async function staffText(text: string, vars?: Vars) {
  return (await getStaffI18n()).tr(text, vars);
}
