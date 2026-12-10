import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getStaff } from "@/lib/auth/session";
import { homeFor } from "@/lib/auth/permissions";
import { db } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { getMessages } from "@/lib/locale";

export async function generateMetadata(): Promise<Metadata> {
  const { m } = await getMessages();
  return { title: { absolute: `${m.landing.title} · APC Studio` }, robots: { index: true, follow: true }, alternates: { languages: { es: "/", en: "/?lang=en" } } };
}

/** Front door for clients: one choice between booking an appointment and asking for a wedding quote. Signed-in staff go to their home. */
export default async function Landing() {
  const staff = await getStaff();
  if (staff) redirect(homeFor(staff.role));
  const s = await getSettings(db);
  const { m } = await getMessages();
  const L = m.landing;
  const choices = [
    { href: "/reservar", title: L.bookTitle, text: L.bookText, cta: L.bookCta, show: s["booking.enabled"] },
    { href: "/novias", title: L.bridalTitle, text: L.bridalText, cta: L.bridalCta, show: true },
  ].filter((c) => c.show);
  return (
    <div className="mx-auto max-w-xl space-y-6">
      <div className="text-center">
        <h1 className="text-3xl text-balance sm:text-4xl">{L.title}</h1>
        <p className="mx-auto mt-2 max-w-md text-muted">{L.intro}</p>
      </div>
      <div className="grid gap-3">
        {choices.map((c) => (
          <Link key={c.href} href={c.href} className="card group flex items-center gap-4 p-5 transition-colors hover:border-ink/40 sm:p-6">
            <span className="min-w-0 flex-1">
              <span className="serif block text-2xl leading-tight">{c.title}</span>
              <span className="mt-1.5 block text-sm text-muted">{c.text}</span>
              <span className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-accent">{c.cta}
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="transition-transform group-hover:translate-x-0.5"><path d="M3 8h10M9 4l4 4-4 4" /></svg>
              </span>
            </span>
          </Link>
        ))}
      </div>
      <p className="text-center text-xs"><Link href="/login" className="text-muted hover:text-ink">{m.common.staffLogin}</Link></p>
    </div>
  );
}
