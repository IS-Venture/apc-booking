/** Phone and Instagram handle normalization used for client matching. */

/**
 * Normalize to E.164. Mexican numbers are the default:
 *  "33 1234 5678" → +523312345678, "+52 1 33 1234 5678" (old mobile prefix) → +523312345678.
 */
export function normalizePhone(raw: string | null | undefined, defaultCountry = "52"): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  let digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;
  const hadPlus = trimmed.startsWith("+");
  if (!hadPlus && digits.startsWith("00")) digits = digits.slice(2);
  else if (!hadPlus && digits.length === 10) digits = defaultCountry + digits;
  // Mexico: drop the legacy "1" mobile prefix after the country code
  if (digits.startsWith("521") && digits.length === 13) digits = "52" + digits.slice(3);
  if (digits.length < 8 || digits.length > 15) return null;
  return `+${digits}`;
}

export function normalizeHandle(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let h = raw.trim().toLowerCase();
  h = h.replace(/^https?:\/\/(www\.)?instagram\.com\//, "").replace(/[/?#].*$/, "").replace(/^@/, "");
  if (!/^[a-z0-9._]{1,30}$/.test(h)) return null;
  return h;
}

export function normalizeEmail(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const e = raw.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}
