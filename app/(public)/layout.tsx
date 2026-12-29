import Link from "next/link";
import { connection } from "next/server";
import { db } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { getMessages } from "@/lib/locale";
import { PRIVACY_PATH } from "@/lib/privacy-path";
import { LangSwitch } from "@/components/lang-switch";

// Public pages (novias, cotización, pago, reservar), in Spanish or English. Brand colors come from Ajustes → Marca.
export default async function PublicLayout({ children }: { children: React.ReactNode }) {
  await connection(); // settings, services and "today" must be read per request, not at build time
  const s = await getSettings(db);
  const { locale, m } = await getMessages();
  const style = { "--color-ink": s["brand.primary_color"], "--color-accent": s["brand.accent_color"], "--color-paper": s["brand.background_color"], background: s["brand.background_color"] } as React.CSSProperties;
  return (
    <div style={style} lang={locale} className="min-h-screen">
      <header className="relative mx-auto flex max-w-3xl items-center justify-center px-4 pt-12 pb-4 sm:pt-8">
        <div className="absolute top-3 right-4"><LangSwitch locale={locale} label={m.common.language} /></div>
        {/* eslint-disable-next-line @next/next/no-img-element -- the logo URL is set by the admin and can be any host */}
        <Link href="/" className="rounded-md">{s["brand.logo_url"] ? <img src={s["brand.logo_url"]} alt={s["studio.name"]} className="h-12" /> : <span className="serif text-3xl tracking-wide">{s["studio.name"]}</span>}</Link>
      </header>
      <main className="mx-auto max-w-3xl px-4 pb-16">{children}</main>
      <footer className="mx-auto max-w-3xl px-4 pb-8 text-center text-xs text-muted">
        {s["studio.address"]} · <a className="link" href={`https://wa.me/${s["studio.whatsapp_e164"].replace(/\D/g, "")}`}>{m.common.whatsapp}</a> · <a className="link" href={PRIVACY_PATH}>{m.common.privacy}</a>
        {m.common.pricesNote && <div className="mt-1">{m.common.pricesNote}</div>}
      </footer>
    </div>
  );
}
