/**
 * Rate limiting for sign-in, kept in Postgres so it works across serverless instances.
 * Keys are sha256 hashes of the email or the IP address, never the values themselves.
 */
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import type { Executor } from "../db";
import { authAttempts } from "@/db/schema";

export type AttemptKind = "password" | "link" | "reset";

/** Window and limits per kind. Password: failed attempts only. Link and reset: every request (each sends an email). */
export const LIMITS: Record<AttemptKind, { windowMin: number; perEmail: number; perIp: number }> = {
  password: { windowMin: 15, perEmail: 5, perIp: 20 },
  link: { windowMin: 15, perEmail: 5, perIp: 20 },
  reset: { windowMin: 15, perEmail: 3, perIp: 10 },
};

export function attemptKey(kind: "email" | "ip", value: string): string {
  return createHash("sha256").update(`${kind}:${value.trim().toLowerCase()}`).digest("hex");
}

/** True when the email or the IP already used up its attempts in the window. */
export async function isLimited(ex: Executor, kind: AttemptKind, p: { email: string; ip: string | null }, now = new Date()): Promise<boolean> {
  const lim = LIMITS[kind];
  const since = new Date(+now - lim.windowMin * 60_000);
  const countFor = async (key: string) => {
    const [r] = await ex.select({ n: sql<number>`count(*)::int` }).from(authAttempts)
      .where(and(eq(authAttempts.kind, kind), eq(authAttempts.key, key), gt(authAttempts.createdAt, since), kind === "password" ? eq(authAttempts.ok, false) : undefined));
    return r?.n ?? 0;
  };
  if ((await countFor(attemptKey("email", p.email))) >= lim.perEmail) return true;
  if (p.ip && (await countFor(attemptKey("ip", p.ip))) >= lim.perIp) return true;
  return false;
}

/** Records an attempt for the email and the IP, and drops rows older than a day. */
export async function recordAttempt(ex: Executor, kind: AttemptKind, p: { email: string; ip: string | null; ok: boolean }, now = new Date()) {
  const rows = [{ kind, key: attemptKey("email", p.email), ok: p.ok, createdAt: now }];
  if (p.ip) rows.push({ kind, key: attemptKey("ip", p.ip), ok: p.ok, createdAt: now });
  await ex.insert(authAttempts).values(rows);
  await ex.delete(authAttempts).where(lt(authAttempts.createdAt, new Date(+now - 86_400_000)));
}

/** A successful password sign-in clears the failed attempts of that email. */
export async function clearFailures(ex: Executor, email: string) {
  await ex.delete(authAttempts).where(and(eq(authAttempts.kind, "password"), eq(authAttempts.key, attemptKey("email", email)), eq(authAttempts.ok, false)));
}
