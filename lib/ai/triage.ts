import "server-only";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { anthropic } from "./client";

export const INTENTS = ["bridal_inquiry", "booking", "price_question", "reschedule_cancel", "payment", "other"] as const;
export const TriageSchema = z.object({
  intent: z.enum(INTENTS),
  urgent: z.boolean().describe("True only if the client needs an answer today, e.g. an appointment today or tomorrow, or a payment problem."),
  wedding_date: z.string().nullable().describe("Wedding or event date mentioned, as YYYY-MM-DD, or null"),
  location: z.string().nullable().describe("Venue, city or destination mentioned for the event, as written, or null"),
  language: z.enum(["es", "en", "other"]).describe("Language the client writes in"),
  summary_es: z.string().describe("One short sentence in Mexican Spanish summarising what the client wants"),
});
export type Triage = z.infer<typeof TriageSchema> & { source: "ai" | "rules" };

const RULES: [RegExp, (typeof INTENTS)[number]][] = [
  [/\b(boda|novia|casamiento|me caso|nupcial|wedding)\b/i, "bridal_inquiry"],
  [/\b(cancel|reagend|cambiar (mi|la) cita|mover (mi|la) cita)/i, "reschedule_cancel"],
  [/\b(pago|pagu[eé]|transfer|anticipo|dep[oó]sito|spei|comprobante|tarjeta)/i, "payment"],
  [/\b(precio|costo|cu[aá]nto (cuesta|cobran|es)|tarifa)/i, "price_question"],
  [/\b(cita|agendar|agenda|disponib|horario|espacio|reservar)/i, "booking"],
];

export function triageByRules(text: string): Triage {
  const intent = RULES.find(([re]) => re.test(text))?.[1] ?? "other";
  const english = /\b(hi|hello|wedding|price|how much|available|please|thanks)\b/i.test(text) && !/\b(hola|gracias|precio|boda|por favor)\b/i.test(text);
  return { intent, urgent: /\b(hoy|ahorita|urgente|mañana)\b/i.test(text), wedding_date: null, location: null, language: english ? "en" : "es", summary_es: text.slice(0, 140), source: "rules" };
}

/** Classifies an inbound message with the small model; rules when AI is off or fails. */
export async function triageMessage(p: { text: string; recent?: string[]; model: string; today: string }): Promise<Triage> {
  const ai = anthropic();
  if (!ai || !p.text.trim()) return triageByRules(p.text);
  try {
    const res = await ai.messages.parse({
      model: p.model,
      max_tokens: 400,
      output_config: { format: zodOutputFormat(TriageSchema), effort: "low" },
      system: `You classify incoming Instagram/WhatsApp messages for a makeup and hair studio in Guadalajara, Mexico (bridal and social makeup). Today is ${p.today}. Dates are in Mexico; resolve relative dates ("el 14 de marzo") to the next future occurrence.`,
      messages: [{ role: "user", content: `${p.recent?.length ? `Earlier messages (oldest first):\n${p.recent.join("\n")}\n\n` : ""}New message:\n${p.text}` }],
    });
    if (res.stop_reason === "refusal" || !res.parsed_output) return triageByRules(p.text);
    return { ...res.parsed_output, source: "ai" };
  } catch (e) {
    console.error("triage failed", (e as Error).message);
    return triageByRules(p.text);
  }
}
