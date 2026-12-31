import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { asStaff } from "../db";
import { getSettings } from "../settings";
import { aiConfigured } from "../ai/client";
import { trStaff } from "../staff-i18n";
import type { Staff } from "../auth/session";
import { assistantStep, explainError, MAX_HISTORY_CHARS, type Decision } from "./run";
import { MAX_PHOTO_TOTAL_CHARS, photoChars, readPhotos } from "./photos";
import type { AssistantMode, ChatItem } from "./types";

export type AskInput = { history: Anthropic.Beta.BetaMessageParam[]; text: string | null; photos?: unknown; decisions: Decision[]; step: number };
export type AskResult =
  | { ok: true; history: Anthropic.Beta.BetaMessageParam[]; items: ChatItem[]; done: boolean }
  | { ok: false; error: string; retryAfterSec?: number };

export async function assistantMode(staffId: string) {
  const s = await asStaff(staffId, (tx) => getSettings(tx));
  return { s, mode: (aiConfigured() ? s["ai.assistant_mode"] : "off") as AssistantMode };
}

/**
 * One step of the assistant: with text a new question, without it the next step of the current one.
 * The conversation lives in the browser and comes back with each call, so check everything in it.
 */
export async function askStep(staff: Staff, input: AskInput, onText?: (delta: string) => void): Promise<AskResult> {
  const { s, mode } = await assistantMode(staff.id);
  const L = staff.language;
  if (mode === "off") return { ok: false, error: trStaff("El asistente está apagado (Ajustes → Reglas → Asistente de IA).", L) };
  const q = typeof input.text === "string" ? input.text.trim().slice(0, 4000) : undefined;
  const photos = q === undefined ? [] : readPhotos(input.photos);
  if (!photos) return { ok: false, error: trStaff("No se pudieron leer las fotos. Vuelve a adjuntarlas.", L) };
  if (q === "" && !photos.length) return { ok: false, error: trStaff("Escribe una pregunta.", L) };
  const { history, decisions } = input;
  const inPhotos = Array.isArray(history) ? photoChars(history) : 0;
  if (!Array.isArray(history) || JSON.stringify(history).length - inPhotos > MAX_HISTORY_CHARS || inPhotos + photos.reduce((n, x) => n + x.data.length, 0) > MAX_PHOTO_TOTAL_CHARS) return { ok: false, error: trStaff("La conversación es muy larga: empieza una nueva.", L) };
  try {
    const r = await assistantStep({
      who: staff, mode, model: s["ai.assistant_model"] || "claude-opus-5-5", studio: s["studio.name"], history, text: q, photos, step: Math.max(0, Math.floor(Number(input.step) || 0)),
      decisions: (Array.isArray(decisions) ? decisions : []).slice(0, 20).map((d) => ({ title: String(d.title).slice(0, 300), accepted: !!d.accepted, result: d.result ? String(d.result).slice(0, 300) : undefined })),
      onText,
    });
    return { ok: true, ...r };
  } catch (e) {
    const status = (e as { status?: number }).status;
    console.error("assistant failed", status ?? "", e instanceof Error ? `${e.name}: ${e.message}` : String(e));
    const x = explainError(e, L);
    return { ok: false, error: x.message, retryAfterSec: x.retryAfterSec };
  }
}
