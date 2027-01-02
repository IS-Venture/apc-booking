/** Quote lifecycle: send, accept (creates the payment schedule), expire. */
import { completeTasksFor } from "../tasks";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import type { Executor } from "../db";
import { artists, bridalInquiries, clients, paymentInstallments, quoteLines, quotes, destinations } from "@/db/schema";
import { brideNameOf } from "./bride-name";
import { getSettings } from "../settings";
import { bridalSchedule } from "../payments/schedule";
import { createInstallments, payUrl } from "../payments/service";
import { recomputeQuote, inquiryDay, issueText } from "./service";
import { noticeLocale, notifyClient } from "../notifications/notify";
import { appUrl } from "../actions-shared";
import { fmtFor } from "../format";
import { todayLocal } from "../time";
import { audit } from "../audit";
import { CodedError } from "../errors";
import { asLocale, withLang, type Locale } from "../i18n";

export const quoteUrl = (token: string, locale: Locale = "es") => withLang(appUrl(`/quote/${token}`), locale);
/** The quote as a PDF download (same random token; a draft opens only for staff). */
export const quotePdfUrl = (token: string, locale: Locale = "es") => withLang(appUrl(`/quote/${token}/pdf`), locale);

export async function loadQuote(ex: Executor, by: { id?: string; token?: string }) {
  const [q] = await ex.select().from(quotes).where(by.id ? eq(quotes.id, by.id) : eq(quotes.publicToken, by.token ?? "-"));
  if (!q) return null;
  const [inq] = await ex.select().from(bridalInquiries).where(eq(bridalInquiries.id, q.inquiryId));
  const [row] = inq ? await ex.select().from(clients).where(eq(clients.id, inq.clientId)) : [];
  const client = row && { ...row, fullName: brideNameOf(inq, row.fullName) };
  const [dest] = inq?.destinationId ? await ex.select().from(destinations).where(eq(destinations.id, inq.destinationId)) : [];
  const lines = await ex.select().from(quoteLines).where(eq(quoteLines.quoteId, q.id)).orderBy(asc(quoteLines.sort), asc(quoteLines.createdAt));
  // the bride's artist (her name is on the quote page and the PDF)
  const [artist] = inq?.artistId ? await ex.select({ id: artists.id, name: artists.name }).from(artists).where(eq(artists.id, inq.artistId)) : [];
  return { q, inq, client, dest, lines, artist: artist ?? null };
}

/** Marks the quote as sent, supersedes older open versions and emails the client the link. */
export async function sendQuote(ex: Executor, quoteId: string, staffId: string | null, opts: { email?: boolean } = { email: true }) {
  const d = await loadQuote(ex, { id: quoteId });
  if (!d?.inq) throw new Error("Cotización no encontrada");
  if (!d.lines.length) throw new Error("La cotización no tiene conceptos");
  if (d.q.status === "accepted") throw new Error("Esta cotización ya fue aceptada");
  const s = await getSettings(ex);
  // the bride's artists must be picked and free before she gets a quote
  const team = await inquiryDay(ex, d.inq, s);
  if (team.issues.length) throw new Error(issueText(team.issues[0], Object.fromEntries(team.artists.map((a) => [a.id, a.name]))));
  const validUntil = d.q.validUntil && d.q.validUntil >= todayLocal() ? d.q.validUntil : undefined;
  await ex.update(quotes).set({ status: "superseded" }).where(and(eq(quotes.inquiryId, d.q.inquiryId), ne(quotes.id, quoteId), inArray(quotes.status, ["draft", "sent"])));
  const [q] = await ex.update(quotes).set({ status: "sent", sentAt: new Date(), ...(validUntil ? {} : { validUntil: todayAfter(s["quotes.validity_days"]) }) }).where(eq(quotes.id, quoteId)).returning();
  if (["new_inquiry", "quote_drafted"].includes(d.inq.stage)) await ex.update(bridalInquiries).set({ stage: "quote_sent" }).where(eq(bridalInquiries.id, d.inq.id));
  // "Nueva novia: … revisa y envía la cotización" is done once a quote goes out
  await completeTasksFor(ex, "inquiry", d.inq.id, ["new_inquiry", "deposit_expired"]);
  await ex.update(bridalInquiries).set({ nextAction: "Seguimiento a la cotización", nextActionAt: new Date(Date.now() + (s["quotes.followup_days"][0] ?? 3) * 86_400_000) }).where(eq(bridalInquiries.id, d.inq.id));
  const lang = await noticeLocale(ex, "quote_sent", asLocale(q.language));
  const notice = opts.email ? await notifyClient(ex, "quote_sent", d.client, { name: d.client?.fullName, wedding_date: fmtFor(d.inq.weddingDate, "short", lang), quote_url: quoteUrl(q.publicToken, lang), valid_until: q.validUntil ? fmtFor(q.validUntil, "short", lang) : "" }, lang) : null;
  await audit(ex, staffId, "quote.send", "quotes", quoteId, null, { version: q.version });
  return Object.assign(q, { notice });
}

