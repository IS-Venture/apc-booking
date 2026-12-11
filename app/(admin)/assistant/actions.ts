"use server";
import type Anthropic from "@anthropic-ai/sdk";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { friendlyError } from "@/lib/actions";
import { getSettings } from "@/lib/settings";
import { aiConfigured } from "@/lib/ai/client";
import { trStaff } from "@/lib/staff-i18n";
import { assistantTurn, MAX_HISTORY_CHARS, type Decision } from "@/lib/assistant/run";
import { applyProposal, readProposal } from "@/lib/assistant/proposals";
import type { AssistantMode, ChatItem } from "@/lib/assistant/types";

async function context() {
  const staff = await requireStaff();
  const s = await asStaff(staff.id, (tx) => getSettings(tx));
  const mode = (aiConfigured() ? s["ai.assistant_mode"] : "off") as AssistantMode;
  return { staff, s, mode };
}

/** One question to the assistant. The conversation lives in the browser and comes back with each question. */
export async function askAssistant(history: Anthropic.Beta.BetaMessageParam[], text: string, decisions: Decision[]): Promise<{ ok: true; history: Anthropic.Beta.BetaMessageParam[]; items: ChatItem[] } | { ok: false; error: string }> {
  const { staff, s, mode } = await context();
  const L = staff.language;
  if (mode === "off") return { ok: false, error: trStaff("El asistente está apagado (Ajustes → Reglas → Asistente de IA).", L) };
  const q = text.trim().slice(0, 4000);
  if (!q) return { ok: false, error: trStaff("Escribe una pregunta.", L) };
  if (!Array.isArray(history) || JSON.stringify(history).length > MAX_HISTORY_CHARS) return { ok: false, error: trStaff("La conversación es muy larga: empieza una nueva.", L) };
  try {
    const r = await assistantTurn({
      who: staff, mode, model: s["ai.assistant_model"] || "claude-opus-5-5", studio: s["studio.name"], history, text: q,
      decisions: (Array.isArray(decisions) ? decisions : []).slice(0, 20).map((d) => ({ title: String(d.title).slice(0, 300), accepted: !!d.accepted, result: d.result ? String(d.result).slice(0, 300) : undefined })),
    });
    return { ok: true, ...r };
  } catch (e) {
    console.error("assistant failed", (e as Error).message);
    return { ok: false, error: trStaff("El asistente no pudo responder. Intenta de nuevo en un momento.", L) };
  }
}

/** The staff member pressed Aceptar on a proposal: apply it as them, with the same checks as the app's forms. */
export async function acceptProposal(token: string, notify: boolean): Promise<{ ok: boolean; message: string }> {
  const { staff, mode } = await context();
  if (mode !== "on") return { ok: false, message: trStaff("El asistente no puede hacer cambios: está en solo consultas o apagado.", staff.language) };
  try {
    const { id, action } = await readProposal(token, staff.id);
    const r = await asStaff(staff.id, (tx) => applyProposal(tx, staff, id, action, { notify }));
    for (const p of r.paths) revalidatePath(p);
    return { ok: true, message: r.message };
  } catch (e) {
    return { ok: false, message: trStaff(friendlyError(e), staff.language) };
  }
}
