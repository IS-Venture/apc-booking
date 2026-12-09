/** Public bridal form → client + inquiry + draft quote + notifications. Service connection. */
import { and, eq, inArray } from "drizzle-orm";
import type { Executor } from "../db";
import { bridalInquiries, packages, type Option } from "@/db/schema";
import { findOrCreateClient } from "../clients/match";
import { generateQuote, OPEN_STAGES } from "./service";
import { alertStaff } from "../notifications/email";
import { notifyClient } from "../notifications/notify";
import { addTask } from "../tasks";
import { fmtDate, fmtFor } from "../format";
import { asLocale, type Locale } from "../i18n";

export type InquiryForm = {
  fullName: string; phone: string; instagram?: string; email?: string; weddingDate: string; option: Option;
  destinationId?: string | null; destinationOther?: string | null; venue?: string | null; readyByTime?: string | null;
  extraSocials: number; hairInterest: "yes" | "unsure" | "no"; howFound?: string | null; notes?: string | null; answers?: Record<string, unknown>;
  language?: Locale;
};

export async function submitInquiry(ex: Executor, f: InquiryForm) {
  const client = await findOrCreateClient(ex, { fullName: f.fullName, phone: f.phone, instagram: f.instagram, email: f.email, source: "bridal_form", language: f.language });
  // same bride, same date, still open → update instead of duplicating
  const [existing] = await ex.select().from(bridalInquiries).where(and(eq(bridalInquiries.clientId, client.id), eq(bridalInquiries.weddingDate, f.weddingDate), inArray(bridalInquiries.stage, [...OPEN_STAGES])));
  const values = {
    clientId: client.id, weddingDate: f.weddingDate, option: f.option, destinationId: f.destinationId || null, destinationOther: f.destinationOther || null,
    venue: f.venue || null, readyByTime: f.readyByTime || null, extraSocials: f.extraSocials, hairInterest: f.hairInterest, howFound: f.howFound || null,
    travelNotes: f.notes || null, answers: f.answers ?? {},
  };
  const [inq] = existing
    ? await ex.update(bridalInquiries).set(values).where(eq(bridalInquiries.id, existing.id)).returning()
    : await ex.insert(bridalInquiries).values(values).returning();
  const [pkg] = await ex.select({ id: packages.id }).from(packages).where(and(eq(packages.option, f.option), eq(packages.active, true))).limit(1);
  if (pkg) await generateQuote(ex, inq.id, null);
  const lang = asLocale(client.language);
  await addTask(ex, { kind: "new_inquiry", title: `Nueva novia: ${client.fullName} (${fmtDate(f.weddingDate)}). Revisa y envía la cotización.`, link: `/brides/${inq.id}`, ownerType: "inquiry", ownerId: inq.id, dedupeKey: `new_inquiry:${inq.id}:${inq.updatedAt.getTime()}` });
  await notifyClient(ex, "inquiry_received", client, { name: client.fullName.split(" ")[0], wedding_date: fmtFor(f.weddingDate, "short", lang) }, lang);
  await alertStaff("Nueva solicitud de novia", `${client.fullName} · ${fmtDate(f.weddingDate)} · ${f.option === "ana_paula" ? "Ana Paula" : "Equipo"} · ${f.extraSocials} socials.`);
  return { inquiry: inq, client, updated: !!existing };
}
