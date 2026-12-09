"use server";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { bookOnline, BookingError } from "@/lib/booking";
import { isOverlapViolation } from "@/lib/db";
import { normalizePhone } from "@/lib/clients/normalize";

export async function bookAction(_prev: { error?: string }, fd: FormData): Promise<{ error?: string }> {
  const g = (k: string) => String(fd.get(k) ?? "").trim();
  if (g("website")) redirect("/reservar");
  if (!g("fullName")) return { error: "Escribe tu nombre." };
  if (!normalizePhone(g("phone"))) return { error: "Escribe un WhatsApp válido." };
  if (!g("email").includes("@")) return { error: "Escribe tu correo para enviarte la confirmación." };
  if (g("policy") !== "on") return { error: "Acepta la política de cancelación para continuar." };
  let dest = "";
  try {
    const r = await db.transaction((tx) => bookOnline(tx, {
      serviceId: g("serviceId"), date: g("date"), time: g("time"), artistId: g("artistId") || null,
      fullName: g("fullName"), phone: g("phone"), email: g("email"), instagram: g("instagram"), notes: g("notes"),
    }));
    dest = r.payToken ? `/pay/${r.payToken}` : `/manage/${r.manageToken}?new=1`;
  } catch (e) {
    if (e instanceof BookingError) return { error: e.message };
    if (isOverlapViolation(e)) return { error: "Alguien acaba de tomar ese horario. Elige otro, por favor." };
    console.error("booking failed", (e as Error).message);
    return { error: "No pudimos completar la reserva. Intenta de nuevo." };
  }
  redirect(dest);
}
