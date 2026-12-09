import { fromZonedTime, formatInTimeZone, toZonedTime } from "date-fns-tz";

/** Studio time zone. All storage is UTC; everything shown to people uses this zone. */
export const TZ = process.env.STUDIO_TIMEZONE || "America/Mexico_City";

/** 'YYYY-MM-DD' + 'HH:MM[:SS]' in the studio zone → UTC Date. Accepts '24:00' as next midnight. */
export function zonedDateTime(date: string, time: string, tz = TZ): Date {
  const [h, m = "0", s = "0"] = time.split(":");
  if (Number(h) >= 24) return fromZonedTime(`${addDays(date, 1)}T00:00:00`, tz);
  return fromZonedTime(`${date}T${h.padStart(2, "0")}:${m.padStart(2, "0")}:${s.padStart(2, "0")}`, tz);
}

/** Calendar arithmetic on 'YYYY-MM-DD' strings (no time zone involved). */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1, 12));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0, 12)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

/** Weekday (0 = Sunday) of a 'YYYY-MM-DD' date. */
export function weekdayOf(date: string): number {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}

/** Local studio date ('YYYY-MM-DD') of an instant. */
export function localDate(d: Date, tz = TZ): string {
  return formatInTimeZone(d, tz, "yyyy-MM-dd");
}

/** Local studio time ('HH:mm') of an instant. */
export function localTime(d: Date, tz = TZ): string {
  return formatInTimeZone(d, tz, "HH:mm");
}

export function todayLocal(now = new Date(), tz = TZ): string {
  return localDate(now, tz);
}

export function formatLocal(d: Date | string | null | undefined, pattern = "d MMM yyyy, HH:mm", tz = TZ): string {
  if (!d) return "";
  return formatInTimeZone(typeof d === "string" ? new Date(d) : d, tz, pattern, { locale: undefined });
}

export function dayBounds(date: string, tz = TZ): { start: Date; end: Date } {
  return { start: zonedDateTime(date, "00:00", tz), end: zonedDateTime(addDays(date, 1), "00:00", tz) };
}

/** 'HH:MM[:SS]' → minutes after midnight. */
export function timeToMinutes(t: string): number {
  const [h, m = "0"] = t.split(":");
  return Number(h) * 60 + Number(m);
}

export function minutesToTime(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function diffDays(a: string, b: string): number {
  return Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000);
}

export { toZonedTime };
