"use server";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { submitInquiry } from "@/lib/bridal/inquiry";
import { normalizePhone } from "@/lib/clients/normalize";
import { todayLocal } from "@/lib/time";
import { getSettings } from "@/lib/settings";

export type FormState = { error?: string };

export async function submitBridalForm(_prev: FormState, fd: FormData): Promise<FormState> {
  const g = (k: string) => String(fd.get(k) ?? "").trim();
  // Spam guards: hidden honeypot field and a minimum time on the page.
  if (g("website")) redirect("/novias/gracias");
  const t0 = Number(g("t0") || 0);
  if (!t0 || Date.now() - t0 < 3000) return { error: "Por favor revisa tus datos y vuelve a enviar." };
  const s = await getSettings(db);
  const date = g("weddingDate");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date <= todayLocal()) return { error: "Elige una fecha de boda futura." };
  if (!g("fullName")) return { error: "Escribe tu nombre." };
  if (!normalizePhone(g("phone"))) return { error: "Escribe un WhatsApp válido (10 dígitos)." };
  if (!g("email").includes("@")) return { error: "Escribe un correo válido para enviarte la cotización." };
  if (g("privacy") !== "on") return { error: "Necesitamos tu aceptación del aviso de privacidad." };
  const option = g("option") === "ana_paula" ? "ana_paula" : "team";
  const socials = Math.min(s["bridal.max_extra_socials"], Math.max(0, Math.round(Number(g("extraSocials")) || 0)));
  try {
    await db.transaction((tx) => submitInquiry(tx, {
      fullName: g("fullName"), phone: g("phone"), instagram: g("instagram"), email: g("email"), weddingDate: date, option,
      destinationId: /^[0-9a-f-]{36}$/.test(g("destinationId")) ? g("destinationId") : null, destinationOther: g("destinationOther"), venue: g("venue"),
      readyByTime: /^\d{2}:\d{2}$/.test(g("readyByTime")) ? g("readyByTime") : null, extraSocials: socials,
      hairInterest: (["yes", "unsure", "no"].includes(g("hairInterest")) ? g("hairInterest") : "no") as "yes", howFound: g("howFound"), notes: g("notes"),
    }));
  } catch (e) {
    console.error("bridal form failed", (e as Error).message);
    return { error: "No pudimos guardar tu solicitud. Intenta de nuevo o escríbenos por WhatsApp." };
  }
  redirect("/novias/gracias");
}
