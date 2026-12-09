import type { Role } from "@/db/schema";

export type Permission =
  | "today" | "calendar.view" | "calendar.edit" | "calendar.own" | "clients" | "inbox" | "inbox.reply"
  | "brides" | "quotes" | "payments.view" | "payments.record" | "settings" | "pricing" | "reports" | "users" | "timeoff.own"
  /** artist commissions and weekly payouts */
  | "payouts";

const MATRIX: Record<Role, Permission[]> = {
  owner: ["today", "calendar.view", "calendar.edit", "clients", "inbox", "inbox.reply", "brides", "quotes", "payments.view", "payments.record", "settings", "pricing", "reports", "users", "payouts"],
  admin: ["today", "calendar.view", "calendar.edit", "clients", "inbox", "inbox.reply", "brides", "quotes", "payments.view", "payments.record"],
  quoter: ["today", "calendar.view", "clients", "inbox", "brides", "quotes", "payments.view", "pricing"],
  artist: ["calendar.own", "timeoff.own"],
};

export function can(role: Role | undefined | null, p: Permission): boolean {
  return !!role && MATRIX[role].includes(p);
}

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Dueña",
  admin: "Administración",
  quoter: "Cotizaciones",
  artist: "Artista",
};

export function homeFor(role: Role): string {
  return role === "artist" ? "/calendar" : "/today";
}
