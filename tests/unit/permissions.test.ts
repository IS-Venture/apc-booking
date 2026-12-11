import { describe, expect, it } from "vitest";
import { ASSIGNABLE, PERMISSION_GROUPS, ROLE_DEFAULTS, can, canMergeClients, effectivePermissions, homeFor, normalizePermissions } from "@/lib/auth/permissions";
import { storedPermissions } from "@/lib/admin/staff-users";
import { settingsTopics } from "@/app/(admin)/settings/topics";
import { trStaff } from "@/lib/staff-i18n";
import { defaults } from "@/lib/settings";

describe("staff permissions", () => {
  it("uses the role defaults when a user has no own list", () => {
    expect(effectivePermissions("admin", null)).toEqual([...ROLE_DEFAULTS.admin]);
    expect(effectivePermissions("quoter", undefined)).toEqual([...ROLE_DEFAULTS.quoter]);
  });

  it("owner and artist access is fixed even with a stored list", () => {
    expect(effectivePermissions("owner", ["today"])).toEqual([...ROLE_DEFAULTS.owner]);
    expect(effectivePermissions("artist", ["settings"])).toEqual([...ROLE_DEFAULTS.artist]);
  });

  it("an office user's own list replaces the defaults", () => {
    const p = effectivePermissions("admin", ["reports", "settings"]);
    expect(can({ permissions: p }, "reports")).toBe(true);
    expect(can({ permissions: p }, "settings")).toBe(true);
    expect(can({ permissions: p }, "calendar.edit")).toBe(false);
    expect(can({ permissions: p }, "today")).toBe(true); // always on
  });

  it("drops unknown and artist-only permissions and adds implied ones", () => {
    expect(normalizePermissions(["calendar.edit", "inbox.reply", "payments.record", "calendar.own", "nope"]).sort())
      .toEqual(["calendar.edit", "calendar.view", "inbox", "inbox.reply", "payments.record", "payments.view", "today"].sort());
    expect(normalizePermissions([])).toEqual(["today"]);
  });

  it("stores null when the choice equals the role defaults", () => {
    expect(storedPermissions("admin", ROLE_DEFAULTS.admin)).toBeNull();
    expect(storedPermissions("quoter", [...ROLE_DEFAULTS.quoter].reverse())).toBeNull();
    expect(storedPermissions("admin", ["reports"])).toEqual(["today", "reports"]);
    expect(storedPermissions("owner", ["today"])).toBeNull();
    expect(storedPermissions("artist", ["settings"])).toBeNull();
    expect(storedPermissions("admin", undefined)).toBeNull();
  });

  it("every assignable permission appears once in the editor", () => {
    expect(new Set(ASSIGNABLE).size).toBe(ASSIGNABLE.length);
    for (const p of ROLE_DEFAULTS.owner) if (p !== "today") expect(ASSIGNABLE).toContain(p);
  });

  it("editor labels have an English text", () => {
    for (const g of PERMISSION_GROUPS) {
      expect(trStaff(g.label, "en")).not.toBe(g.label);
      for (const i of g.items) {
        expect(trStaff(i.label, "en"), i.label).not.toBe(i.label);
        if (i.hint) expect(trStaff(i.hint, "en"), i.hint).not.toBe(i.hint);
      }
    }
  });

  it("merging clients needs clients, appointments, messages and payments", () => {
    expect(canMergeClients({ permissions: ROLE_DEFAULTS.admin })).toBe(true);
    expect(canMergeClients({ permissions: ROLE_DEFAULTS.quoter })).toBe(false);
    expect(canMergeClients({ permissions: effectivePermissions("admin", ["clients", "calendar.edit", "inbox.reply"]) })).toBe(false);
  });

  it("home page follows access", () => {
    expect(homeFor({ role: "artist", permissions: ROLE_DEFAULTS.artist })).toBe("/calendar");
    expect(homeFor({ role: "admin", permissions: ["today"] })).toBe("/today");
  });

  it("settings topics follow a user's own access, not the role", () => {
    const base = {
      role: "admin" as const, locale: "es" as const, tr: (t: string) => trStaff(t, "es"), optionLabel: (o: string) => o, settings: defaults(),
      artists: [], services: [], packages: [], staffActive: 3, counts: {}, appUrl: (p: string) => p,
    };
    const plain = (settingsTopics(base).find((t) => t.id === "studio")?.rows ?? []).map((r) => r.label);
    expect(plain).not.toContain("Usuarios y accesos");
    const withUsers = settingsTopics({ ...base, permissions: effectivePermissions("admin", ["users", "settings"]) });
    const studio = withUsers.find((t) => t.id === "studio")!.rows;
    expect(studio.find((r) => r.label === "Usuarios y accesos")?.href).toBe("/settings/users");
    expect(studio.some((r) => r.label === "Datos del estudio")).toBe(true);
  });
});
