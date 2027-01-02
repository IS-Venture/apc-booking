/**
 * Brides who are interested in a date but have not paid. Nothing here blocks a calendar: only a paid
 * deposit does (./booking.ts). Staff see them as "posibles novias" on the calendar, a bride sees an
 * honest notice on her quote, and a quote that can no longer turn into a booking stops taking payments.
 */
import { and, eq, gte, inArray, lte, ne, or, sql } from "drizzle-orm";
import { brideNameSql, formNameOf } from "./bride-name";
import type { Executor } from "../db";
import { bridalInquiries, bridalInquiryArtists, clients, quotes, type QuoteStatus, type Stage } from "@/db/schema";
import { activeBookingOf, inquiryDay, OPEN_STAGES } from "./service";
import { addDays, todayLocal } from "../time";

type QuoteState = { version: number; status: QuoteStatus; validUntil: string | null };

/** Last day to pay the deposit of an accepted quote: its validity, or `days` after she accepted if that is later. */
export function depositDeadline(q: { validUntil: string | null; acceptedOn: string }, days: number): string {
  const grace = addDays(q.acceptedOn, Math.max(0, Math.floor(days) || 0));
  return q.validUntil && q.validUntil > grace ? q.validUntil : grace;
}

/** A quote the bride can still say yes to, or said yes to without paying yet. */
export const isLiveQuote = (q: QuoteState, today: string) =>
  q.status === "accepted" || (q.status === "sent" && (!q.validUntil || q.validUntil >= today));

/** True when her newest quote ran out: she is no longer a potential bride (a newer draft keeps her in). */
export function quoteRanOut(list: QuoteState[], today: string): boolean {
  const last = list.filter((q) => q.status !== "superseded").sort((a, b) => b.version - a.version)[0];
  return !!last && last.status !== "draft" && !isLiveQuote(last, today);
}

export type PotentialRole = "lead" | "makeup" | "hair";
export type PotentialBride = {
  inquiryId: string; name: string; date: string; stage: Stage;
  /** false = "any artist" and nobody assigned yet */
  hasLead: boolean;
  artists: { artistId: string; role: PotentialRole }[];
};

/** Open brides (no deposit yet) with a wedding from `from` to `to`, the closest to booking first. */
export async function potentialBrides(ex: Executor, p: { from: string; to: string; today?: string }): Promise<PotentialBride[]> {
  const today = p.today ?? todayLocal();
  const from = p.from > today ? p.from : today;
  if (p.to < from) return [];
  const rows = await ex.select({ i: bridalInquiries, name: brideNameSql }).from(bridalInquiries).leftJoin(clients, eq(clients.id, bridalInquiries.clientId))
    .where(and(gte(bridalInquiries.weddingDate, from), lte(bridalInquiries.weddingDate, p.to), inArray(bridalInquiries.stage, [...OPEN_STAGES])));
  if (!rows.length) return [];
  const ids = rows.map((r) => r.i.id);
  const team = await ex.select().from(bridalInquiryArtists).where(inArray(bridalInquiryArtists.inquiryId, ids));
  const qs = await ex.select({ inquiryId: quotes.inquiryId, version: quotes.version, status: quotes.status, validUntil: quotes.validUntil }).from(quotes).where(inArray(quotes.inquiryId, ids));
  const rank = (s: Stage) => OPEN_STAGES.indexOf(s as (typeof OPEN_STAGES)[number]);
  return rows
    .filter(({ i }) => !quoteRanOut(qs.filter((q) => q.inquiryId === i.id), today))
    .map(({ i, name }) => ({
      inquiryId: i.id, name: name ?? "", date: i.weddingDate, stage: i.stage, hasLead: !!i.artistId,
      artists: [
        ...(i.artistId ? [{ artistId: i.artistId, role: "lead" as const }] : []),
        ...team.filter((t) => t.inquiryId === i.id && t.artistId !== i.artistId).map((t) => ({ artistId: t.artistId, role: t.role })),
      ],
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || rank(b.stage) - rank(a.stage) || a.name.localeCompare(b.name));
}

/**
 * Whether another bride has a live quote for the same date with this bride's artist. Only real, sent
 * quotes count (not forms or drafts), and never another request of the same bride (two brides can share a client: see bride-name.ts).
 */
export async function otherBrideInterested(ex: Executor, inq: { id: string; clientId: string; weddingDate: string; artistId: string | null; answers?: Record<string, unknown> }, today = todayLocal()): Promise<boolean> {
  if (!inq.artistId) return false;
  const others = await ex.select({ id: bridalInquiries.id, artistId: bridalInquiries.artistId }).from(bridalInquiries)
    .where(and(eq(bridalInquiries.weddingDate, inq.weddingDate), ne(bridalInquiries.id, inq.id), or(ne(bridalInquiries.clientId, inq.clientId), sql`${bridalInquiries.answers}->>'formName' is distinct from ${formNameOf(inq)}::text`), inArray(bridalInquiries.stage, [...OPEN_STAGES])));
  if (!others.length) return false;
  const team = await ex.select({ inquiryId: bridalInquiryArtists.inquiryId }).from(bridalInquiryArtists)
    .where(and(inArray(bridalInquiryArtists.inquiryId, others.map((o) => o.id)), eq(bridalInquiryArtists.artistId, inq.artistId)));
  const ids = others.filter((o) => o.artistId === inq.artistId || team.some((t) => t.inquiryId === o.id)).map((o) => o.id);
  if (!ids.length) return false;
  const qs = await ex.select({ version: quotes.version, status: quotes.status, validUntil: quotes.validUntil }).from(quotes).where(inArray(quotes.inquiryId, ids));
  return qs.some((q) => isLiveQuote(q, today));
}

export type QuoteClosed = "date_taken" | "quote_expired";

/**
 * Why a quote can no longer be paid: it expired, or her artist is not free that day any more (another
 * bride's deposit came first). null while it can, and once it became her booking.
 */
export async function quoteClosed(ex: Executor, quoteId: string): Promise<QuoteClosed | null> {
  const [q] = await ex.select().from(quotes).where(eq(quotes.id, quoteId));
  const [inq] = q ? await ex.select().from(bridalInquiries).where(eq(bridalInquiries.id, q.inquiryId)) : [];
  if (!q || !inq || (await activeBookingOf(ex, inq.id))) return null;
  if (q.status === "expired") return "quote_expired";
  const { day } = await inquiryDay(ex, inq);
  return inq.artistId && day.status[inq.artistId]?.free ? null : "date_taken";
}
