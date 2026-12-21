import { describe, expect, it } from "vitest";
import { triageByRules, triageMessage } from "@/lib/ai/triage";
import { draftByRules, draftReply, type DraftContext } from "@/lib/ai/draft";
import { checkQuoteRules, checkQuote, type QuoteCheckInput } from "@/lib/ai/quote-check";

// No ANTHROPIC_API_KEY in tests: every AI function must fall back to rules.

describe("triage (rules fallback)", () => {
  it.each([
    ["Hola! Me caso el 14 de febrero, ¿tienen disponibilidad?", "bridal_inquiry"],
    ["Necesito cancelar mi cita del viernes", "reschedule_cancel"],
    ["Ya hice la transferencia, les mando comprobante", "payment"],
    ["¿Cuánto cuesta el maquillaje social?", "price_question"],
    ["¿Tienen espacio el sábado en la mañana?", "booking"],
    ["Gracias!!", "other"],
  ])("%s → %s", (text, intent) => {
    expect(triageByRules(text).intent).toBe(intent);
  });

  it("flags same-day messages as urgent", () => {
    expect(triageByRules("¿Tienen lugar hoy?").urgent).toBe(true);
    expect(triageByRules("¿Tienen lugar en marzo?").urgent).toBe(false);
  });

  it("triageMessage falls back to rules without an API key", async () => {
    const t = await triageMessage({ text: "me caso en junio", model: "x", today: "2026-12-09" });
    expect(t.source).toBe("rules");
    expect(t.intent).toBe("bridal_inquiry");
  });
});

const ctx = (body: string, intent: string | null, faq: DraftContext["faq"] = []): DraftContext => ({
  model: "x", tone: "cálido", today: "2026-12-09",
  studio: { name: "APC", address: "Calle 1", bookingUrl: "https://x/reservar", bridalUrl: "https://x/novias" },
  client: { name: "Lucía Pérez", upcoming: [], bridal: [] },
  messages: [{ direction: "in", body, at: "2026-12-09T10:00:00Z" }], faq, facts: [], intent,
});

describe("draft (rules fallback)", () => {
  const faq = [
    { q: "¿Dónde están ubicados?", a: "Estamos en Av. Siempre Viva 123, Guadalajara." },
    { q: "¿Incluye pestañas el maquillaje?", a: "Sí, todos los maquillajes incluyen pestañas." },
  ];
  it("sends brides to the inquiry form, greeting by first name", () => {
    const d = draftByRules(ctx("Hola, me caso en mayo", "bridal_inquiry", faq));
    expect(d).toMatch(/^¡Hola Lucía!/);
    expect(d).toContain("https://x/novias");
  });
  it("answers from the FAQ when the question matches", () => {
    expect(draftByRules(ctx("¿El maquillaje incluye pestañas?", "price_question", faq))).toContain("incluyen pestañas");
    expect(draftByRules(ctx("¿dónde están ubicados?", "other", faq))).toContain("Siempre Viva");
  });
  it("offers the booking link for booking questions without a FAQ match", () => {
    expect(draftByRules(ctx("¿Tienen horario el sábado?", "booking", faq))).toContain("https://x/reservar");
  });
  it("never invents an answer otherwise", () => {
    expect(draftByRules(ctx("ok", "other", faq))).toContain("En un momento te respondemos");
  });
  it("draftReply falls back to rules without an API key", async () => {
    expect((await draftReply(ctx("me caso", "bridal_inquiry"))).source).toBe("rules");
  });
});

const base = (): QuoteCheckInput => ({
  inquiry: { artist: "Carla", requestedArtist: null, requestedArtistFree: null, weddingDate: "2027-05-01", extraSocials: 2, hairInterest: "yes", readyByTime: "14:00", destination: "Guadalajara", requiresTravel: false, needsFlight: false },
  quote: { totalCents: 2_500_000, validUntil: "2026-12-30", flags: [] },
  lines: [
    { kind: "package", labelEs: "Novia", qty: 1, unitCents: 1_800_000, optional: false, selected: true },
    { kind: "socials", labelEs: "Socials", qty: 2, unitCents: 180_000, optional: false, selected: true },
    { kind: "hair", labelEs: "Peinado novia", qty: 1, unitCents: 300_000, optional: true, selected: false },
  ],
  today: "2026-12-09", dateAvailable: true,
});

describe("quote check (rules)", () => {
  it("a complete quote has no issues", () => {
    expect(checkQuoteRules(base())).toEqual([]);
  });
  it("catches the common mistakes", () => {
    const i = base();
    i.lines = i.lines.filter((l) => l.kind !== "package" && l.kind !== "hair");
    i.lines.push({ kind: "discount", labelEs: "Promo", qty: 1, unitCents: 10_000, optional: false, selected: true });
    i.lines[0].qty = 1;
    i.dateAvailable = false;
    i.quote.validUntil = "2026-12-01";
    const msgs = checkQuoteRules(i).map((x) => x.message).join(" | ");
    expect(msgs).toMatch(/paquete/);
    expect(msgs).toMatch(/ya no está libre/);
    expect(msgs).toMatch(/vigencia/);
    expect(msgs).toMatch(/pidió 2 sociales/);
    expect(msgs).toMatch(/peinado/);
    expect(msgs).toMatch(/positivo/);
  });
  it("flags a quote with another artist than the one the bride asked for, and a team still missing artists", () => {
    const i = base();
    i.inquiry.requestedArtist = "Ana Paula";
    i.inquiry.requestedArtistFree = true;
    i.teamIssues = ["Faltan artistas para los socials adicionales: se necesitan 1, hay 0."];
    expect(checkQuoteRules(i)).toEqual([
      { severity: "error", message: "Faltan artistas para los socials adicionales: se necesitan 1, hay 0." },
      { severity: "warning", message: "La novia pidió a Ana Paula, que está libre, y la cotización es con Carla." },
    ]);
    i.inquiry.requestedArtistFree = false;
    expect(checkQuoteRules(i)[1].severity).toBe("info");
  });
  it("flags a quote that names other artists than the ones now assigned for socials or hair", () => {
    const i = base();
    i.lines = [
      { kind: "package", labelEs: "Maquillaje de novia con Carla", qty: 1, unitCents: 2_200_000, optional: false, selected: true },
      { kind: "socials", labelEs: "Maquillaje social adicional con Daniela", qty: 5, unitCents: 200_000, optional: false, selected: true },
      { kind: "hair", labelEs: "Peinado novia con Héctor", qty: 1, unitCents: 300_000, optional: false, selected: true },
    ];
    i.team = { socials: ["Daniela"], hair: "Héctor" };
    expect(checkQuoteRules(i).filter((x) => /artistas asignadas/.test(x.message))).toEqual([]);
    i.team = { socials: ["Fernanda"], hair: "Itzel" };
    expect(checkQuoteRules(i).filter((x) => /artistas asignadas/.test(x.message))).toEqual([
      { severity: "warning", message: "Las artistas asignadas cambiaron (Fernanda, Itzel): genera una nueva versión para que la cotización las nombre." },
    ]);
  });
  it("checkQuote works without AI", async () => {
    const r = await checkQuote(base(), "x");
    expect(r.ai).toBe(false);
  });
});

describe("triage language (rules)", () => {
  it("detects English vs Spanish", () => {
    expect(triageByRules("Hi! How much is a wedding makeup?").language).toBe("en");
    expect(triageByRules("Hola, ¿cuánto cuesta?").language).toBe("es");
  });
});
