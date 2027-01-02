/**
 * Turning a paid deposit into a confirmed wedding. The wedding date is locked
 * with a transaction-scoped advisory lock, so two deposits for the same date
 * are processed one after the other and the first one wins.
 *
 * The wedding books the artists picked for the bride (her artist, the additional socials, hair):
 * their calendars are blocked from this moment. Before that, an open quote only shows as
 * "quote pending" for those artists.
 */
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import type { Executor } from "../db";
import { bridalBookings, bridalInquiries, bridalInquiryArtists, clients, paymentInstallments, quoteLines, quotes } from "@/db/schema";
import { activeBookingOf, assignmentOf, bridalDayFor, OPEN_STAGES, syncBookingArtists } from "./service";
import { pickHairArtist } from "../availability/bridal";
import { tierFor } from "../pricing/quote";
import { brideNameOf, brideNameSql } from "./bride-name";
import { addTask, completeTasksFor } from "../tasks";
import { recomputeInstallment } from "../payments/service";
import { alertStaff } from "../notifications/email";
import { fmtDate } from "../format";

export async function lockWeddingDate(ex: Executor, date: string) {
  await ex.execute(sql`select pg_advisory_xact_lock(hashtext(${"bridal:" + date}))`);
}

export type ConfirmResult = { status: "booked" | "already_booked" | "date_taken"; bookingId?: string };

export async function confirmBridalDeposit(ex: Executor, quoteId: string): Promise<ConfirmResult> {
  const [q] = await ex.select().from(quotes).where(eq(quotes.id, quoteId));
  if (!q) throw new Error("Cotización no encontrada");
  const [inq] = await ex.select().from(bridalInquiries).where(eq(bridalInquiries.id, q.inquiryId));
  if (!inq) throw new Error("Solicitud no encontrada");
  await lockWeddingDate(ex, inq.weddingDate);

  const existing = await activeBookingOf(ex, inq.id);
  if (existing) return { status: "already_booked", bookingId: existing.id };

  const lines = await ex.select().from(quoteLines).where(eq(quoteLines.quoteId, quoteId));
  const wantsHair = lines.some((l) => l.kind === "hair" && (!l.optional || l.selected));
  const { day, artists } = await bridalDayFor(ex, {
    date: inq.weddingDate, destinationId: inq.destinationId, readyBy: inq.readyByTime?.slice(0, 5) ?? null, extraSocials: inq.extraSocials,
    leadArtistId: inq.artistId, excludeInquiryId: inq.id,
  });
  const name = (id: string) => artists.find((a) => a.id === id)?.name ?? "";
  const [client] = await ex.select().from(clients).where(eq(clients.id, inq.clientId));
  const bride = brideNameOf(inq, client?.fullName ?? "novia");
  const a = await assignmentOf(ex, inq);

  if (!a.leadId || !day.status[a.leadId]?.free) {
    await addTask(ex, {
      kind: "deposit_conflict", title: `Pago recibido pero la fecha ${fmtDate(inq.weddingDate)} ya no está disponible: ${bride}. Reembolsar o proponer otra opción.`,
      link: `/brides/${inq.id}`, ownerType: "inquiry", ownerId: inq.id, dedupeKey: `deposit_conflict:${quoteId}`,
    });
    await ex.update(bridalInquiries).set({ nextAction: "Fecha ocupada después del pago: decidir reembolso u otra opción", nextActionAt: new Date() }).where(eq(bridalInquiries.id, inq.id));
    await alertStaff("Anticipo de novia con fecha ocupada", `${brideNameOf(inq, client?.fullName ?? "Una novia")} pagó el anticipo para ${fmtDate(inq.weddingDate)} pero su artista ya no está libre ese día. Revisa Novias.`);
    return { status: "date_taken" };
  }

  // she did not take hair (it was optional on the quote): the hairstylists are not booked
  if (!wantsHair && (a.hairId || a.hairHelperIds?.length)) {
    await ex.delete(bridalInquiryArtists).where(and(eq(bridalInquiryArtists.inquiryId, inq.id), eq(bridalInquiryArtists.role, "hair")));
    a.hairId = null;
    a.hairHelperIds = [];
  }
  // artists for socials or hair who are no longer free stay off the wedding; staff pick someone else
  const lost = [...a.socialIds, ...(a.hairId ? [a.hairId] : []), ...(a.hairHelperIds ?? [])].filter((id) => !day.status[id]?.free);
  if (lost.length) {
    await ex.delete(bridalInquiryArtists).where(and(eq(bridalInquiryArtists.inquiryId, inq.id), inArray(bridalInquiryArtists.artistId, lost)));
    await addTask(ex, {
      kind: "reassign_artists", title: `Reasignar artistas en la boda de ${bride} (${fmtDate(inq.weddingDate)}): ${lost.map(name).join(", ")} ya no estaba libre.`,
      link: `/brides/${inq.id}`, ownerType: "inquiry", ownerId: inq.id, dedupeKey: `reassign:${inq.id}:${quoteId}`,
    });
  }
  // hair on the quote but nobody picked yet: the first free hair artist
  if (wantsHair && (!a.hairId || lost.includes(a.hairId))) {
    const hair = pickHairArtist(day, [a.leadId, ...a.socialIds, ...(a.hairHelperIds ?? [])]);
    if (hair) await ex.insert(bridalInquiryArtists).values({ inquiryId: inq.id, artistId: hair, role: "hair", sort: 0 });
  }

  const lead = artists.find((x) => x.id === a.leadId);
  const [booking] = await ex.insert(bridalBookings).values({
    inquiryId: inq.id, quoteId, clientId: inq.clientId, weddingDate: inq.weddingDate, option: tierFor(lead?.level), totalCents: q.totalCents, currency: q.currency,
  }).returning();
  await syncBookingArtists(ex, booking.id);
  const schedule = await ex.update(paymentInstallments).set({ ownerType: "bridal_booking", ownerId: booking.id })
    .where(and(eq(paymentInstallments.ownerType, "quote"), eq(paymentInstallments.ownerId, quoteId))).returning();
  // a deposit that lands after the quote expired (a slow SPEI transfer) brings her payment schedule back
  for (const x of schedule.filter((s) => s.status === "void")) {
    await ex.update(paymentInstallments).set({ status: "open" }).where(eq(paymentInstallments.id, x.id));
    await recomputeInstallment(ex, x.id);
  }
  await completeTasksFor(ex, "inquiry", inq.id, ["deposit_expired"]);
  await ex.update(quotes).set({ status: "accepted", acceptedAt: q.acceptedAt ?? new Date() }).where(eq(quotes.id, quoteId));
  await ex.update(bridalInquiries).set({ stage: "deposit_paid", nextAction: null, lostReason: null }).where(eq(bridalInquiries.id, inq.id));

  await settleOtherInquiries(ex, inq.id, inq.weddingDate);
  return { status: "booked", bookingId: booking.id };
}

