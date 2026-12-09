import { db } from "@/lib/db";
import { loadQuote } from "@/lib/bridal/quotes";
import { getStaff } from "@/lib/auth/session";
import { getSettings } from "@/lib/settings";
import { renderQuotePdf } from "@/lib/pdf/quote";
import { t, asLocale, isLocale } from "@/lib/i18n";
import { messages } from "@/messages/public";

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[a-f0-9]{32,}$/.test(token)) return new Response("Not found", { status: 404 });
  const d = await loadQuote(db, { token });
  if (!d?.inq) return new Response("Not found", { status: 404 });
  // same rule as the quote page: a draft is only for staff
  if (d.q.status === "draft" && !(await getStaff())) return new Response("Not found", { status: 404 });
  const s = await getSettings(db);
  // the document follows the quote's language unless the link asks for another one
  const asked = new URL(req.url).searchParams.get("lang");
  const lang = isLocale(asked) ? asked : asLocale(d.q.language);
  let pdf: Buffer;
  try {
    pdf = await renderQuotePdf({
      studio: s["studio.name"], legal: s["studio.legal_name"], address: s["studio.address"], whatsapp: s["studio.whatsapp_e164"], primary: s["brand.primary_color"],
      client: d.client?.fullName ?? "", weddingDate: d.inq.weddingDate, option: t("option", d.inq.option, lang), destination: d.dest?.name ?? d.inq.destinationOther,
      version: d.q.version, currency: d.q.currency, validUntil: d.q.validUntil, notes: d.q.notesEs, terms: d.q.termsEs, statusLabel: t("quoteStatus", d.q.status, lang),
      lines: d.lines, locale: lang,
    });
  } catch (e) {
    // without this the tab opens blank (an empty 500), which looks like the button did nothing
    console.error("quote pdf failed", d.q.id, (e as Error).message);
    return new Response(messages(lang).errors.pdfFailed, { status: 500, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  }
  return new Response(new Uint8Array(pdf), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${messages(lang).pdf.file}-v${d.q.version}.pdf"`, "cache-control": "private, no-store" } });
}
