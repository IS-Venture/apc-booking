"use server";
import { redirect } from "next/navigation";
import { db, isOverlapViolation } from "@/lib/db";
import { BookingError, cancelByToken, rescheduleByToken } from "@/lib/booking";

const go = (token: string, q: string) => redirect(`/manage/${token}?${q}`);

export async function rescheduleAction(fd: FormData) {
  const token = String(fd.get("token") ?? "");
  let err = "";
  try {
    await db.transaction((tx) => rescheduleByToken(tx, token, String(fd.get("date") ?? ""), String(fd.get("time") ?? "")));
  } catch (e) {
    err = e instanceof BookingError ? e.message : isOverlapViolation(e) ? "Ese horario se acaba de ocupar." : "No pudimos cambiar la cita.";
  }
  go(token, err ? `error=${encodeURIComponent(err)}` : "ok=moved");
}

export async function cancelAction(fd: FormData) {
  const token = String(fd.get("token") ?? "");
  let err = "";
  try {
    await db.transaction((tx) => cancelByToken(tx, token));
  } catch (e) {
    err = e instanceof BookingError ? e.message : "No pudimos cancelar la cita.";
  }
  go(token, err ? `error=${encodeURIComponent(err)}` : "ok=cancelled");
}
