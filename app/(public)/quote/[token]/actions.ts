"use server";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { acceptQuote, QuoteNotAcceptable } from "@/lib/bridal/quotes";
import { lockWeddingDate } from "@/lib/bridal/booking";
import { loadQuote } from "@/lib/bridal/quotes";
import { asLocale, withLang } from "@/lib/i18n";
import { messages } from "@/messages/public";

export async function acceptQuoteAction(_prev: { error?: string }, fd: FormData): Promise<{ error?: string }> {
  const token = String(fd.get("token") ?? "");
  const lang = asLocale(fd.get("lang"));
  const m = messages(lang).errors;
  if (!/^[a-f0-9]{32,}$/.test(token)) return { error: m.invalidLink };
  const selected = fd.getAll("optional").map(String);
  let dest = "";
  try {
    const r = await db.transaction(async (tx) => {
      const d = await loadQuote(tx, { token });
      if (d?.inq) await lockWeddingDate(tx, d.inq.weddingDate);
      return acceptQuote(tx, token, selected);
    });
    dest = withLang(r.depositToken ? `/pay/${r.depositToken}` : `/quote/${token}?ok=1`, lang);
  } catch (e) {
    if (e instanceof QuoteNotAcceptable) return { error: e.text(lang) };
    console.error("accept failed", (e as Error).message);
    return { error: m.acceptFailed };
  }
  redirect(dest);
}
