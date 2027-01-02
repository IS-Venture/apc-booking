/** Public bridal form → client + inquiry + draft quote + notifications. Service connection. */
import { and, eq, inArray } from "drizzle-orm";
import type { Executor } from "../db";
import { bridalInquiries, bridalInquiryArtists } from "@/db/schema";
import { findOrCreateClient } from "../clients/match";
import { brideNameOf } from "./bride-name";
import { sameName } from "../clients/normalize";
import { generateQuote, inquiryDay, loadBridalArtists, OPEN_STAGES, fitAssignment } from "./service";
import { hairGuests, isAnaPaula, type HairFor } from "../availability/bridal";
import { tierFor } from "../pricing/quote";
import { getSettings } from "../settings";
import { alertStaff } from "../notifications/email";
import { noticeLocale, notifyClient } from "../notifications/notify";
import { addTask } from "../tasks";
import { fmtDate, fmtFor } from "../format";
import { asLocale, type Locale } from "../i18n";

export type InquiryForm = {
  fullName: string; phone: string; instagram?: string; email?: string; weddingDate: string;
  /** the artist she chose; null = "any artist of the team" (staff assign one) */
  artistId: string | null;
  destinationId?: string | null; destinationOther?: string | null; venue?: string | null; readyByTime?: string | null;
  extraSocials: number;
  /** the artists she chose for the additional socials and how many each does (they add up to extraSocials) */
  socials?: { artistId: string; n: number }[];
  hairInterest: "yes" | "unsure" | "no";
  /** guests who want hair besides her */
  hairSocials?: number;
  /** whose hair: hers and her guests' (default), only hers, only her guests' */
  hairFor?: HairFor;
  howFound?: string | null; notes?: string | null; answers?: Record<string, unknown>;
  language?: Locale;
};

export class InquiryArtistError extends Error {}

export async function submitInquiry(ex: Executor, f: InquiryForm) {
  const all = await loadBridalArtists(ex);
  const artist = f.artistId ? all.find((a) => a.id === f.artistId && a.active && a.bridal?.offered && a.skills.includes("makeup")) : null;
  if (f.artistId && !artist) throw new InquiryArtistError("artist not offered");
  // additional socials only by active makeup artists other than Ana Paula and her own artist
  const picks = (f.socials ?? []).filter((x) => x.n > 0);
  for (const x of picks) {
    const a = all.find((y) => y.id === x.artistId);
    if (!a || !a.active || !a.skills.includes("makeup") || isAnaPaula(a) || a.id === artist?.id) throw new InquiryArtistError("social artist not offered");
  }
  const extraSocials = f.socials ? picks.reduce((x, y) => x + y.n, 0) : f.extraSocials;
  const client = await findOrCreateClient(ex, { fullName: f.fullName, phone: f.phone, instagram: f.instagram, email: f.email, source: "bridal_form", language: f.language });
  // her contact details can belong to another client (two brides sharing a phone): keep the name she typed
  const formName = sameName(client.fullName, f.fullName) ? null : f.fullName.trim();
  const bride = formName ?? client.fullName;
  // same bride, same date, still open → update instead of duplicating; another bride gets her own inquiry
  const open = await ex.select().from(bridalInquiries).where(and(eq(bridalInquiries.clientId, client.id), eq(bridalInquiries.weddingDate, f.weddingDate), inArray(bridalInquiries.stage, [...OPEN_STAGES])));
  const existing = open.find((i) => sameName(brideNameOf(i, client.fullName), f.fullName));
  // she asked again: back to "Nueva solicitud", unless she already accepted a quote (then staff get a next step)
  const again = !existing ? {} : existing.stage === "accepted"
    ? { nextAction: "Pidió otra cotización: revisa los cambios", nextActionAt: new Date() }
    : { stage: "new_inquiry" as const, nextAction: null, nextActionAt: null };
  const values = {
    clientId: client.id, weddingDate: f.weddingDate, option: tierFor(artist?.level), artistId: artist?.id ?? null, requestedArtistId: artist?.id ?? null,
    destinationId: f.destinationId || null, destinationOther: f.destinationOther || null,
    venue: f.venue || null, readyByTime: f.readyByTime || null, extraSocials, hairInterest: f.hairInterest, hairFor: f.hairFor ?? "both", hairSocials: f.hairInterest === "no" ? 0 : hairGuests(f.hairFor ?? "both", f.hairSocials ?? 0), howFound: f.howFound || null,
    travelNotes: f.notes || null, answers: { ...f.answers, ...(formName ? { formName } : {}) },
  };
  const [inq] = existing
    ? await ex.update(bridalInquiries).set({ ...values, ...again }).where(eq(bridalInquiries.id, existing.id)).returning()
    : await ex.insert(bridalInquiries).values(values).returning();
  const s = await getSettings(ex);
  if (f.socials) {
    // the artists she chose for the additional socials (an updated inquiry replaces her earlier choice)
    await ex.delete(bridalInquiryArtists).where(and(eq(bridalInquiryArtists.inquiryId, inq.id), eq(bridalInquiryArtists.role, "makeup")));
    if (picks.length) await ex.insert(bridalInquiryArtists).values(picks.map((x, sort) => ({ inquiryId: inq.id, artistId: x.artistId, role: "makeup" as const, sort, socials: x.n })));
  }
  // hair wanted → the first free hairstylists, so the quote can name them
  await fitAssignment(ex, inq, s);
  // the quote is drafted at once when her artist is chosen and free and nobody else needs picking;
  // otherwise staff assign the artists first (an "any artist" bride, additional socials)
  const ready = (await inquiryDay(ex, inq, s)).issues.length === 0;
  if (ready) await generateQuote(ex, inq.id, null);
  const lang = await noticeLocale(ex, "inquiry_received", asLocale(client.language));
  const date = fmtDate(f.weddingDate);
  await addTask(ex, {
    kind: "new_inquiry", title: ready ? `Nueva novia: ${bride} (${date}). Revisa y envía la cotización.` : `Nueva novia: ${bride} (${date}). Asigna las artistas y genera la cotización.`,
    link: `/brides/${inq.id}`, ownerType: "inquiry", ownerId: inq.id, dedupeKey: `new_inquiry:${inq.id}:${inq.updatedAt.getTime()}`,
  });
  await notifyClient(ex, "inquiry_received", client, { name: bride.split(" ")[0], wedding_date: fmtFor(f.weddingDate, "short", lang) }, lang);
  await alertStaff("Nueva solicitud de novia", `${bride} · ${date} · ${artist?.name ?? "Cualquier artista"} · ${extraSocials} sociales adicionales.`);
  return { inquiry: inq, client, updated: !!existing };
}
