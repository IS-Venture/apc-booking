/**
 * Turning a paid deposit into a confirmed wedding. The wedding date is locked
 * with a transaction-scoped advisory lock, so two deposits for the same date
 * are processed one after the other and the first one wins.
 */
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import type { Executor } from "../db";
import { appointments, bridalBookingArtists, bridalBookings, bridalInquiries, clients, paymentInstallments, quoteLines, quotes } from "@/db/schema";
import { bridalAvailabilityFor, OPEN_STAGES } from "./service";
import { pickBridalArtists } from "../availability/bridal";
import { addTask } from "../tasks";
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

  const [existing] = await ex.select().from(bridalBookings).where(and(eq(bridalBookings.inquiryId, inq.id), ne(bridalBookings.status, "cancelled")));
  if (existing) return { status: "already_booked", bookingId: existing.id };

  const lines = await ex.select().from(quoteLines).where(eq(quoteLines.quoteId, quoteId));
  const wantsHair = lines.some((l) => l.kind === "hair" && (!l.optional || l.selected));
  const ready = inq.readyByTime?.slice(0, 5) ?? null;
  const { avail, window } = await bridalAvailabilityFor(ex, { date: inq.weddingDate, option: inq.option, destinationId: inq.destinationId, readyBy: ready, extraSocials: inq.extraSocials });
  const team = pickBridalArtists(avail, inq.option, wantsHair);
  const [client] = await ex.select().from(clients).where(eq(clients.id, inq.clientId));

  if (!team) {
    await addTask(ex, {
      kind: "deposit_conflict", title: `Pago recibido pero la fecha ${fmtDate(inq.weddingDate)} ya no está disponible: ${client?.fullName ?? "novia"}. Reembolsar o proponer otra opción.`,
      link: `/brides/${inq.id}`, ownerType: "inquiry", ownerId: inq.id, dedupeKey: `deposit_conflict:${quoteId}`,
    });
    await ex.update(bridalInquiries).set({ nextAction: "Fecha ocupada después del pago: decidir reembolso u otra opción", nextActionAt: new Date() }).where(eq(bridalInquiries.id, inq.id));
    await alertStaff("Anticipo de novia con fecha ocupada", `${client?.fullName ?? "Una novia"} pagó el anticipo para ${fmtDate(inq.weddingDate)} pero la fecha ya no tiene lugar para esa opción. Revisa Novias.`);
    return { status: "date_taken" };
  }

  const [booking] = await ex.insert(bridalBookings).values({
    inquiryId: inq.id, quoteId, clientId: inq.clientId, weddingDate: inq.weddingDate, option: inq.option, totalCents: q.totalCents, currency: q.currency,
  }).returning();
  await ex.insert(bridalBookingArtists).values(team.map((t) => ({ bridalBookingId: booking.id, artistId: t.artistId, role: t.role })));
  const venue = [inq.venue, inq.destinationOther].filter(Boolean).join(" · ") || null;
  for (const t of team) {
    await ex.insert(appointments).values({
      clientId: inq.clientId, artistId: t.artistId, startsAt: window.start, endsAt: window.end, blockedUntil: window.end,
      status: "confirmed", location: "on_site", address: venue, source: "bridal", bridalBookingId: booking.id,
      notes: `Boda (${t.role === "lead" ? "principal" : t.role === "hair" ? "peinado" : "maquillaje"}) · ${inq.extraSocials} socials${ready ? ` · lista a las ${ready}` : " · hora por confirmar"}`,
    });
  }
  await ex.update(paymentInstallments).set({ ownerType: "bridal_booking", ownerId: booking.id })
    .where(and(eq(paymentInstallments.ownerType, "quote"), eq(paymentInstallments.ownerId, quoteId)));
  await ex.update(quotes).set({ status: "accepted", acceptedAt: q.acceptedAt ?? new Date() }).where(eq(quotes.id, quoteId));
  await ex.update(bridalInquiries).set({ stage: "deposit_paid", nextAction: null }).where(eq(bridalInquiries.id, inq.id));

  // Other open inquiries for the same date that can no longer be served.
  const others = await ex.select({ i: bridalInquiries, c: clients.fullName }).from(bridalInquiries).leftJoin(clients, eq(clients.id, bridalInquiries.clientId))
    .where(and(eq(bridalInquiries.weddingDate, inq.weddingDate), ne(bridalInquiries.id, inq.id), inArray(bridalInquiries.stage, [...OPEN_STAGES])));
  for (const { i: o, c } of others) {
    const { avail: a2 } = await bridalAvailabilityFor(ex, { date: o.weddingDate, option: o.option, destinationId: o.destinationId, readyBy: o.readyByTime?.slice(0, 5) ?? null, extraSocials: o.extraSocials });
    const free = o.option === "ana_paula" ? a2.ana_paula.available : a2.team.available;
    if (free) continue;
    await ex.update(bridalInquiries).set({ stage: "date_taken", nextAction: "Avisar que la fecha se ocupó y ofrecer otra opción", nextActionAt: new Date() }).where(eq(bridalInquiries.id, o.id));
    await addTask(ex, { kind: "date_taken", title: `Avisar a ${c ?? "la novia"} que ${fmtDate(o.weddingDate)} se ocupó`, link: `/brides/${o.id}`, ownerType: "inquiry", ownerId: o.id, dedupeKey: `date_taken:${o.id}` });
  }
  return { status: "booked", bookingId: booking.id };
}
