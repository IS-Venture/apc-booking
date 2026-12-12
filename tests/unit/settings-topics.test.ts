import { describe, it, expect } from "vitest";
import { settingsTopics, searchRows, TOPIC_OF_ENTITY, TOPIC_OF_GROUP, type TopicInput } from "@/app/(admin)/settings/topics";
import { defaults, SETTING_DEFS, SETTING_GROUPS } from "@/lib/settings";
import { ENTITY_KEYS } from "@/lib/admin/entities";
import { trStaff } from "@/lib/staff-i18n";
import type { Role } from "@/db/schema";

const input = (role: Role, locale: "es" | "en" = "es"): TopicInput => ({
  role, locale,
  tr: (t, v) => trStaff(t, locale, v),
  optionLabel: (o) => (o === "ana_paula" ? "Ana Paula" : "Equipo (otras artistas)"),
  settings: defaults(),
  artists: [{ id: "a1", name: "Carla", color: "#a47e5b", active: true }, { id: "a2", name: "Ex", color: "#000000", active: false }],
  services: [{ active: true, bookableOnline: true }, { active: true, bookableOnline: false }, { active: false, bookableOnline: true }],
  packages: [{ option: "team", basePriceCents: 1_800_000, active: true }, { option: "ana_paula", basePriceCents: 4_500_000, active: true }],
  staffActive: 6,
  counts: { destinations: 8, message_templates: 13 },
  appUrl: (p) => `https://example.com${p}`,
});
const ids = (role: Role) => settingsTopics(input(role)).map((t) => t.id);
const row = (role: Role, topic: string, label: string) => settingsTopics(input(role)).find((t) => t.id === topic)?.rows.find((r) => r.label === label);

describe("settings index topics", () => {
  it("shows each role only the topics it can change", () => {
    expect(ids("owner")).toEqual(["studio", "team", "booking", "bridal", "payments", "messages", "logs"]);
    expect(ids("quoter")).toEqual(["bridal", "logs"]); // pricing only, plus the public links
    expect(ids("admin")).toEqual(["messages", "logs"]); // quick replies
    expect(ids("artist")).toEqual(["mine"]);
    // admin cannot open templates, so the summary counts what they can edit
    expect(settingsTopics(input("admin")).find((t) => t.id === "messages")!.summary).toMatch(/respuestas rápidas$/);
    const quoterBridal = settingsTopics(input("quoter")).find((t) => t.id === "bridal")!;
    expect(quoterBridal.rows.every((r) => r.href?.startsWith("/settings/e/") || r.href?.startsWith("/settings/rules?group=bridal") || r.href?.startsWith("/settings/rules?group=quotes"))).toBe(true);
  });

  it("shows current values", () => {
    expect(row("owner", "bridal", "Paquetes de novia")?.value).toBe("Equipo (otras artistas) $18,000 · Ana Paula $45,000");
    expect(row("owner", "booking", "Servicios")?.value).toBe("2 · 1 en línea"); // inactive services don't count
    expect(row("owner", "payments", "Anticipo: novia con Ana Paula")?.value).toBe("50%");
    expect(row("owner", "team", "Carla")?.href).toBe("/settings/artists/a1");
    expect(row("owner", "team", "Ex")).toBeUndefined(); // inactive artist
    expect(row("owner", "logs", "Página de reservas")?.copy).toBe("https://example.com/reservar");
  });

  it("links a single setting to its field on the rules page", () => {
    expect(row("owner", "payments", "Anticipo: novia con otra artista")?.href).toBe("/settings/rules?group=payments#s-payments.deposit_team");
    const keys = Object.keys(SETTING_DEFS);
    for (const t of settingsTopics(input("owner")))
      for (const r of t.rows) {
        const anchor = /#s-(.+)$/.exec(r.href ?? "")?.[1];
        if (anchor) expect(keys).toContain(anchor);
      }
  });

  it("values and summaries follow the staff member's language", () => {
    const en = settingsTopics(input("owner", "en"));
    expect(en.find((t) => t.id === "bridal")!.summary).toBe("2 packages, 8 destinations");
    expect(en.find((t) => t.id === "team")!.rows.find((r) => r.label === "Calendario")!.value).toBe("7:00 AM–9:00 PM");
  });

  it("every rules group and entity editor is reachable and maps back to its topic", () => {
    const hrefs = settingsTopics(input("owner")).flatMap((t) => t.rows.map((r) => r.href ?? ""));
    for (const k of ENTITY_KEYS) {
      expect(hrefs).toContain(k === "staff_users" ? "/settings/users" : `/settings/e/${k}`);
      expect(TOPIC_OF_ENTITY[k]).toBeDefined();
    }
    for (const g of SETTING_GROUPS.filter((g) => Object.keys(SETTING_DEFS).some((k) => k.startsWith(g.prefix + ".")))) {
      expect(hrefs.some((h) => h.startsWith(`/settings/rules?group=${g.prefix}`))).toBe(true);
      expect(TOPIC_OF_GROUP[g.prefix]).toBeDefined();
    }
  });

  it("search ignores accents and case, and finds English words for English staff", () => {
    const es = settingsTopics(input("owner"));
    expect(searchRows(es, "ANTICIPO", (t) => t).map((r) => r.label)).toEqual(expect.arrayContaining(["Anticipo: novia con Ana Paula", "Anticipo: novia con otra artista"]));
    expect(searchRows(es, "dias", (t) => t).length).toBeGreaterThan(0); // "días"
    const tr = (t: string) => trStaff(t, "en");
    expect(searchRows(es, "deposit", tr).map((r) => r.label)).toContain("Anticipo: novia con otra artista");
    expect(searchRows(es, "  ", tr)).toEqual([]);
  });
});
