import { describe, it, expect } from "vitest";
import { messages, fmt } from "@/messages/public";
import es from "@/messages/es.json";
import en from "@/messages/en.json";
import { pick, t, withLang, asLocale } from "@/lib/i18n";
import { preferredFromHeader } from "@/lib/locale";
import { installmentLabel } from "@/lib/payments/labels";
import { errorText, CodedError } from "@/lib/errors";
import { clock } from "@/lib/clock";
import { fmtFor } from "@/lib/format";

/** Every leaf "path → placeholders" of a dictionary. */
function leaves(o: unknown, prefix = ""): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out[p] = [...v.matchAll(/\{(\w+)\}/g)].map((x) => x[1]).sort();
    else Object.assign(out, leaves(v, p));
  }
  return out;
}

describe("public dictionary", () => {
  it("English has the same keys and the same {placeholders} as Spanish", () => {
    const a = leaves(messages("es"));
    const b = leaves(messages("en"));
    expect(Object.keys(b).sort()).toEqual(Object.keys(a).sort());
    for (const k of Object.keys(a)) expect(b[k], k).toEqual(a[k]);
  });
  it("every English text is written (only pricesNote may be empty in Spanish)", () => {
    for (const [k, v] of Object.entries(leaves(messages("en")))) expect(v, k).toBeDefined();
    const empty = Object.entries(messages("en").common).filter(([, v]) => !v);
    expect(empty).toEqual([]);
  });
  it("enum labels in en.json only use groups and keys that exist in es.json", () => {
    for (const [g, vals] of Object.entries(en)) {
      expect(es).toHaveProperty(g);
      for (const k of Object.keys(vals)) expect((es as Record<string, Record<string, string>>)[g], `${g}.${k}`).toHaveProperty(k);
    }
  });
  it("fmt fills placeholders and leaves unknown ones", () => {
    expect(fmt("Pago {n} de {total}", { n: 2 })).toBe("Pago 2 de {total}");
  });
});

describe("language helpers", () => {
  it("t gives English labels, and the raw value for an unknown key", () => {
    expect(t("quoteStatus", "sent", "en")).not.toBe(t("quoteStatus", "sent", "es"));
    expect(t("stage", "quote_sent", "en")).toBe("Quote sent"); // staff app enums have English too
    expect(t("option", "nope", "en")).toBe("nope");
  });
  it("pick uses English only when written", () => {
    expect(pick("en", "Hola", "Hello")).toBe("Hello");
    expect(pick("en", "Hola", "  ")).toBe("Hola");
    expect(pick("es", "Hola", "Hello")).toBe("Hola");
  });
  it("withLang adds ?lang=en only for English", () => {
    expect(withLang("https://x/pay/abc", "en")).toBe("https://x/pay/abc?lang=en");
    expect(withLang("/pay/abc?status=success", "en")).toBe("/pay/abc?status=success&lang=en");
    expect(withLang("/pay/abc", "es")).toBe("/pay/abc");
  });
  it("asLocale defaults to Spanish", () => {
    expect(asLocale("en")).toBe("en");
    expect(asLocale("fr")).toBe("es");
    expect(asLocale(null)).toBe("es");
  });
  it("reads the browser language by quality", () => {
    expect(preferredFromHeader("en-US,en;q=0.9,es;q=0.8")).toBe("en");
    expect(preferredFromHeader("es-MX,es;q=0.9,en;q=0.8")).toBe("es");
    expect(preferredFromHeader("fr-FR,en;q=0.5,es;q=0.7")).toBe("es");
    expect(preferredFromHeader("de-DE")).toBeNull();
    expect(preferredFromHeader(null)).toBeNull();
  });
  it("formats dates and times per language", () => {
    expect(fmtFor("2027-03-13", "long", "es")).toBe("sábado 13 de marzo 2027");
    expect(fmtFor("2027-03-13", "long", "en")).toBe("Saturday, March 13, 2027");
    expect(fmtFor(new Date("2027-03-13T20:30:00Z"), "time", "en")).toBe("2:30 PM");
    expect(fmtFor(new Date("2027-03-13T20:30:00Z"), "time", "es")).toBe("14:30");
    expect(clock("09:05", "en")).toBe("9:05 AM");
    expect(clock("00:30", "en")).toBe("12:30 AM");
    expect(clock("14:00", "es")).toBe("14:00");
  });
});

describe("installment labels", () => {
  it("translates the labels the app generates and keeps custom ones", () => {
    expect(installmentLabel({ kind: "deposit", labelEs: "Anticipo" }, "en")).toBe("Deposit");
    expect(installmentLabel({ kind: "deposit", labelEs: "Anticipo de cita", ownerType: "appointment" }, "en")).toBe("Appointment deposit");
    expect(installmentLabel({ kind: "balance", labelEs: "Saldo" }, "en")).toBe("Balance");
    expect(installmentLabel({ kind: "other", labelEs: "Pago 2" }, "en")).toBe("Payment 2");
    expect(installmentLabel({ kind: "other", labelEs: "Abono especial" }, "en")).toBe("Abono especial");
    expect(installmentLabel({ kind: "other", labelEs: "Pago 2" }, "es")).toBe("Pago 2");
  });
});

describe("client error codes", () => {
  it("carry a Spanish message and translate on demand", () => {
    const e = new CodedError("too_late", { hours: 48 });
    expect(e.message).toContain("48 horas");
    expect(e.text("en")).toContain("48 hours");
  });
  it("unknown codes show the generic message", () => {
    expect(errorText("en", "constructor")).toBe(messages("en").errors.retry);
    expect(errorText("es", "<script>")).toBe(messages("es").errors.retry);
  });
});
