import Link from "next/link";
import { asc, desc } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { artists, staffUsers, type Role } from "@/db/schema";
import { PageHeader, Flash, Card, Badge } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { CUSTOM_ROLES, PERMISSION_GROUPS, ROLE_DEFAULTS, ROLE_LABELS, effectivePermissions } from "@/lib/auth/permissions";
import { storedPermissions } from "@/lib/admin/staff-users";
import { settingsHref } from "../topics";
import { saveStaffUserAction } from "./actions";
import { AccessFields } from "./access-fields";

type User = typeof staffUsers.$inferSelect;
const ORDER: Role[] = ["owner", "admin", "quoter", "artist"];

export default async function StaffUsersPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("users");
  const sp = await searchParams;
  const { tr, fdt } = await getStaffI18n();
  const { users, artistList } = await asStaff(staff.id, async (tx) => ({
    users: await tx.select().from(staffUsers).orderBy(desc(staffUsers.active), asc(staffUsers.name)),
    artistList: await tx.select({ id: artists.id, name: artists.name }).from(artists).orderBy(asc(artists.sort), asc(artists.name)),
  }));
  users.sort((a, b) => Number(b.active) - Number(a.active) || ORDER.indexOf(a.role) - ORDER.indexOf(b.role) || a.name.localeCompare(b.name));
  const isOwner = staff.role === "owner";
  const labelOf = new Map(PERMISSION_GROUPS.flatMap((g) => g.items.map((i) => [i.perm, i.label] as const)));

  function access(u: User) {
    if (u.role === "owner") return <span className="text-muted"><T>Todo</T></span>;
    if (u.role === "artist") return <span className="text-muted"><T>Su agenda</T></span>;
    const perms = effectivePermissions(u.role, u.permissions).filter((p) => labelOf.has(p));
    const own = storedPermissions(u.role, u.permissions ?? ROLE_DEFAULTS[u.role]) !== null;
    return (
      <span className="block max-w-md">
        {own ? <Badge tone="accent"><T>Personalizado</T></Badge> : <Badge><T>Del rol</T></Badge>}{" "}
        <span className="text-xs text-muted">{perms.map((p) => tr(labelOf.get(p)!)).join(", ") || tr("Solo Hoy")}</span>
      </span>
    );
  }

  return (
    <>
      <PageHeader title="Usuarios y accesos"
        subtitle="Agrega a las personas de la oficina y elige qué puede ver o hacer cada una. Entran con un enlace a su correo. Desactiva el usuario el día que alguien se va."
        actions={<Link href={settingsHref("studio")} className="btn"><T>← Ajustes</T></Link>} />
      <Flash sp={sp} />

      <Card title={tr("Agregar usuario")} className="mb-4">
        <UserForm artists={artistList} canAssignOwner={isOwner} />
      </Card>

      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr><th><T>Nombre</T></th><th><T>Rol</T></th><th><T>Acceso</T></th><th><T>Último acceso</T></th><th className="w-24" /></tr>
          </thead>
          <tbody>
            {users.map((u) => {
              const editable = isOwner || u.role !== "owner";
              return (
                <tr key={u.id} className={u.active ? "" : "opacity-60"}>
                  <td>
                    <div className="font-medium">{u.name}{u.id === staff.id && <span className="text-muted"> · <T>tú</T></span>}</div>
                    <div className="text-xs text-muted">{u.email}</div>
                  </td>
                  <td>
                    <T>{ROLE_LABELS[u.role]}</T>
                    {u.role === "artist" && u.artistId && <div className="text-xs text-muted">{artistList.find((a) => a.id === u.artistId)?.name}</div>}
                    {!u.active && <div><Badge><T>Inactivo</T></Badge></div>}
                  </td>
                  <td>{access(u)}</td>
                  <td className="whitespace-nowrap text-xs text-muted">{u.lastLoginAt ? fdt(u.lastLoginAt) : tr("Nunca")}</td>
                  <td className="text-right">
                    {editable && (
                      <details className="group">
                        <summary className="btn btn-sm cursor-pointer list-none"><T>Editar</T></summary>
                        <div className="fixed inset-0 z-20 flex items-start justify-center overflow-y-auto bg-black/30 p-4 sm:p-6 group-open:flex">
                          <div className="card w-full max-w-3xl p-5 text-left">
                            <h3 className="mb-3 text-xl">{u.name}</h3>
                            <UserForm user={u} artists={artistList} canAssignOwner={isOwner} />
                            <a href="/settings/users" className="link mt-3 inline-block text-xs"><T>Cerrar</T></a>
                          </div>
                        </div>
                      </details>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function UserForm({ user, artists, canAssignOwner }: { user?: User; artists: { id: string; name: string }[]; canAssignOwner: boolean }) {
  const role: Role = user?.role ?? "admin";
  const perms = effectivePermissions(role, user?.permissions);
  const prefix = user?.id ?? "new";
  return (
    <form action={saveStaffUserAction} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {user && <input type="hidden" name="id" value={user.id} />}
      <label className="block">
        <span className="label"><T>Nombre</T> *</span>
        <input name="name" defaultValue={user?.name ?? ""} className="input" required />
      </label>
      <label className="block">
        <span className="label"><T>Correo</T> *</span>
        <input name="email" type="email" defaultValue={user?.email ?? ""} className="input" required autoComplete="off" />
      </label>
      <AccessFields role={role} permissions={CUSTOM_ROLES.includes(role) ? perms : ROLE_DEFAULTS[role]} artistId={user?.artistId ?? null}
        artists={artists} canAssignOwner={canAssignOwner} idPrefix={prefix} />
      <label className="flex items-center gap-2 text-sm">
        <input name="active" type="checkbox" defaultChecked={user ? user.active : true} className="size-4 accent-primary" />
        <T>Activo (puede entrar)</T>
      </label>
      <div className="sm:col-span-2 lg:col-span-3">
        <SubmitButton className="btn-primary">{user ? <T>Guardar cambios</T> : <T>Agregar</T>}</SubmitButton>
      </div>
    </form>
  );
}
