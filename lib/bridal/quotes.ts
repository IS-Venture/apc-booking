/** Quote lifecycle: send, accept (creates the payment schedule), expire. */
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import type { Executor } from "../db";
import { bridalInquiries, clients, paymentInstallments, quoteLines, quotes, destinations } from "@/db/schema";
import { getSettings } from "../settings";
import { bridalSchedule } from "../payments/schedule";
import { createInstallments, payUrl } from "../payments/service";
import { recomputeQuote, bridalAvailabilityFor } from "./service";
import { sendTemplateEmail } from "../notifications/email";
import { appUrl } from "../actions-shared";
import { fmtDate } from "../format";
import { todayLocal } from "../time";
import { audit } from "../audit";

export const quoteUrl = (token: string) => appUrl(`/quote/${token}`);

export async function loadQuote(ex: Executor, by: { id?: string; token?: string }) {
  const [q] = await ex.select().from(quotes).where(by.id ? eq(quotes.id, by.id) : eq(quotes.publicToken, by.token ?? "-"));
  if (!q) return null;
  const [inq] = await ex.select().from(bridalInquiries).where(eq(bridalInquiries.id, q.inquiryId));
  const [client] = inq ? await ex.select().from(clients).where(eq(clients.id, inq.clientId)) : [];
  const [dest] = inq?.destinationId ? await ex.select().from(destinations).where(eq(destinations.id, inq.destinationId)) : [];
  const lines = await ex.select().from(quoteLines).where(eq(quoteLines.quoteId, q.id)).orderBy(asc(quoteLines.sort), asc(quoteLines.createdAt));
  return { q, inq, client, dest, lines };
}

/** Marks the quote as sent, supersedes older open versions and emails the client the link. */
export async function sendQuote(ex: Executor, quoteId: string, staffId: string | null, opts: { email?: boolean } = { email: true }) {
  const d = await loadQuote(ex, { id: quoteId });
  if (!d?.inq) throw new Error("Cotización no encontrada");
  if (!d.lines.length) throw new Error("La cotización no tiene conceptos");
  if (d.q.status === "accepted") throw new Error("Esta cotización ya fue aceptada");
  const s = await getSettings(ex);
  const validUntil = d.q.validUntil && d.q.validUntil >= todayLocal() ? d.q.validUntil : undefined;
  await ex.update(quotes).set({ status: "superseded" }).where(and(eq(quotes.inquiryId, d.q.inquiryId), ne(quotes.id, quoteId), inArray(quotes.status, ["draft", "sent"])));
  const [q] = await ex.update(quotes).set({ status: "sent", sentAt: new Date(), ...(validUntil ? {} : { validUntil: todayAfter(s["quotes.validity_days"]) }) }).where(eq(quotes.id, quoteId)).returning();
  if (["new_inquiry", "quote_drafted"].includes(d.inq.stage)) await ex.update(bridalInquiries).set({ stage: "quote_sent" }).where(eq(bridalInquiries.id, d.inq.id));
  await ex.update(bridalInquiries).set({ nextAction: "Seguimiento a la cotización", nextActionAt: new Date(Date.now() + (s["quotes.followup_days"][0] ?? 3) * 86_400_000) }).where(eq(bridalInquiries.id, d.inq.id));
  if (opts.email) await sendTemplateEmail("quote_sent", d.client?.email, { name: d.client?.fullName, wedding_date: fmtDate(d.inq.weddingDate, "d 'de' MMMM yyyy"), quote_url: quoteUrl(q.publicToken), valid_until: q.validUntil ? fmtDate(q.validUntil) : "" });
  await audit(ex, staffId, "quote.send", "quotes", quoteId, null, { version: q.version });
  return q;
}

function todayAfter(days: number) {
  const d = new Date(`${todayLocal()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export class QuoteNotAcceptable extends Error {}

/**
 * Client accepts: optional lines chosen, totals fixed, payment schedule created
 * (owner = quote until the deposit turns it into a booking). The date is NOT
 * reserved here; only the deposit reserves it.
 */
export async function acceptQuote(ex: Executor, token: string, selectedOptional: string[]) {
  const d = await loadQuote(ex, { token });
  if (!d?.inq) throw new QuoteNotAcceptable("Cotización no encontrada");
  const { q, inq } = d;
  if (q.status === "accepted") {
    const [dep] = await ex.select().from(paymentInstallments).where(and(eq(paymentInstallments.ownerId, q.id), eq(paymentInstallments.kind, "deposit")));
    return { quote: q, depositToken: dep?.publicToken ?? null, already: true };
  }
  if (q.status !== "sent") throw new QuoteNotAcceptable(q.status === "superseded" ? "Hay una versión más reciente de esta cotización. Pídenos el enlace actualizado." : "Esta cotización no está disponible para aceptar.");
  if (q.validUntil && q.validUntil < todayLocal()) throw new QuoteNotAcceptable("La cotización venció. Escríbenos para actualizarla.");
  const { avail } = await bridalAvailabilityFor(ex, { date: inq.weddingDate, option: inq.option, destinationId: inq.destinationId, readyBy: inq.readyByTime?.slice(0, 5) ?? null, extraSocials: inq.extraSocials });
  const free = inq.option === "ana_paula" ? avail.ana_paula.available : avail.team.available;
  if (!free) throw new QuoteNotAcceptable("Lo sentimos: esa fecha ya no está disponible para este paquete. Escríbenos y te proponemos otra opción.");

  for (const l of d.lines.filter((x) => x.optional)) {
    await ex.update(quoteLines).set({ selected: selectedOptional.includes(l.id) }).where(eq(quoteLines.id, l.id));
  }
  const totals = await recomputeQuote(ex, q.id);
  const [accepted] = await ex.update(quotes).set({ status: "accepted", acceptedAt: new Date() }).where(and(eq(quotes.id, q.id), eq(quotes.status, "sent"))).returning();
  if (!accepted) throw new QuoteNotAcceptable("Esta cotización ya no está disponible.");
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
  return { quote: accepted, depositToken: dep?.publicToken ?? null, payUrl: dep ? payUrl(dep.publicToken) : null, already: false };
}
