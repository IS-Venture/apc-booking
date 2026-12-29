import { PRIVACY_PATH } from "@/lib/privacy-path";

/** Short privacy notice and the box clients must tick, on the bridal and booking forms. The full notice opens in a new tab so the form is kept. */
export function PrivacyCheck({ locale, short, before, link, after }: { locale: "es" | "en"; short: string; before: string; link: string; after: string }) {
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted">{short}</p>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="privacy" required className="mt-0.5 size-4 shrink-0 accent-ink" />
        <span>{before} <a href={`${PRIVACY_PATH}?lang=${locale}`} target="_blank" className="link">{link}</a>{after}</span>
      </label>
    </div>
  );
}
