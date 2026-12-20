import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { db } from "../db";
import { authTokens, staffPasswords, staffUsers, type Role, type StaffTheme } from "@/db/schema";
import { can, effectivePermissions, type Permission } from "./permissions";
import { dummyHash, hashPassword, verifyPassword } from "./password";
import { clearFailures, isLimited, recordAttempt } from "./rate-limit";

export const SESSION_COOKIE = "apc_session";
const SESSION_DAYS = 30;
const LINK_MINUTES = 20;

function secret() {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) throw new Error("AUTH_SECRET must be set (at least 32 characters)");
  return new TextEncoder().encode(s);
}

export type Staff = { id: string; name: string; email: string; role: Role; artistId: string | null; language: "es" | "en"; theme: StaffTheme; permissions: Permission[] };

export function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

type TokenPurpose = "login" | "password_reset";

/** Creates a single-use token (sign-in link or password reset) for an active staff email. Returns null for unknown emails. */
export async function createLoginToken(email: string, purpose: TokenPurpose = "login"): Promise<{ token: string; name: string; language: "es" | "en" } | null> {
  const [user] = await db.select().from(staffUsers)
    .where(and(sql`lower(${staffUsers.email}) = ${email.trim().toLowerCase()}`, eq(staffUsers.active, true)));
  if (!user) return null;
  const token = randomBytes(32).toString("base64url");
  await db.insert(authTokens).values({
    email: user.email,
    tokenHash: hashToken(token),
    purpose,
    expiresAt: new Date(Date.now() + LINK_MINUTES * 60_000),
  });
  return { token, name: user.name, language: user.language === "en" ? "en" : "es" };
}

/** Uses up a token. A sign-in token signs the person in; a reset token only returns the email it belongs to. */
async function consumeToken(token: string, purpose: TokenPurpose): Promise<string | null> {
  const [row] = await db.update(authTokens).set({ usedAt: new Date() })
    .where(and(eq(authTokens.tokenHash, hashToken(token)), eq(authTokens.purpose, purpose), isNull(authTokens.usedAt), gt(authTokens.expiresAt, new Date())))
    .returning();
  return row?.email ?? null;
}

export async function consumeLoginToken(token: string): Promise<Staff | null> {
  const email = await consumeToken(token, "login");
  return email ? loginByEmail(email) : null;
}

/** True while a reset token is unused and not expired (the reset page shows the form only then). */
export async function resetTokenValid(token: string): Promise<boolean> {
  if (!token) return false;
  const [row] = await db.select({ id: authTokens.id }).from(authTokens)
    .where(and(eq(authTokens.tokenHash, hashToken(token)), eq(authTokens.purpose, "password_reset"), isNull(authTokens.usedAt), gt(authTokens.expiresAt, new Date())));
  return !!row;
}

/** Sets the new password from a reset link, signs out every other session, and signs the person in. */
export async function resetPasswordWithToken(token: string, password: string): Promise<Staff | null> {
  const email = await consumeToken(token, "password_reset");
  if (!email) return null;
  const [user] = await db.select().from(staffUsers).where(and(sql`lower(${staffUsers.email}) = ${email.toLowerCase()}`, eq(staffUsers.active, true)));
  if (!user) return null;
  await storePassword(user.id, password);
  return loginByEmail(user.email);
}

/** Saves a new password hash and bumps the session version, so other devices are signed out. */
export async function storePassword(staffId: string, password: string) {
  const passwordHash = await hashPassword(password);
  await db.transaction(async (tx) => {
    await tx.insert(staffPasswords).values({ staffUserId: staffId, passwordHash })
      .onConflictDoUpdate({ target: staffPasswords.staffUserId, set: { passwordHash, updatedAt: new Date() } });
    await tx.update(staffUsers).set({ sessionVersion: sql`${staffUsers.sessionVersion} + 1` }).where(eq(staffUsers.id, staffId));
  });
}

export async function removePassword(staffId: string) {
  await db.delete(staffPasswords).where(eq(staffPasswords.staffUserId, staffId));
}

