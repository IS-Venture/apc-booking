import { describe, expect, it } from "vitest";
import { PRIVACY } from "@/messages/privacy";
import { privacyComplete, privacySections, privacyShort } from "@/lib/privacy";
import { defaults } from "@/lib/settings";

const text = (s = defaults(), l: "es" | "en" = "es") => privacySections(s, l).flatMap((x) => [x.title, ...x.body.flat()]).join("\n");
const filled = () => ({ ...defaults(), "studio.legal_name": "Persona de Prueba", "studio.address": "Calle 1\nCol. Centro", "studio.privacy_email": "privacidad@example.com", "studio.privacy_officer": "Recepción" });

describe("privacy notice", () => {
  it("English has the same sections, blocks, list lengths and placeholders as Spanish", () => {
    const shape = (l: "es" | "en") => PRIVACY[l].sections.map((x) => x.body.map((b) => [Array.isArray(b) ? b.length : "p", [...[b].flat().join(" ").matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()]));
    expect(shape("en")).toEqual(shape("es"));
  });
  it("fills every placeholder, with and without the studio's details", () => {
    for (const s of [defaults(), filled()]) for (const l of ["es", "en"] as const) {
      expect(text(s, l)).not.toMatch(/[{}]/);
      expect(privacyShort(s, l)).not.toMatch(/[{}]/);
    }
  });
  it("shows the legal name, address and contact from Ajustes", () => {
    const t = text(filled());
    expect(t).toContain("Persona de Prueba, con domicilio en Calle 1, Col. Centro,");
    expect(t).toContain("contacta a Recepción por correo a privacidad@example.com o WhatsApp al");
  });
  it("without a named person, requests go to the team", () => {
    expect(text()).toContain("contacta al equipo de APC Studio por");
    expect(text(defaults(), "en")).toContain("contact the APC Studio team by");
  });
  it("names the authority in charge since 2025", () => {
    for (const l of ["es", "en"] as const) {
      expect(text(defaults(), l)).toContain("Secretaría Anticorrupción y Buen Gobierno");
      expect(text(defaults(), l)).not.toContain("INAI");
    }
  });
  it("is complete only with a legal name, a full address and an email", () => {
    expect(privacyComplete(defaults())).toBe(false);
    expect(privacyComplete(filled())).toBe(true);
    expect(privacyComplete({ ...filled(), "studio.address": defaults()["studio.address"] })).toBe(false);
  });
});
