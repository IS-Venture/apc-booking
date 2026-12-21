import { db } from "@/lib/db";
import { loadQuote } from "@/lib/bridal/quotes";
import { getStaff } from "@/lib/auth/session";
import { getSettings } from "@/lib/settings";
import { renderQuotePdf } from "@/lib/pdf/quote";
import { t, asLocale, isLocale, pick } from "@/lib/i18n";
import { messages } from "@/messages/public";

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[a-f0-9]{32,}$/.test(token)) return new Response("Not found", { status: 404 });
  const d = await loadQuote(db, { token });
  if (!d?.inq) return new Response("Not found", { status: 404 });
  // same rule as the quote page: a draft is only for staff
  if (d.q.status === "draft" && !(await getStaff())) return new Response("Not found", { status: 404 });
  const s = await getSettings(db);
  // the document follows the quote's language unless the link asks for another one (?lang=es / ?lang=en):
  // all of it, the line texts, notes and terms included
  const asked = new URL(req.url).searchParams.get("lang");
  const lang = isLocale(asked) ? asked : asLocale(d.q.language);
  let pdf: Buffer;
  try {
    pdf = await renderQuotePdf({
      studio: s["studio.name"], whatsapp: s["studio.whatsapp_e164"], instagram: s["studio.instagram"],
      // the same reference on every version of one bride's quote; not a URL token
      reference: `APC-${d.inq.weddingDate.slice(0, 4)}-${d.inq.id.slice(0, 4).toUpperCase()}`,
      quoteDate: d.q.sentAt ?? d.q.createdAt, version: d.q.version, statusLabel: d.q.status === "sent" ? null : t("quoteStatus", d.q.status, lang),
      client: d.client?.fullName ?? "", phone: d.client?.phoneE164 ?? null, venue: d.inq.venue, city: d.dest?.name ?? d.inq.destinationOther,
      weddingDate: d.inq.weddingDate, artists: d.artist?.name ?? t("option", d.inq.option, lang),
      currency: d.q.currency, lines: d.lines.map((l) => ({ ...l, labelEs: pick(lang, l.labelEs, l.labelEn), description: pick(lang, l.description, l.descriptionEn) })),
      deposit: d.inq.option === "ana_paula" ? s["payments.deposit_ana_paula"] : s["payments.deposit_team"], balanceMonths: s["payments.balance_months_before"],
      validUntil: d.q.validUntil, notes: pick(lang, d.q.notesEs, d.q.notesEn), terms: pick(lang, d.q.termsEs, d.q.termsEn), locale: lang,
    });
  } catch (e) {
    // without this the tab opens blank (an empty 500), which looks like the button did nothing
    console.error("quote pdf failed", d.q.id, (e as Error).message);
    return new Response(messages(lang).errors.pdfFailed, { status: 500, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  }
  // Sent as a download: opening it in a new tab did nothing in Safari; a download works in every browser.
  const file = `${messages(lang).pdf.file}-v${d.q.version}.pdf`;
  return new Response(new Uint8Array(pdf), {
    headers: { "content-type": "application/pdf", "content-length": String(pdf.length), "content-disposition": `attachment; filename="${file}"`, "cache-control": "private, no-store" },
  });
}
