"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { setLanguage } from "./lang-actions";

/** Español | English switch for public pages. Saves the choice in a cookie and re-renders the page in place. */
export function LangSwitch({ locale, label }: { locale: "es" | "en"; label: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const choose = (lang: "es" | "en") => {
    if (lang === locale) return;
    start(async () => {
      await setLanguage(lang);
      const url = new URL(window.location.href);
      if (url.searchParams.has("lang")) {
        url.searchParams.delete("lang"); // ?lang= wins over the cookie, so drop it
        router.replace(url.pathname + url.search);
      } else router.refresh();
    });
  };
  return (
    <div role="group" aria-label={label} aria-busy={pending} className="flex overflow-hidden rounded-full border border-line text-xs">
      {(["es", "en"] as const).map((l) => (
        <button key={l} type="button" lang={l} aria-pressed={l === locale} onClick={() => choose(l)}
          className={`px-2.5 py-1 ${l === locale ? "bg-ink text-paper" : "text-muted hover:text-ink"}`}>
          {l === "es" ? "Español" : "English"}
        </button>
      ))}
    </div>
  );
}
