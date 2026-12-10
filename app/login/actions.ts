"use server";
import { redirect } from "next/navigation";
import { clientIp, createLoginToken, loginWithPassword, resetPasswordWithToken } from "@/lib/auth/session";
import { homeFor } from "@/lib/auth/permissions";
import { passwordProblem } from "@/lib/auth/password";
import { isLimited, recordAttempt } from "@/lib/auth/rate-limit";
import { sendTemplateEmail } from "@/lib/notifications/email";
import { appUrl, back, str } from "@/lib/actions";
import { normalizeEmail } from "@/lib/clients/normalize";
import { db } from "@/lib/db";

const LIMITED = "Demasiados intentos. Espera 15 minutos y vuelve a intentarlo.";

/** Emails a sign-in link (purpose login) or a link to choose a new password (purpose reset). */
async function sendLink(fd: FormData, kind: "link" | "reset") {
  const page = kind === "link" ? "/login?mode=link" : "/login?mode=reset";
  const email = normalizeEmail(str(fd, "email"));
  if (!email) back(page, { error: "Escribe un correo válido." });
  const ip = await clientIp();
  if (await isLimited(db, kind, { email, ip })) back(page, { error: LIMITED });
  await recordAttempt(db, kind, { email, ip, ok: true });
  const t = await createLoginToken(email, kind === "link" ? "login" : "password_reset");
  const sent = `/login?sent=${kind}`;
  if (t) {
    const url = appUrl(kind === "link" ? `/auth/callback?token=${encodeURIComponent(t.token)}` : `/login/reset?token=${encodeURIComponent(t.token)}`);
    await sendTemplateEmail(kind === "link" ? "login_link" : "password_reset", email, { name: t.name, url }, t.language);
    if (!process.env.RESEND_API_KEY && process.env.NODE_ENV !== "production") {
      back(`${sent}&dev_link=${encodeURIComponent(url)}`, {});
    }
  }
  // Same answer for unknown emails, so the form does not reveal who has an account.
  back(sent, {});
}

export async function requestLink(fd: FormData) {
  await sendLink(fd, "link");
}

export async function requestReset(fd: FormData) {
  await sendLink(fd, "reset");
}

export async function passwordLogin(fd: FormData) {
  const email = normalizeEmail(str(fd, "email"));
  const password = String(fd.get("password") ?? "");
  if (!email || !password) back("/login", { error: "Escribe tu correo y tu contraseña." });
  const r = await loginWithPassword(email, password, await clientIp());
  if (!r.ok) back("/login", { error: r.reason === "limited" ? LIMITED : "Correo o contraseña incorrectos." });
  redirect(homeFor(r.staff.role));
}

export async function resetPassword(fd: FormData) {
  const token = str(fd, "token");
  const password = String(fd.get("password") ?? "");
  const again = String(fd.get("password2") ?? "");
  const page = `/login/reset?token=${encodeURIComponent(token)}`;
  if (password !== again) back(page, { error: "Las contraseñas no coinciden." });
  const problem = passwordProblem(password);
  if (problem) back(page, { error: problem });
  const staff = await resetPasswordWithToken(token, password);
  if (!staff) back("/login?mode=reset", { error: "El enlace venció o ya se usó. Pide uno nuevo." });
  redirect(`${homeFor(staff.role)}?ok=${encodeURIComponent("Contraseña guardada")}`);
}
