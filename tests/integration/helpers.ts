import { eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { artists, services, staffUsers } from "@/db/schema";

export async function artistId(name: string) {
  const [a] = await db.select().from(artists).where(eq(artists.name, name));
  if (!a) throw new Error(`artist ${name} missing`);
  return a.id;
}
export async function serviceId(name: string) {
  const [s] = await db.select().from(services).where(eq(services.nameEs, name));
  if (!s) throw new Error(`service ${name} missing`);
  return s.id;
}
export async function staffId(email: string) {
  const [s] = await db.select().from(staffUsers).where(sql`lower(${staffUsers.email}) = ${email}`);
  if (!s) throw new Error(`staff ${email} missing`);
  return s.id;
}
/** A date N days ahead, as YYYY-MM-DD (UTC is fine for test fixtures). */
export function daysAhead(n: number) {
  const d = new Date(Date.now() + n * 86_400_000);
  return d.toISOString().slice(0, 10);
}
let seq = 0;
export const uniq = (p = "t") => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;
/**
 * A date (YYYY-MM-DD) with the given weekday (0=Sun), at least minDays ahead. minDays is rounded up to
 * whole weeks, so whether two calls give the same day never depends on when the tests run: 22-28 always
 * share a day, 28 and 29 never do. (All test files book in one database.)
 */
export function nextWeekday(weekday: number, minDays = 3) {
  const d = new Date(Date.now() + Math.ceil(minDays / 7) * 7 * 86_400_000);
  while (d.getUTCDay() !== weekday) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
