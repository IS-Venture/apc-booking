"use client";
import { useState } from "react";
import { Opt, T } from "@/components/staff-lang";
import { CUSTOM_ROLES, PERMISSION_GROUPS, ROLE_DEFAULTS, ROLE_LABELS, type Permission } from "@/lib/auth/permissions";
import type { Role } from "@/db/schema";

const IMPLIED_BY: Partial<Record<Permission, Permission>> = {
  "calendar.view": "calendar.edit",
  inbox: "inbox.reply",
  "payments.view": "payments.record",
};

/**
 * Role, linked artist and access checkboxes of one user. Picking a role fills the boxes with
 * that role's defaults; admin and quoter users can then switch single areas on or off.
 */
export function AccessFields({ role: initialRole, permissions, artistId, artists, canAssignOwner, idPrefix }: {
  role: Role;
  /** the user's current access (their own list or the role's defaults) */
  permissions: readonly Permission[];
  artistId: string | null;
  artists: { id: string; name: string }[];
  canAssignOwner: boolean;
  idPrefix: string;
}) {
  const [role, setRole] = useState<Role>(initialRole);
  const [checked, setChecked] = useState<Set<Permission>>(new Set(permissions));
  const custom = CUSTOM_ROLES.includes(role);
  const roles = (Object.keys(ROLE_LABELS) as Role[]).filter((r) => r !== "owner" || canAssignOwner || initialRole === "owner");

  function pickRole(r: Role) {
    setRole(r);
    setChecked(new Set(ROLE_DEFAULTS[r]));
  }
  function toggle(p: Permission, on: boolean) {
    const next = new Set(checked);
    if (on) next.add(p); else next.delete(p);
    // doing something includes seeing it
    if (on && p === "calendar.edit") next.add("calendar.view");
    if (on && p === "inbox.reply") next.add("inbox");
    if (on && p === "payments.record") next.add("payments.view");
    setChecked(next);
  }

  return (
    <>
      <label className="block">
        <span className="label"><T>Rol</T></span>
        <select name="role" value={role} onChange={(e) => pickRole(e.target.value as Role)} className="input">
          {roles.map((r) => <Opt key={r} value={r}>{ROLE_LABELS[r]}</Opt>)}
        </select>
      </label>
      {role === "artist" && (
        <label className="block">
          <span className="label"><T>Artista vinculada</T> *</span>
          <select name="artistId" defaultValue={artistId ?? ""} className="input" required>
            <option value="">—</option>
            {artists.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
      )}
      <div className="sm:col-span-2 lg:col-span-3">
        <span className="label"><T>Acceso</T></span>
        {role === "owner" && <p className="text-sm text-muted"><T>Acceso completo a todo el sistema.</T></p>}
        {role === "artist" && <p className="text-sm text-muted"><T>Solo su agenda, sus bloqueos y las bodas donde participa.</T></p>}
        {custom && (
          <>
            <input type="hidden" name="customAccess" value="1" />
            <div className="grid gap-3 rounded-md border border-line p-3 sm:grid-cols-2 lg:grid-cols-3">
              {PERMISSION_GROUPS.map((g) => (
                <fieldset key={g.label} className="min-w-0">
                  <legend className="mb-1 text-xs font-medium uppercase text-muted"><T>{g.label}</T></legend>
                  {g.items.map((i) => {
                    const id = `${idPrefix}-${i.perm}`;
                    const locked = IMPLIED_BY[i.perm] && checked.has(IMPLIED_BY[i.perm]!);
                    return (
                      <div key={i.perm} className="flex items-start gap-2 py-0.5 text-sm">
                        <input id={id} type="checkbox" name="permissions" value={i.perm} checked={checked.has(i.perm)} disabled={!!locked}
                          onChange={(e) => toggle(i.perm, e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-primary" />
                        {/* a disabled box is not submitted; the implied permission is added again on save */}
                        <label htmlFor={id} className="min-w-0">
                          <T>{i.label}</T>
                          {i.hint && <span className="block text-[11px] text-muted"><T>{i.hint}</T></span>}
                        </label>
                      </div>
                    );
                  })}
                </fieldset>
              ))}
            </div>
            <p className="mt-1 text-[11px] text-muted"><T>Al cambiar el rol se marcan los accesos de ese rol; luego puedes ajustarlos uno por uno. Hoy siempre está incluido.</T></p>
          </>
        )}
      </div>
    </>
  );
}