/**
 * After a wedding is booked, other open brides on the same date: if her artist is no longer free
 * (or, with "any artist", nobody is), the date is taken for her; if only an artist for socials or
 * hair clashes, staff get a task to pick someone else.
 */
async function settleOtherInquiries(ex: Executor, bookedInquiryId: string, date: string) {
  const others = await ex.select({ i: bridalInquiries, c: brideNameSql }).from(bridalInquiries).leftJoin(clients, eq(clients.id, bridalInquiries.clientId))
    .where(and(eq(bridalInquiries.weddingDate, date), ne(bridalInquiries.id, bookedInquiryId), inArray(bridalInquiries.stage, [...OPEN_STAGES])));
  for (const { i: o, c } of others) {
    const { day, artists } = await bridalDayFor(ex, {
      date: o.weddingDate, destinationId: o.destinationId, readyBy: o.readyByTime?.slice(0, 5) ?? null, extraSocials: o.extraSocials, leadArtistId: o.artistId, excludeInquiryId: o.id,
    });
    const taken = o.artistId ? !day.status[o.artistId]?.free : !day.any.available;
    if (taken) {
      await ex.update(bridalInquiries).set({ stage: "date_taken", nextAction: "Avisar que la fecha se ocupó y ofrecer otra artista", nextActionAt: new Date() }).where(eq(bridalInquiries.id, o.id));
      await addTask(ex, { kind: "date_taken", title: `Avisar a ${c ?? "la novia"} que ${fmtDate(o.weddingDate)} se ocupó`, link: `/brides/${o.id}`, ownerType: "inquiry", ownerId: o.id, dedupeKey: `date_taken:${o.id}` });
      continue;
    }
    const a = await assignmentOf(ex, o);
    const clash = [...a.socialIds, ...(a.hairId ? [a.hairId] : []), ...(a.hairHelperIds ?? [])].filter((id) => !day.status[id]?.free);
    if (clash.length) {
      const names = clash.map((id) => artists.find((x) => x.id === id)?.name ?? "").join(", ");
      await addTask(ex, { kind: "reassign_artists", title: `Reasignar artistas en la cotización de ${c ?? "la novia"} (${fmtDate(o.weddingDate)}): ${names} se apartó en otra boda.`, link: `/brides/${o.id}`, ownerType: "inquiry", ownerId: o.id, dedupeKey: `reassign:${o.id}:${bookedInquiryId}` });
    }
  }
}
