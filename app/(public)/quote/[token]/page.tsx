import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { paymentInstallments, quotes } from "@/db/schema";
import { loadQuote } from "@/lib/bridal/quotes";
import { otherBrideInterested, quoteClosed } from "@/lib/bridal/interest";
import { getStaff } from "@/lib/auth/session";
import { getSettings } from "@/lib/settings";
import { fmtFor } from "@/lib/format";
import { pick, t, withLang } from "@/lib/i18n";
import { getMessages } from "@/lib/locale";
import { fmt } from "@/messages/public";
import { todayLocal } from "@/lib/time";
import { QuoteView } from "./view";

export async function generateMetadata(): Promise<Metadata> {
  const { m } = await getMessages();
  return { title: m.meta.quote, robots: { index: false, follow: false } };
}

export default async function PublicQuote({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[a-f0-9]{32,}$/.test(token)) notFound();
  const d = await loadQuote(db, { token });
  if (!d?.inq) notFound();
  // a draft is never shown to the bride, but staff open it from the quote editor ("Vista de la novia") to preview it
  const preview = d.q.status === "draft";
  if (preview && !(await getStaff())) notFound();
  if (d.q.status === "superseded") {
    // an old link always opens the newest version the bride has been sent
    const [latest] = await db.select({ token: quotes.publicToken }).from(quotes)
      .where(and(eq(quotes.inquiryId, d.q.inquiryId), inArray(quotes.status, ["sent", "accepted", "expired"]))).orderBy(desc(quotes.version)).limit(1);
    if (latest && latest.token !== token) redirect(`/quote/${latest.token}`);
  }
  const s = await getSettings(db);
  // everything follows the visitor's language: page texts, lines, notes and terms (English falls back to Spanish where it is empty)
  const { locale, m } = await getMessages();
  const { q, inq, lines } = d;
  const expired = q.status === "expired" || (q.status === "sent" && !!q.validUntil && q.validUntil < todayLocal());
  const [dep] = q.status === "accepted" ? await db.select().from(paymentInstallments).where(and(eq(paymentInstallments.ownerId, q.id), eq(paymentInstallments.kind, "deposit"))) : [];
  // her artist went to another bride since the quote was sent: say it here, not only when she tries to accept or pay
  const taken = !preview && !expired && (await quoteClosed(db, q.id)) === "date_taken";
  const undecided = !expired && !taken && (preview || q.status === "sent" || (q.status === "accepted" && !dep?.paidCents));
  const others = undecided && s["quotes.show_other_brides"] && (await otherBrideInterested(db, inq));
  const rule = inq.option === "ana_paula" ? s["payments.deposit_ana_paula"] : s["payments.deposit_team"];
  return (
    <div className="space-y-5">
      <div className="text-center">
        <p className="text-sm uppercase tracking-widest text-muted">{m.quote.heading}</p>
        <h1 className="text-3xl sm:text-4xl">{d.client?.fullName}</h1>
        <p className="mt-1 text-muted">{fmtFor(inq.weddingDate, "long", locale)} · {d.artist?.name ?? t("option", inq.option, locale)}{d.dest ? ` · ${d.dest.name}` : inq.destinationOther ? ` · ${inq.destinationOther}` : ""}</p>
      </div>
      {preview && <p role="status" className="rounded-md border border-warn/30 bg-warn/10 px-4 py-3 text-center text-sm text-warn">{m.quote.draftPreview}</p>}
      {others && <p role="status" data-testid="other-brides" className="rounded-md border border-line bg-surface px-4 py-3 text-center text-sm">{fmt(m.quote.otherBrides, { artist: d.artist?.name ?? "" })}</p>}
      <QuoteView locale={locale} t={m.quote} sections={m.sections}
        token={token} currency={q.currency} status={expired ? "expired" : taken ? "date_taken" : q.status} notes={pick(locale, q.notesEs, q.notesEn)} terms={pick(locale, q.termsEs, q.termsEn)}
        validUntil={q.validUntil ? fmtFor(q.validUntil, "short", locale) : null}
        lines={lines.map((l) => ({ id: l.id, kind: l.kind, label: pick(locale, l.labelEs, l.labelEn), description: pick(locale, l.description, l.descriptionEn), qty: l.qty, unitCents: l.unitCents, optional: l.optional, selected: l.selected }))}
        deposit={{ type: rule.type, value: rule.value }} balanceMonths={s["payments.balance_months_before"]}
        payUrl={dep && dep.status !== "paid" ? withLang(`/pay/${dep.publicToken}`, locale) : null} depositPaid={dep?.status === "paid"} takenText={m.errors.date_taken}
      />
      <p className="text-center text-xs text-muted">{fmt(m.quote.version, { n: q.version })} · {s["studio.legal_name"] || s["studio.name"]}</p>
      <div className="text-center"><a className="link text-sm" href={`/quote/${token}/pdf?lang=${locale}`} download>{m.quote.pdf}</a></div>
    </div>
  );
}
