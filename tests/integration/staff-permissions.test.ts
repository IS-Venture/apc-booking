import { describe, expect, it } from "vitest";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { asStaff, db, isRlsViolation } from "@/lib/db";
import { appointments, artistPayouts, auditLog, packages, services, staffUsers } from "@/db/schema";
import { ROLE_DEFAULTS, effectivePermissions } from "@/lib/auth/permissions";
import { saveStaffUser, type Actor } from "@/lib/admin/staff-users";
import { staffId, uniq } from "./helpers";

async function actor(email: string): Promise<Actor> {
  const [u] = await db.select().from(staffUsers).where(sql`lower(${staffUsers.email}) = ${email}`);
  return { id: u.id, role: u.role, permissions: effectivePermissions(u.role, u.permissions) };
}

/** A new admin user with the given access (null = role defaults). */
async function office(perms: string[] | null, role: "admin" | "quoter" = "admin") {
  const [u] = await db.insert(staffUsers).values({ email: `${uniq("u")}@example.com`, name: "Oficina", role, permissions: perms }).returning();
  return u.id;
}

describe("per-user staff access", () => {
  it("the database role defaults match lib/auth/permissions.ts", async () => {
    for (const role of ["owner", "admin", "quoter", "artist"] as const) {
      const [r] = (await db.execute(sql`select app.role_permissions(${role}) p`)) as unknown as { p: string[] }[];
      expect([...r.p].sort(), role).toEqual([...ROLE_DEFAULTS[role]].sort());
    }
  });

  it("an admin given settings and payouts can edit services and read payouts", async () => {
    const id = await office(["today", "settings", "payouts"]);
    const [svc] = await db.select().from(services).limit(1);
    const updated = await asStaff(id, (tx) => tx.update(services).set({ sort: svc.sort }).where(eq(services.id, svc.id)).returning());
    expect(updated).toHaveLength(1);
    await asStaff(id, (tx) => tx.select().from(artistPayouts)); // no error
    const audits = await asStaff(id, (tx) => tx.select().from(auditLog).limit(1));
    expect(Array.isArray(audits)).toBe(true);
  });

  it("an admin without settings cannot edit services; default admin still moves appointments", async () => {
    const plain = await office(null);
    const [svc] = await db.select().from(services).limit(1);
    const blocked = await asStaff(plain, (tx) => tx.update(services).set({ sort: svc.sort }).where(eq(services.id, svc.id)).returning());
    expect(blocked).toHaveLength(0);
    const [a] = await db.select().from(appointments).limit(1);
    const moved = await asStaff(plain, (tx) => tx.update(appointments).set({ notes: a.notes }).where(eq(appointments.id, a.id)).returning());
    expect(moved).toHaveLength(1);
  });

  it("an office user with only reports cannot change appointments or packages", async () => {
    const id = await office(["today", "reports"]);
    const [a] = await db.select().from(appointments).limit(1);
    expect(await asStaff(id, (tx) => tx.update(appointments).set({ notes: a.notes }).where(eq(appointments.id, a.id)).returning())).toHaveLength(0);
    const [p] = await db.select().from(packages).limit(1);
    expect(await asStaff(id, (tx) => tx.update(packages).set({ includesEs: p.includesEs }).where(eq(packages.id, p.id)).returning())).toHaveLength(0);
    const e = await asStaff(id, (tx) => tx.insert(staffUsers).values({ email: `${uniq()}@example.com`, name: "x", role: "admin" })).catch((e) => e);
    expect(isRlsViolation(e)).toBe(true);
  });

  it("a stored list on an owner or artist changes nothing", async () => {
    const carla = await staffId("carla@example.com");
    await db.update(staffUsers).set({ permissions: ["settings"] }).where(eq(staffUsers.id, carla));
    const [svc] = await db.select().from(services).limit(1);
    expect(await asStaff(carla, (tx) => tx.update(services).set({ sort: svc.sort }).where(eq(services.id, svc.id)).returning())).toHaveLength(0);
    await db.update(staffUsers).set({ permissions: null }).where(eq(staffUsers.id, carla));
  });

  it("an owner adds an admin with custom access", async () => {
    const owner = await actor("ines@example.com");
    const email = `${uniq("new")}@example.com`;
    const id = await asStaff(owner.id, (tx) => saveStaffUser(tx, owner, { name: "Recepción", email, role: "admin", active: true, permissions: ["calendar.edit", "clients"] }));
    const [u] = await db.select().from(staffUsers).where(eq(staffUsers.id, id));
    expect(u.permissions?.sort()).toEqual(["calendar.edit", "calendar.view", "clients", "today"].sort());
    // same as the defaults -> stored as null
    await asStaff(owner.id, (tx) => saveStaffUser(tx, owner, { id, name: "Recepción", email, role: "admin", active: true, permissions: ROLE_DEFAULTS.admin }));
    const [again] = await db.select().from(staffUsers).where(eq(staffUsers.id, id));
    expect(again.permissions).toBeNull();
  });

  it("a user manager who is not an owner cannot add or edit owners", async () => {
    const mgrId = await office(["today", "users"]);
    const mgr: Actor = { id: mgrId, role: "admin", permissions: effectivePermissions("admin", ["users"]) };
    await expect(asStaff(mgrId, (tx) => saveStaffUser(tx, mgr, { name: "X", email: `${uniq()}@example.com`, role: "owner", active: true }))).rejects.toThrow(/dueña/);
    const ines = await staffId("ines@example.com");
    await expect(asStaff(mgrId, (tx) => saveStaffUser(tx, mgr, { id: ines, name: "Ines", email: "ines@example.com", role: "admin", active: true }))).rejects.toThrow(/dueña/);
    // the database refuses it too
    const rows = await asStaff(mgrId, (tx) => tx.update(staffUsers).set({ role: "admin" }).where(eq(staffUsers.id, ines)).returning());
    expect(rows).toHaveLength(0);
    // but can add an office user
    const id = await asStaff(mgrId, (tx) => saveStaffUser(tx, mgr, { name: "Nueva", email: `${uniq()}@example.com`, role: "quoter", active: true, permissions: ["brides"] }));
    expect(id).toBeTruthy();
  });

  it("nobody can lock themselves out or remove the last owner", async () => {
    const mgrId = await office(["today", "users"]);
    const [m] = await db.select().from(staffUsers).where(eq(staffUsers.id, mgrId));
    const mgr: Actor = { id: mgrId, role: "admin", permissions: effectivePermissions("admin", m.permissions) };
    await expect(asStaff(mgrId, (tx) => saveStaffUser(tx, mgr, { id: mgrId, name: m.name, email: m.email, role: "admin", active: true, permissions: ["reports"] }))).rejects.toThrow(/acceso a usuarios/);
    await expect(asStaff(mgrId, (tx) => saveStaffUser(tx, mgr, { id: mgrId, name: m.name, email: m.email, role: "admin", active: false, permissions: ["users"] }))).rejects.toThrow(/propio usuario/);

    const owner = await actor("ines@example.com");
    const ap = await staffId("anapaula@example.com");
    // Ines is the only active owner for this check, whatever other files left behind; all restored afterwards
    const others = await db.update(staffUsers).set({ active: false })
      .where(and(eq(staffUsers.role, "owner"), eq(staffUsers.active, true), ne(staffUsers.id, owner.id))).returning({ id: staffUsers.id });
    try {
      const otherOwner = await office(null); // editing a non-owner is fine; demoting the last active owner is refused
      const [o] = await db.select().from(staffUsers).where(eq(staffUsers.id, otherOwner));
      await expect(asStaff(owner.id, (tx) => saveStaffUser(tx, owner, { id: otherOwner, name: "Oficina", email: o.email, role: "admin", active: false }))).resolves.toBe(otherOwner);
      const ownerOnly = await asStaff(owner.id, (tx) => saveStaffUser(tx, { ...owner, id: ap }, { id: owner.id, name: "Ines", email: "ines@example.com", role: "admin", active: true })).catch((e) => e);
      expect(String(ownerOnly)).toMatch(/al menos una dueña/);
    } finally {
      // if the check ever fails, Ines must not stay demoted: later tests act as the owner
      await db.update(staffUsers).set({ role: "owner", active: true }).where(eq(staffUsers.id, owner.id));
      if (others.length) await db.update(staffUsers).set({ active: true }).where(inArray(staffUsers.id, others.map((x) => x.id)));
    }
  });

  it("rejects a repeated email", async () => {
    const owner = await actor("ines@example.com");
    await expect(asStaff(owner.id, (tx) => saveStaffUser(tx, owner, { name: "Dup", email: "Camila@example.com", role: "admin", active: true }))).rejects.toThrow(/ese correo/);
  });
});
