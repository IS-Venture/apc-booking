"use server";
import { and, asc, desc, eq, ilike, notInArray, or } from "drizzle-orm";
import { brideNameSql } from "@/lib/bridal/bride-name";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { bridalInquiries, clients } from "@/db/schema";
import { clientMatches, searchAppointments } from "@/lib/calendar";

export type SearchHit =
  | { kind: "appt"; id: string; href: string; name: string; at: string; status: string; service: string | null; serviceEn: string | null; bridal: boolean; upcoming: boolean }
  | { kind: "bride"; id: string; href: string; name: string; weddingDate: string; stage: string; nextAction: string | null; nextActionAt: string | null }
  | { kind: "client"; id: string; href: string; name: string; phone: string | null; instagram: string | null };

/**
 * ⌘K search over clients, their appointments and brides, with the staff member's own access (RLS and permissions).
 * `next` is the thing to do first: her next appointment, else the bride's next step, else the client.
 */
export async function quickSearch(q: string): Promise<{ next: SearchHit | null; hits: SearchHit[] }> {
  const staff = await requireStaff();
  const text = q.trim().slice(0, 80);
  if (text.length < 2) return { next: null, hits: [] };
  const now = new Date();
  const hits = await asStaff(staff.id, async (tx) => {
    const out: SearchHit[] = [];
    if (can(staff, "calendar.view") || can(staff, "calendar.own")) {
      const own = !can(staff, "calendar.view") ? [staff.artistId ?? "00000000-0000-0000-0000-000000000000"] : undefined;
      for (const a of await searchAppointments(tx, text, { artistIds: own, limit: 5, now }))
        out.push({ kind: "appt", id: a.id, href: `/calendar/${a.id}`, name: a.clientName, at: a.startsAt.toISOString(), status: a.status, service: a.serviceName, serviceEn: a.serviceNameEn, bridal: a.bridal, upcoming: +a.startsAt >= +now && a.status !== "cancelled" });
    }
    if (can(staff, "brides")) {
      const rows = await tx.select({ i: bridalInquiries, name: brideNameSql }).from(bridalInquiries).innerJoin(clients, eq(clients.id, bridalInquiries.clientId))
        .where(and(or(clientMatches(text), ilike(brideNameSql, `%${text.replace(/[\\%_]/g, (m) => `\\${m}`)}%`)), notInArray(bridalInquiries.stage, ["lost", "wedding_done"]))).orderBy(asc(bridalInquiries.weddingDate)).limit(5);
      for (const { i, name } of rows)
        out.push({ kind: "bride", id: i.id, href: `/brides/${i.id}`, name, weddingDate: i.weddingDate, stage: i.stage, nextAction: i.nextAction, nextActionAt: i.nextActionAt?.toISOString() ?? null });
    }
    if (can(staff, "clients")) {
      const rows = await tx.select({ id: clients.id, name: clients.fullName, phone: clients.phoneE164, instagram: clients.instagramHandle }).from(clients)
        .where(clientMatches(text)).orderBy(desc(clients.updatedAt)).limit(6);
      for (const c of rows) out.push({ kind: "client", id: c.id, href: `/clients/${c.id}`, name: c.name, phone: c.phone, instagram: c.instagram });
    }
    return out;
  });
  const next = hits.find((h) => h.kind === "appt" && h.upcoming) ?? hits.find((h) => h.kind === "bride" && h.nextAction) ?? null;
  return { next, hits: hits.filter((h) => h !== next) };
}
