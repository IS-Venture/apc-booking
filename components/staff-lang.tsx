"use client";
import { createContext, useContext, useTransition } from "react";
import { useRouter } from "next/navigation";
import { trStaff, enPattern, type Vars } from "@/lib/staff-i18n";
import { t as tEnum } from "@/lib/i18n";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { setStaffLanguage } from "./staff-lang-actions";

const Ctx = createContext<"es" | "en">("es");

/** Set once in the staff layout; every <T> and useTr() below it reads the staff member's language. */
export function StaffLangProvider({ locale, children }: { locale: "es" | "en"; children: React.ReactNode }) {
  return <Ctx.Provider value={locale}>{children}</Ctx.Provider>;
}

export function useStaffLocale() {
  return useContext(Ctx);
}

/** Text helpers for client components. */
export function useTr() {
  const locale = useContext(Ctx);
  const p = (pattern: string) => (locale === "en" ? enPattern(pattern) : pattern);
  return {
    locale,
    tr: (text: string, vars?: Vars) => trStaff(text, locale, vars),
    te: (group: Parameters<typeof tEnum>[0], key: string | null | undefined) => tEnum(group, key, locale),
    fd: (d: Date | string | null | undefined, pattern = "EEE d MMM yyyy") => fmtDate(d, p(pattern), locale),
    fdt: (d: Date | string | null | undefined, pattern = "EEE d MMM, HH:mm") => fmtDateTime(d, p(pattern), locale),
  };
}

/** <T>Guardar</T> → "Save" for English staff. Works inside server and client components. */
export function T({ children, v }: { children: string; v?: Vars }) {
  const locale = useContext(Ctx);
  return <>{trStaff(children, locale, v)}</>;
}

/** Español / English as a segmented control; `wide` fills the row (sidebar). */
export function StaffLangSwitch({ wide = false }: { wide?: boolean }) {
  const locale = useContext(Ctx);
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div role="group" aria-label={trStaff("Idioma", locale)} aria-busy={pending} className={`seg text-[11px] ${wide ? "flex" : "inline-flex"}`}>
      {(["es", "en"] as const).map((l) => (
        <button key={l} type="button" lang={l} aria-pressed={l === locale} disabled={pending}
          onClick={() => l !== locale && start(async () => { await setStaffLanguage(l); router.refresh(); })}
          className={wide ? "flex-1" : undefined}>
          {l === "es" ? "Español" : "English"}
        </button>
      ))}
    </div>
  );
}

/** <Opt value="x">Texto</Opt>: an <option> whose label is a staff text (options can only hold plain text). */
export function Opt({ children, ...props }: Omit<React.OptionHTMLAttributes<HTMLOptionElement>, "children"> & { children: string }) {
  const locale = useContext(Ctx);
  return <option {...props}>{trStaff(children, locale)}</option>;
}
