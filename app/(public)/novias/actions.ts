"use server";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { destinations, packages } from "@/db/schema";
import { submitInquiry, InquiryArtistError } from "@/lib/bridal/inquiry";
import { HAIR_FOR, hairGuests, hairRuleFor, hairSocialsAllowed, socialCountAllowed, type HairFor } from "@/lib/availability/bridal";
import { hairRuleOf, socialRule } from "@/lib/bridal/service";
import { normalizeEmail, normalizePhone } from "@/lib/clients/normalize";
import { todayLocal } from "@/lib/time";
import { bridalMaxDate } from "@/lib/booking/window";
import { fmtFor } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import { asLocale } from "@/lib/i18n";
import { fmt, messages } from "@/messages/public";

export type FormState = { error?: string };

export async function submitBridalForm(_prev: FormState, fd: FormData): Promise<FormState> {
  const g = (k: string) => String(fd.get(k) ?? "").trim();
  const language = asLocale(g("lang")); // the language the form was shown in
  const e = messages(language).errors;
  // Spam guards: hidden honeypot field and a minimum time on the page.
  // Never a fake "thank you": a browser or password manager can fill the hidden field for a real bride. She sees
  // the retry message, the form empties the field, and her next try goes through.
  if (g("website")) { console.warn("bridal form: hidden field was filled"); return { error: e.retry }; }
  const t0 = Number(g("t0") || 0);
  if (!t0 || Date.now() - t0 < 3000) return { error: e.retry };
  const s = await getSettings(db);
  const date = g("weddingDate");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date <= todayLocal()) return { error: e.futureDate };
  const maxDate = bridalMaxDate(todayLocal(), s["bridal.max_months_ahead"]);
  if (maxDate && date > maxDate) return { error: fmt(e.bridalNotOpen, { date: fmtFor(maxDate, "long", language) }) };
  if (!g("fullName")) return { error: e.name };
  if (!normalizePhone(g("phone"))) return { error: e.phone };
  if (g("email") ? !normalizeEmail(g("email")) : s["notifications.email_enabled"]) return { error: e.emailQuote };
  if (g("privacy") !== "on") return { error: e.privacy };
  const artist = g("artist");
  if (!/^[0-9a-f-]{36}$/.test(artist) && !(artist === "any" && s["bridal.offer_any_artist"])) return { error: e.chooseArtist };
  const destId = /^[0-9a-f-]{36}$/.test(g("destinationId")) ? g("destinationId") : null;
  const [dest] = destId ? await db.select({ atStudio: destinations.atStudio }).from(destinations).where(eq(destinations.id, destId)) : [];
  // additional socials: the artists she picked and how many each does (none in the studio: booked separately)
  const picks = dest?.atStudio ? [] : [...new Set(fd.keys())]
    .filter((k) => /^social_[0-9a-f-]{36}$/.test(k))
    .map((k) => ({ artistId: k.slice("social_".length), n: Math.round(Number(g(k)) || 0) }))
    .filter((x) => x.n > 0);
  if (picks.some((x) => !socialCountAllowed(x.n, socialRule(s)))) return { error: e.socialsRule };
  const socials = picks.reduce((x, y) => x + y.n, 0);
  if (socials > s["bridal.max_extra_socials"]) return { error: e.socialsRule };
  const hairInterest = (["yes", "unsure", "no"].includes(g("hairInterest")) ? g("hairInterest") : "no") as "yes" | "unsure" | "no";
  const hairFor: HairFor = (HAIR_FOR as string[]).includes(g("hairFor")) ? (g("hairFor") as HairFor) : "both";
  const hairSocials = hairInterest === "no" ? 0 : hairGuests(hairFor, Math.round(Number(g("hairSocials")) || 0));
  const [teamPkg] = await db.select().from(packages).where(and(eq(packages.option, "team"), eq(packages.active, true))).limit(1);
  if (hairSocials > s["bridal.max_extra_socials"] || !hairSocialsAllowed(hairSocials, hairRuleFor(hairRuleOf(s, teamPkg), hairFor))) return { error: e.hairRule };
  // hair for her guests only needs at least one guest
  if (hairInterest !== "no" && hairFor === "guests" && hairSocials < 1) return { error: e.hairGuestsRule };
  try {
    await db.transaction((tx) => submitInquiry(tx, {
      fullName: g("fullName"), phone: g("phone"), instagram: g("instagram"), email: g("email"), weddingDate: date, artistId: artist === "any" ? null : artist,
      destinationId: destId, destinationOther: g("destinationOther"), venue: g("venue"),
      readyByTime: /^\d{2}:\d{2}$/.test(g("readyByTime")) ? g("readyByTime") : null, extraSocials: socials, socials: picks,
      hairInterest, hairFor, hairSocials, howFound: g("howFound"), notes: g("notes"), language,
    }));
  } catch (err) {
    if (err instanceof InquiryArtistError) return { error: e.chooseArtist };
    console.error("bridal form failed", (err as Error).message);
    return { error: e.inquiryFailed };
  }
  redirect("/novias/gracias");
}
