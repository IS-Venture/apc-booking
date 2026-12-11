import type { Role } from "@/db/schema";

export type Permission =
  | "today" | "calendar.view" | "calendar.edit" | "calendar.own" | "clients" | "inbox" | "inbox.reply"
  | "brides" | "quotes" | "payments.view" | "payments.record" | "settings" | "pricing" | "reports" | "users" | "timeoff.own"
  /** artist commissions and weekly payouts */
  | "payouts";

/**
 * Default access of each role. Admin and quoter users can be given their own set
 * (staff_users.permissions, 0016_staff_permissions.sql); owner and artist are fixed.
 * Keep in sync with app.role_permissions() in that migration (an integration test checks).
 */
export const ROLE_DEFAULTS: Record<Role, readonly Permission[]> = {
  owner: ["today", "calendar.view", "calendar.edit", "clients", "inbox", "inbox.reply", "brides", "quotes", "payments.view", "payments.record", "settings", "pricing", "reports", "users", "payouts"],
  admin: ["today", "calendar.view", "calendar.edit", "clients", "inbox", "inbox.reply", "brides", "quotes", "payments.view", "payments.record"],
  quoter: ["today", "calendar.view", "clients", "inbox", "brides", "quotes", "payments.view", "pricing"],
  artist: ["calendar.own", "timeoff.own"],
};

/** Roles whose access can be set per user. */
export const CUSTOM_ROLES: readonly Role[] = ["admin", "quoter"];

/**
 * What can be switched on or off for an office user, grouped as the editor shows it.
 * "today" is always on (it is their home page); calendar.own and timeoff.own are for artists.
 */
export const PERMISSION_GROUPS: { label: string; items: { perm: Permission; label: string; hint?: string }[] }[] = [
  { label: "Agenda", items: [
    { perm: "calendar.view", label: "Ver el calendario" },
    { perm: "calendar.edit", label: "Crear, mover y cancelar citas" },
  ] },
  { label: "Clientes y mensajes", items: [
    { perm: "clients", label: "Clientes" },
    { perm: "inbox", label: "Ver mensajes" },
    { perm: "inbox.reply", label: "Responder mensajes", hint: "También respuestas rápidas" },
  ] },
  { label: "Novias", items: [
    { perm: "brides", label: "Novias" },
    { perm: "quotes", label: "Cotizaciones" },
    { perm: "pricing", label: "Precios de novia", hint: "Paquetes, destinos, temporadas y traslados" },
  ] },
  { label: "Dinero", items: [
    { perm: "payments.view", label: "Ver pagos" },
    { perm: "payments.record", label: "Registrar pagos" },
    { perm: "reports", label: "Reportes" },
    { perm: "payouts", label: "Comisiones y pagos a artistas" },
  ] },
  { label: "Estudio", items: [
    { perm: "settings", label: "Ajustes del estudio", hint: "Servicios, artistas, horarios, reglas y textos" },
    { perm: "users", label: "Usuarios y accesos", hint: "Puede agregar usuarios y cambiar sus accesos (no dueñas)" },
  ] },
];

export const ASSIGNABLE: readonly Permission[] = PERMISSION_GROUPS.flatMap((g) => g.items.map((i) => i.perm));

/** Doing something implies seeing it. */
const IMPLIES: Partial<Record<Permission, Permission[]>> = {
  "calendar.edit": ["calendar.view"],
  "inbox.reply": ["inbox"],
  "payments.record": ["payments.view"],
};

/** Cleans a chosen set for an office user: only assignable permissions, implied ones added, "today" always on. */
export function normalizePermissions(input: readonly string[]): Permission[] {
  const set = new Set<Permission>(["today"]);
  for (const p of input) {
    if (!(ASSIGNABLE as readonly string[]).includes(p)) continue;
    set.add(p as Permission);
    for (const q of IMPLIES[p as Permission] ?? []) set.add(q);
  }
  return [...ROLE_DEFAULTS.owner, ...ASSIGNABLE].filter((p, i, a) => a.indexOf(p) === i && set.has(p));
}

/** The access a user really has: the role's defaults unless an office user has their own set. */
export function effectivePermissions(role: Role, custom: readonly string[] | null | undefined): Permission[] {
  if (custom && CUSTOM_ROLES.includes(role)) return normalizePermissions(custom);
  return [...ROLE_DEFAULTS[role]];
}

/** Anything with the access list of a signed-in staff member (lib/auth/session.ts Staff). */
export type HasPermissions = { permissions: readonly Permission[] };

export function can(who: HasPermissions | null | undefined, p: Permission): boolean {
  return !!who && who.permissions.includes(p);
}

/** Merging two client records moves appointments, chats and payments, so it needs all three. */
export function canMergeClients(who: HasPermissions | null | undefined): boolean {
  return can(who, "clients") && can(who, "calendar.edit") && can(who, "inbox.reply") && can(who, "payments.record");
}

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Dueña",
  admin: "Administración",
  quoter: "Cotizaciones",
  artist: "Artista",
};

/** First page a user may open after signing in. */
export function homeFor(who: HasPermissions & { role: Role }): string {
  if (who.role === "artist") return "/calendar";
  return can(who, "today") ? "/today" : "/calendar";
}
