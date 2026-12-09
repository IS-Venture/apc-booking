import { db } from "@/lib/db";
import { loadQuote } from "@/lib/bridal/quotes";
import { getSettings } from "@/lib/settings";
import { renderQuotePdf } from "@/lib/pdf/quote";
import { t, asLocale, isLocale } from "@/lib/i18n";
import { messages } from "@/messages/public";

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[a-f0-9]{32,}$/.test(token)) return new Response("Not found", { status: 404 });
  const d = await loadQuote(db, { token });
  if (!d?.inq) return new Response("Not found", { status: 404 });
  const s = await getSettings(db);
  // the document follows the quote's language unless the link asks for another one
  const asked = new URL(req.url).searchParams.get("lang");
  const lang = isLocale(asked) ? asked : asLocale(d.q.language);
  const pdf = await renderQuotePdf({
    studio: s["studio.name"], legal: s["studio.legal_name"], address: s["studio.address"], whatsapp: s["studio.whatsapp_e164"], primary: s["brand.primary_color"],
    client: d.client?.fullName ?? "", weddingDate: d.inq.weddingDate, option: t("option", d.inq.option, lang), destination: d.dest?.name ?? d.inq.destinationOther,
    version: d.q.version, currency: d.q.currency, validUntil: d.q.validUntil, notes: d.q.notesEs, terms: d.q.termsEs, statusLabel: t("quoteStatus", d.q.status, lang),
    lines: d.lines, locale: lang,
  });
  return new Response(new Uint8Array(pdf), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${messages(lang).pdf.file}-v${d.q.version}.pdf"`, "cache-control": "private, no-store" } });
}
