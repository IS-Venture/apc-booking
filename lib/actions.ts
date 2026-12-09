import "server-only";
import { redirect } from "next/navigation";
import { isCheckViolation, isOverlapViolation, isRlsViolation, isUniqueViolation } from "./db";

/** Redirect back with a flash message (?ok= / ?error=). */
export function back(path: string, msg: { ok?: string; error?: string }): never {
  const u = new URL(path, "http://x");
  u.searchParams.delete("ok");
  u.searchParams.delete("error");
  if (msg.ok) u.searchParams.set("ok", msg.ok);
  if (msg.error) u.searchParams.set("error", msg.error);
  redirect(u.pathname + u.search);
}

export function friendlyError(e: unknown): string {
  if (isOverlapViolation(e)) return "Ese horario se cruza con otra cita de la misma artista.";
  if (isUniqueViolation(e)) return "Ya existe un registro con esos datos (teléfono, usuario o clave repetidos).";
  if (isRlsViolation(e)) return "Tu rol no tiene permiso para hacer este cambio.";
  if (isCheckViolation(e, "service_prices_one_target")) return "Elige una artista o un nivel, no ambos.";
  if (e instanceof Error) return e.message;
  return "Ocurrió un error inesperado.";
}

/** Next's redirect() throws a special error that must propagate. */
export function isRedirect(e: unknown): boolean {
  const d = (e as { digest?: string })?.digest;
  return typeof d === "string" && d.startsWith("NEXT_REDIRECT");
}

export function str(fd: FormData, k: string): string {
  const v = fd.get(k);
  return typeof v === "string" ? v.trim() : "";
}
export function strOrNull(fd: FormData, k: string): string | null {
  return str(fd, k) || null;
}
export function int(fd: FormData, k: string, def = 0): number {
  const v = Number(str(fd, k));
  return Number.isFinite(v) && str(fd, k) !== "" ? Math.round(v) : def;
}
export function bool(fd: FormData, k: string): boolean {
  const v = fd.get(k);
  return v === "on" || v === "true" || v === "1";
}

export { appUrl } from "./actions-shared";
