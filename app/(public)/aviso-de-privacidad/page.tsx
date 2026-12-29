import type { Metadata } from "next";
import { db } from "@/lib/db";
import { fmtFor } from "@/lib/format";
import { getMessages } from "@/lib/locale";
import { PRIVACY_PATH, privacySections } from "@/lib/privacy";
import { getSettings } from "@/lib/settings";
import { PRIVACY, PRIVACY_UPDATED } from "@/messages/privacy";
import { fmt } from "@/messages/public";

export async function generateMetadata(): Promise<Metadata> {
  const { m } = await getMessages();
  return { title: m.common.privacy, robots: { index: true, follow: true }, alternates: { languages: { es: PRIVACY_PATH, en: `${PRIVACY_PATH}?lang=en` } } };
}

export default async function PrivacyPage() {
  const s = await getSettings(db);
  const { locale } = await getMessages();
  const p = PRIVACY[locale];
  return (
    <article className="card mx-auto max-w-2xl p-5 sm:p-8">
      <h1 className="text-3xl sm:text-4xl">{p.title}</h1>
      <p className="mt-2 text-sm text-muted">{fmt(p.updated, { date: fmtFor(PRIVACY_UPDATED, "short", locale) })}</p>
      {p.translation && <p className="mt-2 text-sm text-muted">{p.translation}</p>}
      {privacySections(s, locale).map((x) => (
        <section key={x.title} className="mt-8 space-y-3 leading-relaxed">
          <h2 className="text-xl">{x.title}</h2>
          {x.body.map((b, i) => (typeof b === "string"
            ? <p key={i} className="break-words">{b}</p>
            : <ul key={i} className="list-disc space-y-1.5 pl-5">{b.map((li) => <li key={li}>{li}</li>)}</ul>))}
        </section>
      ))}
    </article>
  );
}