function todayAfter(days: number) {
  const d = new Date(`${todayLocal()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export class QuoteNotAcceptable extends CodedError {}

/**
 * Client accepts: optional lines chosen, totals fixed, payment schedule created
 * (owner = quote until the deposit turns it into a booking). The date is NOT
 * reserved here; only the deposit reserves it.
 */
export async function acceptQuote(ex: Executor, token: string, selectedOptional: string[]) {
  const d = await loadQuote(ex, { token });
  if (!d?.inq) throw new QuoteNotAcceptable("quote_not_found");
  const { q, inq } = d;
  if (q.status === "accepted") {
    const [dep] = await ex.select().from(paymentInstallments).where(and(eq(paymentInstallments.ownerId, q.id), eq(paymentInstallments.kind, "deposit")));
    return { quote: q, depositToken: dep?.publicToken ?? null, already: true };
  }
  if (q.status !== "sent") throw new QuoteNotAcceptable(q.status === "superseded" ? "quote_superseded" : "quote_unavailable");
  if (q.validUntil && q.validUntil < todayLocal()) throw new QuoteNotAcceptable("quote_expired");
  // her artist must still be free (only a deposit blocks a date: another bride may have paid first)
  const { day } = await inquiryDay(ex, inq);
  if (!inq.artistId || !day.status[inq.artistId]?.free) throw new QuoteNotAcceptable("date_taken");

  for (const l of d.lines.filter((x) => x.optional)) {
    await ex.update(quoteLines).set({ selected: selectedOptional.includes(l.id) }).where(eq(quoteLines.id, l.id));
  }
  const totals = await recomputeQuote(ex, q.id);
  const [accepted] = await ex.update(quotes).set({ status: "accepted", acceptedAt: new Date() }).where(and(eq(quotes.id, q.id), eq(quotes.status, "sent"))).returning();
  if (!accepted) throw new QuoteNotAcceptable("quote_unavailable");
  await ex.update(quotes).set({ status: "superseded" }).where(and(eq(quotes.inquiryId, inq.id), ne(quotes.id, q.id), inArray(quotes.status, ["draft", "sent"])));

  const s = await getSettings(ex);
  const plan = bridalSchedule({
    totalCents: totals.totalCents, weddingDate: inq.weddingDate, today: todayLocal(),
    deposit: inq.option === "ana_paula" ? s["payments.deposit_ana_paula"] : s["payments.deposit_team"],
    balanceMonthsBefore: s["payments.balance_months_before"], extraInstallments: s["payments.extra_installments"], minDaysToPay: s["payments.min_days_to_pay"],
  });
  const inst = await createInstallments(ex, { type: "quote", id: q.id, clientId: inq.clientId, currency: q.currency }, plan);
  await ex.update(bridalInquiries).set({ stage: "accepted", nextAction: "Esperando anticipo", nextActionAt: new Date(Date.now() + 2 * 86_400_000) }).where(eq(bridalInquiries.id, inq.id));
  const dep = inst.find((i) => i.kind === "deposit") ?? inst[0];
  return { quote: accepted, depositToken: dep?.publicToken ?? null, payUrl: dep ? payUrl(dep.publicToken, asLocale(accepted.language)) : null, already: false };
}
