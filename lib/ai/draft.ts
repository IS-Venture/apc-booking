import "server-only";
import { anthropic, textOf } from "./client";

export type DraftContext = {
  model: string; tone: string; today: string; studio: { name: string; address: string; bookingUrl: string; bridalUrl: string };
  client: { name: string; notes?: string | null; upcoming: string[]; bridal: string[] };
  messages: { direction: "in" | "out"; body: string; at: string }[];
  faq: { q: string; a: string }[];
  facts: string[]; // live facts we computed (e.g. availability for a date) the model may rely on
  intent?: string | null;
  /** Language of the reply: the client's language. Default Spanish. */
  language?: "es" | "en";
};

const SYSTEM = (c: DraftContext) => `You draft replies for the staff of ${c.studio.name}, a bridal and social makeup & hair studio in Guadalajara, Mexico. A person always reviews and sends your draft; you never send anything yourself.

${c.language === "en" ? "The client writes in English: write the reply in English (the tone description below is in Spanish; apply it in English)." : "Write in Mexican Spanish."} Tone: ${c.tone}
Rules:
- Answer only with facts from the FAQ, the studio details and the live facts below. If something is not covered (a price, a policy, availability), say the team will confirm; never invent it.
- Never say a date or time is booked or reserved. Dates are reserved only once the deposit is paid.
- For brides, invite them to fill in the wedding form so we can send a personalized quote: ${c.studio.bridalUrl}
- For social appointments, the client can book and pay the deposit online: ${c.studio.bookingUrl}
- Keep it short: what you would type on WhatsApp, 1-4 sentences. No subject line, no placeholders like [name].
- Output only the message text.

Studio: ${c.studio.name}, ${c.studio.address}. Today is ${c.today}.`;

function userPrompt(c: DraftContext): string {
  const parts = [
    `Client: ${c.client.name}${c.client.notes ? ` (notes: ${c.client.notes})` : ""}`,
    c.client.upcoming.length ? `Upcoming appointments: ${c.client.upcoming.join("; ")}` : "No upcoming appointments.",
    c.client.bridal.length ? `Bridal records: ${c.client.bridal.join("; ")}` : "",
    c.intent ? `Detected intent: ${c.intent}` : "",
    c.facts.length ? `Live facts:\n- ${c.facts.join("\n- ")}` : "",
    `FAQ:\n${c.faq.map((f) => `Q: ${f.q}\nA: ${f.a}`).join("\n\n") || "(none)"}`,
    `Conversation (oldest first):\n${c.messages.map((m) => `${m.direction === "in" ? "Client" : "Studio"} [${m.at}]: ${m.body}`).join("\n")}`,
    "Draft the studio's next reply.",
  ];
  return parts.filter(Boolean).join("\n\n");
}

/** Template answer used when AI is off: the closest FAQ entry, or a friendly holding reply. */
export function draftByRules(c: DraftContext): string {
  const last = [...c.messages].reverse().find((m) => m.direction === "in")?.body.toLowerCase() ?? "";
  const norm = (x: string) => x.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/\W+/);
  const words = new Set(norm(last).filter((w) => w.length > 3));
  let best: { a: string; score: number } | null = null;
  for (const f of c.faq) {
    // matches in the question count double: they say what the entry is about
    const score = 2 * norm(f.q).filter((w) => words.has(w)).length + norm(f.a).filter((w) => words.has(w)).length;
    if (score > (best?.score ?? 0)) best = { a: f.a, score };
  }
  const first = c.client.name && !/^[+@]/.test(c.client.name) ? c.client.name.split(" ")[0] : "";
  const en = c.language === "en";
  const hi = en ? `Hi${first ? ` ${first}` : ""}! Thank you for writing to us.` : `¡Hola${first ? ` ${first}` : ""}! Gracias por escribirnos.`;
  if (c.intent === "bridal_inquiry") return en ? `${hi} To send you a personalized quote, could you fill in this form? ${c.studio.bridalUrl}` : `${hi} Para enviarte una cotización personalizada, ¿nos ayudas llenando este formulario? ${c.studio.bridalUrl}`;
  // FAQ answers are written in Spanish; in English the staff member translates or edits before sending
  if (best && best.score >= 2) return `${hi} ${best.a}`;
  if (c.intent === "booking") return en ? `${hi} You can see available times and book online here: ${c.studio.bookingUrl}` : `${hi} Puedes ver horarios y reservar en línea aquí: ${c.studio.bookingUrl}`;
  return en ? `${hi} We will get back to you in a moment.` : `${hi} En un momento te respondemos.`;
}

export async function draftReply(c: DraftContext): Promise<{ text: string; source: "ai" | "rules" }> {
  const ai = anthropic();
  if (!ai) return { text: draftByRules(c), source: "rules" };
  const base = { model: c.model, max_tokens: 1000, system: SYSTEM(c), messages: [{ role: "user" as const, content: userPrompt(c) }] };
  try {
    // Server-side fallback: if the draft model declines, the API retries on its default fallback model.
    const res = await ai.beta.messages.create({ ...base, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default", output_config: { effort: "low" } });
    const text = textOf(res.content);
    if (res.stop_reason !== "refusal" && text) return { text, source: "ai" };
  } catch (e) {
    console.error("draft (with fallback) failed", (e as Error).message);
    try {
      const res = await ai.messages.create(base);
      const text = textOf(res.content);
      if (res.stop_reason !== "refusal" && text) return { text, source: "ai" };
    } catch (e2) {
      console.error("draft failed", (e2 as Error).message);
    }
  }
  return { text: draftByRules(c), source: "rules" };
}
