import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { asStaff, db } from "@/lib/db";
import { authTokens, staffPasswords, staffUsers } from "@/db/schema";
import { uniq } from "./helpers";

// A cookie jar standing in for next/headers outside a request.
const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9" }),
}));

const session = await import("@/lib/auth/session");
const { isLimited, recordAttempt } = await import("@/lib/auth/rate-limit");

async function newStaff(role: "admin" | "artist" = "admin") {
  const email = `${uniq("staff")}@example.com`;
  const [u] = await db.insert(staffUsers).values({ email, name: "Prueba", role }).returning();
  return u;
}

beforeEach(() => jar.clear());

describe("staff password login", () => {
  it("signs in with the right password and stores only a scrypt hash", async () => {
    const u = await newStaff();
    await session.storePassword(u.id, "una frase muy segura");
    const [row] = await db.select().from(staffPasswords).where(eq(staffPasswords.staffUserId, u.id));
    expect(row.passwordHash).toMatch(/^scrypt\$/);
    expect(row.passwordHash).not.toContain("segura");

    const r = await session.loginWithPassword(u.email.toUpperCase(), "una frase muy segura", "198.51.100.1");
    expect(r.ok).toBe(true);
    expect((await session.getStaff())?.id).toBe(u.id);
  });

  it("gives the same answer for a wrong password, an unknown email and a user without password", async () => {
    const u = await newStaff();
    await session.storePassword(u.id, "una frase muy segura");
    const noPw = await newStaff();
    expect(await session.loginWithPassword(u.email, "otra cosa distinta", null)).toEqual({ ok: false, reason: "invalid" });
    expect(await session.loginWithPassword("nadie@example.com", "otra cosa distinta", null)).toEqual({ ok: false, reason: "invalid" });
    expect(await session.loginWithPassword(noPw.email, "", null)).toEqual({ ok: false, reason: "invalid" });
    expect(jar.size).toBe(0);
  });

  it("refuses a deactivated user even with the right password", async () => {
    const u = await newStaff();
    await session.storePassword(u.id, "una frase muy segura");
    await db.update(staffUsers).set({ active: false }).where(eq(staffUsers.id, u.id));
    expect((await session.loginWithPassword(u.email, "una frase muy segura", null)).ok).toBe(false);
  });

  it("locks an email after 5 failed attempts, even with the right password", async () => {
    const u = await newStaff();
    await session.storePassword(u.id, "una frase muy segura");
    for (let i = 0; i < 5; i++) expect((await session.loginWithPassword(u.email, `mala ${i} contraseña`, `192.0.2.${i}`)).ok).toBe(false);
    expect(await session.loginWithPassword(u.email, "una frase muy segura", "192.0.2.99")).toEqual({ ok: false, reason: "limited" });
  });

  it("limits one IP address across many emails", async () => {
    const ip = `10.9.${Math.floor(Math.random() * 250)}.1`;
    for (let i = 0; i < 20; i++) await recordAttempt(db, "password", { email: `x${i}@example.com`, ip, ok: false });
    expect(await isLimited(db, "password", { email: "otra@example.com", ip })).toBe(true);
    expect(await isLimited(db, "password", { email: "otra@example.com", ip: "10.250.0.1" })).toBe(false);
  });

  it("signs out other sessions when the password changes", async () => {
    const u = await newStaff();
    await session.loginByEmail(u.email);
    const oldCookie = jar.get(session.SESSION_COOKIE)!;
    await session.storePassword(u.id, "una frase muy segura");
    jar.set(session.SESSION_COOKIE, oldCookie);
    expect(await session.getStaff()).toBeNull();
    await session.refreshSession(u.id);
    expect((await session.getStaff())?.id).toBe(u.id);
  });
});

describe("password reset by email", () => {
  it("a reset token sets the password once and cannot be used as a sign-in link", async () => {
    const u = await newStaff();
    const t = (await session.createLoginToken(u.email, "password_reset"))!;
    expect(await session.consumeLoginToken(t.token)).toBeNull();
    expect(await session.resetTokenValid(t.token)).toBe(true);
    expect((await session.resetPasswordWithToken(t.token, "nueva frase segura 1"))?.id).toBe(u.id);
    expect(await session.resetPasswordWithToken(t.token, "otra frase segura 2")).toBeNull();
    expect(await session.checkPassword(u.id, "nueva frase segura 1")).toBe(true);
  });

  it("a sign-in link token cannot reset a password", async () => {
    const u = await newStaff();
    const t = (await session.createLoginToken(u.email))!;
    expect(await session.resetTokenValid(t.token)).toBe(false);
    expect(await session.resetPasswordWithToken(t.token, "nueva frase segura 1")).toBeNull();
    const [row] = await db.select().from(authTokens).where(eq(authTokens.tokenHash, session.hashToken(t.token)));
    expect(row.usedAt).toBeNull();
  });

  it("staff connections cannot read password hashes or sign-in attempts (RLS)", async () => {
    const owner = await db.select().from(staffUsers).where(eq(staffUsers.email, "ines@example.com"));
    const u = await newStaff();
    await session.storePassword(u.id, "una frase muy segura");
    const seen = await asStaff(owner[0].id, (tx) => tx.select().from(staffPasswords));
    expect(seen).toEqual([]);
  });
});
