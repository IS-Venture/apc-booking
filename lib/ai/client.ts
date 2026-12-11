import "server-only";
import Anthropic from "@anthropic-ai/sdk";

let client: Anthropic | null | undefined;

/** Returns null when no API key is set: every AI feature then falls back to rules/templates. */
export function anthropic(): Anthropic | null {
  if (client === undefined) client = process.env.ANTHROPIC_API_KEY ? new Anthropic({ maxRetries: 3 }) : null;
  return client;
}

export function aiConfigured(): boolean {
  return !!process.env.ANTHROPIC_API_KEY;
}

export function textOf(content: { type: string }[]): string {
  return content.filter((b): b is { type: "text"; text: string } => b.type === "text").map((b) => b.text).join("").trim();
}
