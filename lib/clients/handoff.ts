/**
 * Instagram → WhatsApp handoff. The studio sends a wa.me link to the studio's number with a
 * pre-filled text carrying the client's code ("… Ref K7Q2MX"); when she sends it, the new
 * WhatsApp chat is joined to her existing record. Pure functions.
 */
import { normalizePhone } from "./normalize";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I: easy to read back

export function newHandoffCode(random: () => number = Math.random): string {
  return Array.from({ length: 6 }, () => ALPHABET[Math.floor(random() * ALPHABET.length)]).join("");
}

/** The code in a message ("Ref K7Q2MX", "ref: k7q2mx"), uppercase, or null. */
export function findHandoffCode(text: string | null | undefined): string | null {
  const m = text?.match(/\bref[\s:#.-]*([a-hj-np-z2-9]{6})\b/i);
  return m ? m[1].toUpperCase() : null;
}

/** The text she sends on WhatsApp. Keep "Ref" + code: that is what links the chats. */
export function handoffWhatsappText(code: string, handle: string | null, locale: "es" | "en"): string {
  const ig = handle ? ` (@${handle.replace(/^@/, "")})` : "";
  return locale === "en" ? `Hi! I'm coming from Instagram${ig}. Ref ${code}` : `¡Hola! Vengo de Instagram${ig}. Ref ${code}`;
}

/**
 * A phone number a client typed in a chat ("mi cel es 33 1234 5678"), as E.164, or null.
 * Only 10 to 13 digits, so dates, prices and order numbers are not mistaken for phones.
 */
export function extractPhone(text: string | null | undefined): string | null {
  for (const m of text?.matchAll(/\+?\d[\d\s().-]{8,18}\d/g) ?? []) {
    const digits = m[0].replace(/\D/g, "");
    if (digits.length < 10 || digits.length > 13) continue;
    const phone = normalizePhone(m[0]);
    if (phone) return phone;
  }
  return null;
}
