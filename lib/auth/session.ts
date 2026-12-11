import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { db } from "../db";
import { authTokens, staffUsers, type Role } from "@/db/schema";
import { can, effectivePermissions, type Permission } from "./permissions";

export const SESSION_COOKIE = "apc_session";
const SESSION_DAYS = 30;
const LINK_MINUTES = 20;

function secret() {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) throw new Error("AUTH_SECRET must be set (at least 32 characters)");
  return new TextEncoder().encode(s);
}

export type Staff = { id: string; name: string; email: string; role: Role; artistId: string | null; language: "es" | "en"; permissions: Permission[] };

export function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

/** Creates a single-use login token for an active staff email. Returns null for unknown emails. */
export async function createLoginToken(email: string): Promise<string | null> {
  const [user] = await db.select().from(staffUsers)
    .where(and(sql`lower(${staffUsers.email}) = ${email.trim().toLowerCase()}`, eq(staffUsers.active, true)));
  if (!user) return null;
  const token = randomBytes(32).toString("base64url");
  await db.insert(authTokens).values({
    email: user.email,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + LINK_MINUTES * 60_000),
  });
  return token;
}

export async function consumeLoginToken(token: string): Promise<Staff | null> {
  const [row] = await db.update(authTokens).set({ usedAt: new Date() })
    .where(and(eq(authTokens.tokenHash, hashToken(token)), isNull(authTokens.usedAt), gt(authTokens.expiresAt, new Date())))
    .returning();
  if (!row) return null;
  return loginByEmail(row.email);
}

export async function loginByEmail(email: string): Promise<Staff | null> {
  const [user] = await db.update(staffUsers).set({ lastLoginAt: new Date() })
    .where(and(sql`lower(${staffUsers.email}) = ${email.toLowerCase()}`, eq(staffUsers.active, true)))
    .returning();
  if (!user) return null;
  const jwt = await new SignJWT({ sub: user.id }).setProtectedHeader({ alg: "HS256" })
    .setIssuedAt().setExpirationTime(`${SESSION_DAYS}d`).sign(secret());
  (await cookies()).set(SESSION_COOKIE, jwt, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 86_400,
  });
  return toStaff(user);
}

function toStaff(u: typeof staffUsers.$inferSelect): Staff {
  return { id: u.id, name: u.name, email: u.email, role: u.role, artistId: u.artistId, language: u.language === "en" ? "en" : "es", permissions: effectivePermissions(u.role, u.permissions) };
}

export async function getStaff(): Promise<Staff | null> {
  const c = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!c) return null;
  try {
    const { payload } = await jwtVerify(c, secret());
    if (!payload.sub) return null;
    const [user] = await db.select().from(staffUsers).where(and(eq(staffUsers.id, payload.sub), eq(staffUsers.active, true)));
    return user ? toStaff(user) : null;
  } catch {
    return null;
  }
}

/** For pages and server actions: redirects to /login, or to a 403 page without the permission. */
export async function requireStaff(perm?: Permission): Promise<Staff> {
  const s = await getStaff();
  if (!s) redirect("/login");
  if (perm && !can(s, perm)) redirect("/forbidden");
  return s;
}

export async function logout() {
  (await cookies()).delete(SESSION_COOKIE);
}
