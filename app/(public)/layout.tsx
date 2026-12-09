import { connection } from "next/server";
import { db } from "@/lib/db";
import { getSettings } from "@/lib/settings";

// Public pages (novias, cotización, pago, reservar). Brand colors come from Ajustes → Marca.
export default async function PublicLayout({ children }: { children: React.ReactNode }) {
  await connection(); // settings, services and "today" must be read per request, not at build time
  const s = await getSettings(db);
  const style = { "--color-ink": s["brand.primary_color"], "--color-accent": s["brand.accent_color"], "--color-paper": s["brand.background_color"], background: s["brand.background_color"] } as React.CSSProperties;
  return (
    <div style={style} className="min-h-screen">
      <header className="mx-auto flex max-w-3xl items-center justify-center px-4 pt-8 pb-4">
        {/* eslint-disable-next-line @next/next/no-img-element -- the logo URL is set by the admin and can be any host */}
        {s["brand.logo_url"] ? <img src={s["brand.logo_url"]} alt={s["studio.name"]} className="h-12" /> : <div className="serif text-3xl tracking-wide">{s["studio.name"]}</div>}
      </header>
      <main className="mx-auto max-w-3xl px-4 pb-16">{children}</main>
      <footer className="mx-auto max-w-3xl px-4 pb-8 text-center text-xs text-muted">
        {s["studio.address"]} · <a className="link" href={`https://wa.me/${s["studio.whatsapp_e164"].replace(/\D/g, "")}`}>WhatsApp</a> · <a className="link" href={s["studio.privacy_url"]}>Aviso de privacidad</a>
      </footer>
    </div>
  );
}
