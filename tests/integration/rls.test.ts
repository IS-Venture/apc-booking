import { describe, expect, it } from "vitest";
import { count, eq } from "drizzle-orm";
import { asStaff, db, isRlsViolation } from "@/lib/db";
import { appointments, clients, packages, settings } from "@/db/schema";
import { artistId, staffId } from "./helpers";

describe("row-level security per role", () => {
  it("an artist only sees her own appointments", async () => {
    const carlaStaff = await staffId("carla@example.com");
    const carla = await artistId("Carla");
    const visible = await asStaff(carlaStaff, (tx) => tx.select().from(appointments));
    expect(visible.length).toBeGreaterThan(0);
    expect(visible.every((a) => a.artistId === carla)).toBe(true);
    const [{ n }] = await db.select({ n: count() }).from(appointments);
    expect(n).toBeGreaterThan(visible.length);
  });

  it("an artist cannot see clients she has no appointment with", async () => {
    const carlaStaff = await staffId("carla@example.com");
    const mine = await asStaff(carlaStaff, (tx) => tx.select().from(clients));
    const [{ n }] = await db.select({ n: count() }).from(clients);
    expect(mine.length).toBeLessThan(n);
  });

  it("an artist cannot change settings or create appointments", async () => {
    const carlaStaff = await staffId("carla@example.com");
    const e1 = await asStaff(carlaStaff, (tx) => tx.insert(settings).values({ key: "studio.name", value: "x", category: "studio" })).catch((e) => e);
    expect(isRlsViolation(e1)).toBe(true);
    const carla = await artistId("Carla");
    const e2 = await asStaff(carlaStaff, (tx) => tx.insert(appointments).values({ artistId: carla, startsAt: new Date(), endsAt: new Date(Date.now() + 3600e3), blockedUntil: new Date(Date.now() + 3600e3) })).catch((e) => e);
    expect(isRlsViolation(e2)).toBe(true);
  });

  it("a quoter can edit packages but not appointments; an admin the opposite", async () => {
    const quoter = await staffId("camila@example.com");
    const admin = await staffId("asistente@example.com");
    const [pkg] = await db.select().from(packages).limit(1);
    const updated = await asStaff(quoter, (tx) => tx.update(packages).set({ includesEs: pkg.includesEs }).where(eq(packages.id, pkg.id)).returning());
    expect(updated).toHaveLength(1);
    const blocked = await asStaff(admin, (tx) => tx.update(packages).set({ includesEs: "x" }).where(eq(packages.id, pkg.id)).returning());
    expect(blocked).toHaveLength(0); // USING clause hides the row from admin writes
    const [a] = await db.select().from(appointments).limit(1);
    const qa = await asStaff(quoter, (tx) => tx.update(appointments).set({ notes: "x" }).where(eq(appointments.id, a.id)).returning());
    expect(qa).toHaveLength(0);
    const aa = await asStaff(admin, (tx) => tx.update(appointments).set({ notes: a.notes }).where(eq(appointments.id, a.id)).returning());
    expect(aa).toHaveLength(1);
  });

  it("staff cannot read webhook or auth token tables at all", async () => {
    const owner = await staffId("ines@example.com");
    const rows = await asStaff(owner, (tx) => tx.execute("select count(*)::int n from auth_tokens" as never)).catch((e) => e);
    // RLS on with no policy: zero rows visible, never an error
    expect(Array.isArray(rows) ? (rows as unknown as { n: number }[])[0].n : -1).toBe(0);
  });
});
