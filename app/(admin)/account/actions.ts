"use server";
import { requireStaff, checkPassword, hasPassword, logout, refreshSession, removePassword, storePassword } from "@/lib/auth/session";
import { redirect } from "next/navigation";
import { passwordProblem } from "@/lib/auth/password";
import { isLimited, recordAttempt } from "@/lib/auth/rate-limit";
import { clientIp } from "@/lib/auth/session";
import { back } from "@/lib/actions";
import { db } from "@/lib/db";

const PAGE = "/account";

/** Sets or changes the signed-in person's password. Changing one needs the current password. */
export async function savePassword(fd: FormData) {
  const staff = await requireStaff();
  const current = String(fd.get("current") ?? "");
  const password = String(fd.get("password") ?? "");
  const again = String(fd.get("password2") ?? "");
  if (await hasPassword(staff.id)) {
    const ip = await clientIp();
    if (await isLimited(db, "password", { email: staff.email, ip })) back(PAGE, { error: "Demasiados intentos. Espera 15 minutos y vuelve a intentarlo." });
    const ok = await checkPassword(staff.id, current);
    await recordAttempt(db, "password", { email: staff.email, ip, ok });
    if (!ok) back(PAGE, { error: "La contraseña actual no es correcta." });
  }
  if (password !== again) back(PAGE, { error: "Las contraseñas no coinciden." });
  const problem = passwordProblem(password, { email: staff.email, name: staff.name });
  if (problem) back(PAGE, { error: problem });
  await storePassword(staff.id, password);
  // the new session version signs out other devices; keep this one signed in
  await refreshSession(staff.id);
  back(PAGE, { ok: "Contraseña guardada" });
}

/** Removes the password: from then on the person signs in only with the emailed link. */
export async function deletePassword() {
  const staff = await requireStaff();
  await removePassword(staff.id);
  back(PAGE, { ok: "Contraseña quitada. Entra con el enlace al correo." });
}

/** Signs out from this device (the "Cerrar sesión" button on Mi cuenta). */
export async function signOutHere() {
  await logout();
  redirect("/login");
}
