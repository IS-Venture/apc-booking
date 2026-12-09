"use server";
import { eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { ENTITIES, coerceEntity, type EntityKey } from "@/lib/admin/entities";
import { back, friendlyError, isRedirect, str } from "@/lib/actions";
import { audit } from "@/lib/audit";
import { SETTING_DEFS, coerceSetting, settingCategory, type SettingKey } from "@/lib/settings";
import { settings, timeOff, workingHours } from "@/db/schema";
import { zonedDateTime } from "@/lib/time";
import type { PgTable } from "drizzle-orm/pg-core";

type AnyTable = PgTable & { id: never };

export async function saveEntity(fd: FormData) {
  const key = str(fd, "_entity") as EntityKey;
  const def = ENTITIES[key];
  const ret = str(fd, "_return") || `/settings/e/${key}`;
  if (!def) back(ret, { error: "Tabla desconocida" });
  const staff = await requireStaff(def.perm);
  const id = str(fd, "_id");
  try {
    const row = coerceEntity(def, fd);
    const table = def.table as unknown as AnyTable & Record<string, unknown>;
    await asStaff(staff.id, async (tx) => {
      if (id) {
        const [before] = await tx.select().from(table).where(eq((table as unknown as { id: never }).id, id as never));
        await tx.update(table).set(row as never).where(eq((table as unknown as { id: never }).id, id as never));
        if ((def as { audit?: boolean }).audit) await audit(tx, staff.id, "update", key, id, before, row);
      } else {
        const [created] = await tx.insert(table).values(row as never).returning();
        if ((def as { audit?: boolean }).audit) await audit(tx, staff.id, "create", key, (created as { id: string }).id, null, row);
      }
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret, { error: friendlyError(e) });
  }
  revalidatePath(ret);
  back(ret, { ok: "Guardado" });
}

export async function deleteEntity(fd: FormData) {
  const key = str(fd, "_entity") as EntityKey;
  const def = ENTITIES[key];
  const ret = str(fd, "_return") || `/settings/e/${key}`;
  const staff = await requireStaff(def.perm);
  const id = str(fd, "_id");
  try {
    const table = def.table as unknown as AnyTable;
    await asStaff(staff.id, async (tx) => {
      const [before] = await tx.select().from(table).where(eq((table as unknown as { id: never }).id, id as never));
      await tx.delete(table).where(eq((table as unknown as { id: never }).id, id as never));
      if ((def as { audit?: boolean }).audit) await audit(tx, staff.id, "delete", key, id, before, null);
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret, { error: `No se pudo borrar: ${friendlyError(e)}. Si está en uso, desactívalo en su lugar.` });
  }
  back(ret, { ok: "Borrado" });
}

export async function saveSettings(fd: FormData) {
  const staff = await requireStaff();
  const group = str(fd, "_group");
  const ret = `/settings/rules?group=${group}`;
  const keys = (Object.keys(SETTING_DEFS) as SettingKey[]).filter((k) => k.startsWith(group + "."));
  const allowed = can(staff.role, "settings") || (can(staff.role, "pricing") && ["bridal", "quotes"].includes(group));
  if (!allowed) back(ret, { error: "Tu rol no puede cambiar estas reglas." });
  try {
    await asStaff(staff.id, async (tx) => {
      for (const k of keys) {
        const def = SETTING_DEFS[k];
        let raw: unknown;
        if (def.type === "boolean") raw = fd.get(k) === "on";
        else if (def.type === "deposit") raw = { type: fd.get(`${k}.type`), value: fd.get(`${k}.value`) };
        else raw = fd.get(k);
        const value = coerceSetting(k, raw);
        await tx.execute(sql`insert into settings (key, value, category) values (${k}, ${JSON.stringify(value)}::jsonb, ${settingCategory(k)})
          on conflict (key) do update set value = excluded.value`);
      }
      await audit(tx, staff.id, "update", "settings", group, null, Object.fromEntries(keys.map((k) => [k, fd.get(k)])));
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret, { error: friendlyError(e) });
  }
  void settings;
  back(ret, { ok: "Reglas guardadas" });
}

/** The on/off switches on the Ajustes index (e.g. "Avisos por correo"). Owner only, boolean settings only. */
export async function toggleSetting(fd: FormData) {
  const staff = await requireStaff("settings");
  const key = str(fd, "key") as SettingKey;
  const ret = str(fd, "ret").startsWith("/settings") ? str(fd, "ret") : "/settings";
  if (!(key in SETTING_DEFS) || SETTING_DEFS[key].type !== "boolean") back(ret, { error: "Ajuste desconocido" });
  const value = str(fd, "value") === "on";
  try {
    await asStaff(staff.id, async (tx) => {
      await tx.execute(sql`insert into settings (key, value, category) values (${key}, ${JSON.stringify(value)}::jsonb, ${settingCategory(key)})
        on conflict (key) do update set value = excluded.value`);
      await audit(tx, staff.id, "update", "settings", key, null, { [key]: value });
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret, { error: friendlyError(e) });
  }
  revalidatePath("/settings");
  back(ret, { ok: value ? "Activado" : "Apagado" });
}

export async function saveHours(fd: FormData) {
  const staff = await requireStaff("settings");
  const artistId = str(fd, "artistId");
  const ret = `/settings/artists/${artistId}`;
  try {
    const rows: { artistId: string; weekday: number; startTime: string; endTime: string }[] = [];
    for (let wd = 0; wd < 7; wd++) {
      for (const slot of [0, 1]) {
        const a = str(fd, `d${wd}_${slot}_start`);
        const b = str(fd, `d${wd}_${slot}_end`);
        if (a && b) {
          if (b <= a && b !== "24:00") throw new Error("La hora final debe ser después de la inicial");
          rows.push({ artistId, weekday: wd, startTime: a, endTime: b });
        }
      }
    }
    await asStaff(staff.id, async (tx) => {
      await tx.delete(workingHours).where(eq(workingHours.artistId, artistId));
      if (rows.length) await tx.insert(workingHours).values(rows);
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret, { error: friendlyError(e) });
  }
  back(ret, { ok: "Horario guardado" });
}

export async function addTimeOff(fd: FormData) {
  const staff = await requireStaff();
  const artistId = str(fd, "artistId") || staff.artistId || "";
  const ret = str(fd, "_return") || `/settings/artists/${artistId}`;
  try {
    const startDate = str(fd, "start_date");
    const endDate = str(fd, "end_date") || startDate;
    const startsAt = zonedDateTime(startDate, str(fd, "start_time") || "00:00");
    const endsAt = zonedDateTime(endDate, str(fd, "end_time") || "24:00");
    if (endsAt <= startsAt) throw new Error("El fin debe ser después del inicio");
    await asStaff(staff.id, (tx) => tx.insert(timeOff).values({ artistId, startsAt, endsAt, kind: str(fd, "kind") || "time_off", reason: str(fd, "reason") || null }));
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret, { error: friendlyError(e) });
  }
  back(ret, { ok: "Bloqueo agregado" });
}

export async function deleteTimeOff(fd: FormData) {
  const staff = await requireStaff();
  const ret = str(fd, "_return") || "/settings";
  try {
    await asStaff(staff.id, (tx) => tx.delete(timeOff).where(eq(timeOff.id, str(fd, "id"))));
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret, { error: friendlyError(e) });
  }
  back(ret, { ok: "Bloqueo eliminado" });
}