export async function hasPassword(staffId: string): Promise<boolean> {
  const [row] = await db.select({ id: staffPasswords.staffUserId }).from(staffPasswords).where(eq(staffPasswords.staffUserId, staffId));
  return !!row;
}

/** Checks the current password of a signed-in staff member (when changing it). */
export async function checkPassword(staffId: string, password: string): Promise<boolean> {
  const [row] = await db.select().from(staffPasswords).where(eq(staffPasswords.staffUserId, staffId));
  return row ? verifyPassword(password, row.passwordHash) : false;
}

export type PasswordLogin = { ok: true; staff: Staff } | { ok: false; reason: "invalid" | "limited" };

/**
 * Email + password sign-in. Unknown emails, inactive users and users without a password all get the
 * same answer and take the same time. Failed attempts are limited per email and per IP address.
 */
export async function loginWithPassword(email: string, password: string, ip: string | null): Promise<PasswordLogin> {
  const norm = email.trim().toLowerCase();
  if (await isLimited(db, "password", { email: norm, ip })) return { ok: false, reason: "limited" };
  const [row] = await db.select({ id: staffUsers.id, email: staffUsers.email, hash: staffPasswords.passwordHash }).from(staffUsers)
    .leftJoin(staffPasswords, eq(staffPasswords.staffUserId, staffUsers.id))
    .where(and(sql`lower(${staffUsers.email}) = ${norm}`, eq(staffUsers.active, true)));
  const ok = await verifyPassword(password, row?.hash ?? (await dummyHash())) && !!row?.hash;
  await recordAttempt(db, "password", { email: norm, ip, ok });
  if (!ok || !row) return { ok: false, reason: "invalid" };
  await clearFailures(db, norm);
  const staff = await loginByEmail(row.email);
  return staff ? { ok: true, staff } : { ok: false, reason: "invalid" };
}

/** The client's IP address as the hosting proxy reports it (Vercel sets x-forwarded-for / x-real-ip). */
export async function clientIp(): Promise<string | null> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
}

export async function loginByEmail(email: string): Promise<Staff | null> {
  const [user] = await db.update(staffUsers).set({ lastLoginAt: new Date() })
    .where(and(sql`lower(${staffUsers.email}) = ${email.toLowerCase()}`, eq(staffUsers.active, true)))
    .returning();
  if (!user) return null;
  await setSessionCookie(user.id, user.sessionVersion);
  return toStaff(user);
}

/** Issues the session cookie again after the session version changed (own password change). */
export async function refreshSession(staffId: string) {
  const [user] = await db.select().from(staffUsers).where(and(eq(staffUsers.id, staffId), eq(staffUsers.active, true)));
  if (user) await setSessionCookie(user.id, user.sessionVersion);
}

async function setSessionCookie(id: string, sessionVersion: number) {
  const jwt = await new SignJWT({ sub: id, sv: sessionVersion }).setProtectedHeader({ alg: "HS256" })
    .setIssuedAt().setExpirationTime(`${SESSION_DAYS}d`).sign(secret());
  (await cookies()).set(SESSION_COOKIE, jwt, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 86_400,
  });
}

function toStaff(u: typeof staffUsers.$inferSelect): Staff {
  return { id: u.id, name: u.name, email: u.email, role: u.role, artistId: u.artistId, language: u.language === "en" ? "en" : "es", theme: u.theme === "light" || u.theme === "dark" ? u.theme : "system", permissions: effectivePermissions(u.role, u.permissions) };
}

export async function getStaff(): Promise<Staff | null> {
  const c = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!c) return null;
  try {
    const { payload } = await jwtVerify(c, secret());
    if (!payload.sub) return null;
    const [user] = await db.select().from(staffUsers).where(and(eq(staffUsers.id, payload.sub), eq(staffUsers.active, true)));
    // cookies issued before a password change or a deactivation carry an older version
    const sv = typeof payload.sv === "number" ? payload.sv : 0;
    return user && sv === user.sessionVersion ? toStaff(user) : null;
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
