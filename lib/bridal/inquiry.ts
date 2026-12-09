/** Public bridal form → client + inquiry + draft quote + notifications. Service connection. */
import { and, eq, inArray } from "drizzle-orm";
import type { Executor } from "../db";
import { bridalInquiries } from "@/db/schema";
import { findOrCreateClient } from "../clients/match";
import { generateQuote, inquiryDay, loadBridalArtists, OPEN_STAGES, fitAssignment } from "./service";
import { tierFor } from "../pricing/quote";
import { getSettings } from "../settings";
import { alertStaff } from "../notifications/email";
import { notifyClient } from "../notifications/notify";
import { addTask } from "../tasks";
import { fmtDate, fmtFor } from "../format";
import { asLocale, type Locale } from "../i18n";

export type InquiryForm = {
  fullName: string; phone: string; instagram?: string; email?: string; weddingDate: string;
  /** the artist she chose; null = "any artist of the team" (staff assign one) */
  artistId: string | null;
  destinationId?: string | null; destinationOther?: string | null; venue?: string | null; readyByTime?: string | null;
  extraSocials: number; hairInterest: "yes" | "unsure" | "no"; howFound?: string | null; notes?: string | null; answers?: Record<string, unknown>;
  language?: Locale;
};

export class InquiryArtistError extends Error {}

export async function submitInquiry(ex: Executor, f: InquiryForm) {
  const artist = f.artistId ? (await loadBridalArtists(ex)).find((a) => a.id === f.artistId && a.active && a.bridal?.offered && a.skills.includes("makeup")) : null;
  if (f.artistId && !artist) throw new InquiryArtistError("artist not offered");
  const client = await findOrCreateClient(ex, { fullName: f.fullName, phone: f.phone, instagram: f.instagram, email: f.email, source: "bridal_form", language: f.language });
  // same bride, same date, still open → update instead of duplicating
  const [existing] = await ex.select().from(bridalInquiries).where(and(eq(bridalInquiries.clientId, client.id), eq(bridalInquiries.weddingDate, f.weddingDate), inArray(bridalInquiries.stage, [...OPEN_STAGES])));
  const values = {
    clientId: client.id, weddingDate: f.weddingDate, option: tierFor(artist?.level), artistId: artist?.id ?? null, requestedArtistId: artist?.id ?? null,
    destinationId: f.destinationId || null, destinationOther: f.destinationOther || null,
    venue: f.venue || null, readyByTime: f.readyByTime || null, extraSocials: f.extraSocials, hairInterest: f.hairInterest, howFound: f.howFound || null,
    travelNotes: f.notes || null, answers: f.answers ?? {},
  };
  const [inq] = existing
    ? await ex.update(bridalInquiries).set(values).where(eq(bridalInquiries.id, existing.id)).returning()
    : await ex.insert(bridalInquiries).values(values).returning();
  const s = await getSettings(ex);
  // an updated inquiry may need fewer artists; hair wanted → the first free hair artist, so the quote can name her
  await fitAssignment(ex, inq, s);
  // the quote is drafted at once when her artist is chosen and free and nobody else needs picking;
  // otherwise staff assign the artists first (an "any artist" bride, additional socials)
  const ready = (await inquiryDay(ex, inq, s)).issues.length === 0;
  if (ready) await generateQuote(ex, inq.id, null);
  const lang = asLocale(client.language);
  const date = fmtDate(f.weddingDate);
  await addTask(ex, {
    kind: "new_inquiry", title: ready ? `Nueva novia: ${client.fullName} (${date}). Revisa y envía la cotización.` : `Nueva novia: ${client.fullName} (${date}). Asigna las artistas y genera la cotización.`,
    link: `/brides/${inq.id}`, ownerType: "inquiry", ownerId: inq.id, dedupeKey: `new_inquiry:${inq.id}:${inq.updatedAt.getTime()}`,
  });
  await notifyClient(ex, "inquiry_received", client, { name: client.fullName.split(" ")[0], wedding_date: fmtFor(f.weddingDate, "short", lang) }, lang);
  await alertStaff("Nueva solicitud de novia", `${client.fullName} · ${date} · ${artist?.name ?? "Cualquier artista"} · ${f.extraSocials} socials adicionales.`);
  return { inquiry: inq, client, updated: !!existing };
}
