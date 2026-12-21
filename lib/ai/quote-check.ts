import "server-only";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { anthropic } from "./client";

export type QuoteIssue = { severity: "error" | "warning" | "info"; message: string };
type Line = { kind: string; labelEs: string; qty: number; unitCents: number; optional: boolean; selected: boolean };
export type QuoteCheckInput = {
  inquiry: {
    /** the bride's artist and the artist she asked for (null = any artist of the team) */
    artist: string | null; requestedArtist: string | null; requestedArtistFree: boolean | null;
    weddingDate: string; extraSocials: number; hairInterest: string; readyByTime: string | null; destination: string | null; requiresTravel: boolean; needsFlight: boolean };
  quote: { totalCents: number; validUntil: string | null; flags: string[] };
  lines: Line[];
  today: string;
  /** her artist is still free on the date */
  dateAvailable: boolean | null;
  /** what is still missing in her team (texts from lib/bridal/service issueText) */
  teamIssues?: string[];
  /** names of the artists assigned now for the additional socials and hair (the quote's lines name them) */
  team?: { socials: string[]; hair: string | null };
};

/** Rule checks that always run (no AI needed). */
export function checkQuoteRules(i: QuoteCheckInput): QuoteIssue[] {
  const out: QuoteIssue[] = [];
  const has = (k: string) => i.lines.some((l) => l.kind === k && (!l.optional || l.selected));
  if (!has("package")) out.push({ severity: "error", message: "No hay línea de paquete." });
  if (i.quote.totalCents <= 0) out.push({ severity: "error", message: "El total es cero o negativo." });
  if (i.inquiry.weddingDate < i.today) out.push({ severity: "error", message: "La fecha de la boda ya pasó." });
  if (i.quote.validUntil && i.quote.validUntil < i.today) out.push({ severity: "warning", message: "La vigencia ya venció: actualízala antes de enviar." });
  if (i.dateAvailable === false) out.push({ severity: "error", message: "La artista de la novia ya no está libre en esa fecha." });
  for (const t of i.teamIssues ?? []) out.push({ severity: "error", message: t });
  if (i.inquiry.requestedArtist && i.inquiry.artist && i.inquiry.requestedArtist !== i.inquiry.artist) {
    out.push({ severity: i.inquiry.requestedArtistFree ? "warning" : "info", message: i.inquiry.requestedArtistFree
      ? `La novia pidió a ${i.inquiry.requestedArtist}, que está libre, y la cotización es con ${i.inquiry.artist}.`
      : `La novia pidió a ${i.inquiry.requestedArtist} (no está libre) y la cotización es con ${i.inquiry.artist}.` });
  }
  if (i.team) {
    const named = (kind: string, name: string) => i.lines.filter((l) => l.kind === kind).every((l) => l.labelEs.includes(name));
    const changed = [...i.team.socials.filter((n) => !named("socials", n)), ...(i.team.hair && !named("hair", i.team.hair) ? [i.team.hair] : [])];
    if (changed.length) out.push({ severity: "warning", message: `Las artistas asignadas cambiaron (${changed.join(", ")}): genera una nueva versión para que la cotización las nombre.` });
  }
  const socials = i.lines.filter((l) => l.kind === "socials").reduce((s, l) => s + l.qty, 0);
  if (i.inquiry.extraSocials > 0 && socials !== i.inquiry.extraSocials) out.push({ severity: "warning", message: `La novia pidió ${i.inquiry.extraSocials} sociales y la cotización tiene ${socials}.` });
  if (i.inquiry.hairInterest === "yes" && !i.lines.some((l) => l.kind === "hair")) out.push({ severity: "warning", message: "La novia quiere peinado y no hay línea de peinado." });
  if (i.inquiry.requiresTravel && !i.lines.some((l) => l.kind === "travel")) out.push({ severity: "warning", message: "El destino requiere traslado y no hay línea de traslado." });
  if (i.quote.flags.includes("travel_manual")) out.push({ severity: "warning", message: "El traslado debe cotizarse a mano (destino sin tarifa)." });
  if (i.quote.flags.includes("hair_manual") && i.lines.some((l) => l.kind === "hair" && l.unitCents === 0)) out.push({ severity: "warning", message: "Peinado solo de sociales: escribe el precio de los peinados." });
  if (i.quote.flags.includes("ready_time_unknown")) out.push({ severity: "info", message: "Falta la hora de estar lista: el hospedaje no se calculó." });
  for (const l of i.lines) {
    if (l.unitCents === 0 && l.kind !== "discount") out.push({ severity: "warning", message: `“${l.labelEs}” está en $0.` });
    if (l.kind === "discount" && l.unitCents > 0) out.push({ severity: "warning", message: `El descuento “${l.labelEs}” es positivo; debería restar.` });
  }
  return out;
}

const AiSchema = z.object({ issues: z.array(z.object({ severity: z.enum(["error", "warning", "info"]), message: z.string().describe("In Mexican Spanish, one sentence") })) });

/** Rules first; then, if AI is configured, a second look for inconsistencies the rules don't cover. */
export async function checkQuote(i: QuoteCheckInput, model: string): Promise<{ issues: QuoteIssue[]; ai: boolean }> {
  const rules = checkQuoteRules(i);
  const ai = anthropic();
  if (!ai) return { issues: rules, ai: false };
  try {
    const res = await ai.messages.parse({
      model, max_tokens: 800, output_config: { format: zodOutputFormat(AiSchema), effort: "low" },
      system: "You review bridal makeup quotes for a studio in Mexico before staff send them. Report only concrete problems: wrong quantities, missing items the inquiry asked for, duplicated lines, labels that don't match the item, odd prices. Do not repeat issues already listed. Return an empty list if it looks fine.",
      messages: [{ role: "user", content: JSON.stringify({ inquiry: i.inquiry, lines: i.lines.map((l) => ({ ...l, unit_pesos: l.unitCents / 100 })), total_pesos: i.quote.totalCents / 100, already_found: rules.map((r) => r.message) }) }],
    });
    return { issues: [...rules, ...(res.parsed_output?.issues ?? [])], ai: true };
  } catch (e) {
    console.error("quote check failed", (e as Error).message);
    return { issues: rules, ai: false };
  }
}
