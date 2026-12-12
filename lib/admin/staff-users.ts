/** Adding and editing staff users and their access (Ajustes → Usuarios y accesos). */
import { and, eq, ne, sql } from "drizzle-orm";
import type { Executor } from "../db";
import { staffUsers, type Role } from "@/db/schema";
import { audit } from "../audit";
import { CUSTOM_ROLES, ROLE_DEFAULTS, can, normalizePermissions, type HasPermissions } from "../auth/permissions";

export type StaffUserInput = {
  id?: string | null;
  name: string;
  email: string;
  role: Role;
  artistId?: string | null;
  active: boolean;
  /** chosen access for admin/quoter users; ignored for owner and artist */
  permissions?: readonly string[];
};

export type Actor = HasPermissions & { id: string; role: Role };

const ROLES: Role[] = ["owner", "admin", "quoter", "artist"];

/**
 * What is stored in staff_users.permissions: null (the role's defaults) for owner and artist,
 * and for an office user whose choice equals the defaults; otherwise the cleaned list.
 */
export function storedPermissions(role: Role, chosen: readonly string[] | undefined): string[] | null {
  if (!CUSTOM_ROLES.includes(role) || chosen === undefined) return null;
  const list = normalizePermissions(chosen);
  const defaults = normalizePermissions(ROLE_DEFAULTS[role]);
  return list.length === defaults.length && list.every((p) => defaults.includes(p)) ? null : list;
}

/** Creates or updates a staff user. Throws an Error with a message for the person on a rule break. */
export async function saveStaffUser(ex: Executor, actor: Actor, input: StaffUserInput): Promise<string> {
  if (!can(actor, "users")) throw new Error("No tienes acceso a usuarios.");
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  if (!name) throw new Error("Escribe el nombre.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Escribe un correo válido.");
  if (!ROLES.includes(input.role)) throw new Error("Rol desconocido.");
  if (input.role === "artist" && !input.artistId) throw new Error("Elige la artista de este usuario.");

  const [before] = input.id ? await ex.select().from(staffUsers).where(eq(staffUsers.id, input.id)) : [];
  if (input.id && !before) throw new Error("Usuario no encontrado.");
  if (actor.role !== "owner" && (input.role === "owner" || before?.role === "owner")) throw new Error("Solo una dueña puede agregar o cambiar a una dueña.");
  if (before && before.id === actor.id) {
    if (!input.active) throw new Error("No puedes desactivar tu propio usuario.");
    const next = input.role === "owner" ? ROLE_DEFAULTS.owner : storedPermissions(input.role, input.permissions) ?? ROLE_DEFAULTS[input.role];
    if (!next.includes("users")) throw new Error("No puedes quitarte el acceso a usuarios. Pide a otra persona con ese acceso que lo haga.");
  }

  if (await emailTaken(ex, email, before?.id)) throw new Error("Ya hay un usuario con ese correo.");

  const row = {
    name, email, role: input.role, active: input.active,
    artistId: input.role === "artist" ? input.artistId ?? null : null,
    permissions: storedPermissions(input.role, input.permissions),
  };
  let id: string;
  if (before) {
    await ex.update(staffUsers).set(row).where(eq(staffUsers.id, before.id));
    id = before.id;
    await audit(ex, actor.id, "update", "staff_users", id, pick(before), row);
  } else {
    const [created] = await ex.insert(staffUsers).values(row).returning({ id: staffUsers.id });
    id = created.id;
    await audit(ex, actor.id, "create", "staff_users", id, null, row);
  }
  await ensureActiveOwner(ex);
  return id;
}

/** The studio must keep at least one active owner, or nobody could manage users and settings. */
export async function ensureActiveOwner(ex: Executor) {
  const [r] = await ex.select({ n: sql<number>`count(*)::int` }).from(staffUsers).where(and(eq(staffUsers.role, "owner"), eq(staffUsers.active, true)));
  if (!r?.n) throw new Error("Debe quedar al menos una dueña activa.");
}

/** True when another active user already uses this email (the unique index is case-insensitive). */
export async function emailTaken(ex: Executor, email: string, exceptId?: string | null) {
  const where = sql`lower(${staffUsers.email}) = ${email.trim().toLowerCase()}`;
  const [r] = await ex.select({ id: staffUsers.id }).from(staffUsers).where(exceptId ? and(where, ne(staffUsers.id, exceptId)) : where);
  return !!r;
}

function pick(u: typeof staffUsers.$inferSelect) {
  return { name: u.name, email: u.email, role: u.role, active: u.active, artistId: u.artistId, permissions: u.permissions };
}
