"use server";
import { and, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { ENTITIES, coerceEntity, type EntityKey } from "@/lib/admin/entities";
import { back, friendlyError, isRedirect, str } from "@/lib/actions";
import { audit } from "@/lib/audit";
import { SETTING_DEFS, coerceSetting, settingCategory, type SettingKey } from "@/lib/settings";
import { artistBridal, artists, servicePrices, settings, staffUsers, timeOff, workingHours } from "@/db/schema";
import { countUpcoming, deactivateArtist, deactivateArtistLogins, reassignUpcoming } from "@/lib/admin/artist-offboarding";
import type { Executor } from "@/lib/db";
import { deleteArtistPhoto, saveArtistPhoto } from "@/lib/storage";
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
        const switchedOff = key === "artists" && (before as { active?: boolean })?.active === true && (row as { active?: boolean }).active === false;
        if (switchedOff) {
          const n = await countUpcoming(tx, id);
          if (n > 0) throw new Error(`Esta artista tiene ${n} citas próximas. Ábrela (Ajustes → su ficha) para moverlas antes de desactivarla.`);
        }
        await tx.update(table).set(row as never).where(eq((table as unknown as { id: never }).id, id as never));
        if ((def as { audit?: boolean }).audit) await audit(tx, staff.id, "update", key, id, before, row);
        if (switchedOff) await deactivateArtistLogins(tx, id, staff.id);
      } else {
        const [created] = await tx.insert(table).values(row as never).returning();
        if ((def as { audit?: boolean }).audit) await audit(tx, staff.id, "create", key, (created as { id: string }).id, null, row);
      }
      if (key === "staff_users") await ensureActiveOwner(tx);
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
      if (key === "staff_users") await ensureActiveOwner(tx);
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret, { error: `No se pudo borrar: ${friendlyError(e)}. Si está en uso, desactívalo en su lugar.` });
  }
  back(ret, { ok: "Borrado" });
}

/** The studio must keep at least one active owner, or nobody could manage users and settings. */
async function ensureActiveOwner(ex: Executor) {
  const [r] = await ex.select({ n: sql<number>`count(*)::int` }).from(staffUsers).where(and(eq(staffUsers.role, "owner"), eq(staffUsers.active, true)));
  if (!r?.n) throw new Error("Debe quedar al menos una dueña activa.");
}

/** Moves every upcoming appointment of an artist to another one (when she leaves). */
export async function reassignArtistAppointments(fd: FormData) {
  const staff = await requireStaff("settings");
  const artistId = str(fd, "artistId");
  const ret = `/settings/artists/${artistId}?s=baja#baja`;
  const toId = str(fd, "toArtistId");
  if (!toId) back(ret, { error: "Elige a qué artista pasan las citas." });
  try {
    const r = await asStaff(staff.id, (tx) => reassignUpcoming(tx, artistId, toId, { staffId: staff.id, reason: str(fd, "reason") || null, notify: fd.get("notify") === "on" }));
    revalidatePath("/calendar");
    if (r.skipped.length) back(ret, { error: `Citas movidas: ${r.moved.length}. No se pudieron mover ${r.skipped.length}: chocan con su agenda o sus ausencias, no hace ese servicio o ya está en esa boda. Siguen en la lista; elige otra artista o cámbialas una por una.` });
    back(ret, { ok: `Citas movidas: ${r.moved.length}.` });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret, { error: friendlyError(e) });
  }
}

export async function deactivateArtistAction(fd: FormData) {
  const staff = await requireStaff("settings");
  const artistId = str(fd, "artistId");
  const ret = `/settings/artists/${artistId}?s=baja#baja`;
  try {
    const logins = await asStaff(staff.id, (tx) => deactivateArtist(tx, artistId, staff.id));
    revalidatePath("/calendar");
    back(ret, { ok: logins ? "Artista desactivada. Su acceso y su calendario del teléfono quedaron desactivados." : "Artista desactivada." });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret, { error: friendlyError(e) });
  }
}

/** Brings an artist back. Her login stays off until it is switched on in Usuarios y roles. */
export async function reactivateArtistAction(fd: FormData) {
  const staff = await requireStaff("settings");
  const artistId = str(fd, "artistId");
  const ret = `/settings/artists/${artistId}?s=baja#baja`;
  await asStaff(staff.id, async (tx) => {
    await tx.update(artists).set({ active: true }).where(eq(artists.id, artistId));
    await audit(tx, staff.id, "update", "artists", artistId, { active: false }, { active: true });
  });
  revalidatePath("/calendar");
  back(ret, { ok: "Artista activada de nuevo. Si tiene usuario, actívalo en Usuarios y roles." });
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

/** The artist's own price per service (Ajustes → the artist → Precios). Empty = her level's or the base price. */
export async function saveArtistPrices(fd: FormData) {
  const staff = await requireStaff("settings");
  const artistId = str(fd, "artistId");
  const ret = `/settings/artists/${artistId}#precios`;
  try {
    const entries: { serviceId: string; priceCents: number | null }[] = [];
    for (const [k, v] of fd.entries()) {
      if (!k.startsWith("price_") || typeof v !== "string") continue;
      const raw = v.replace(/[,$\s]/g, "");
      const n = raw === "" ? null : Number(raw);
      if (n !== null && (!Number.isFinite(n) || n < 0)) throw new Error("Precio inválido");
      entries.push({ serviceId: k.slice(6), priceCents: n === null ? null : Math.round(n * 100) });
    }
    await asStaff(staff.id, async (tx) => {
      const before = await tx.select().from(servicePrices).where(eq(servicePrices.artistId, artistId));
      for (const e of entries) {
        await tx.delete(servicePrices).where(and(eq(servicePrices.artistId, artistId), eq(servicePrices.serviceId, e.serviceId)));
        if (e.priceCents !== null) await tx.insert(servicePrices).values({ serviceId: e.serviceId, artistId, priceCents: e.priceCents });
      }
      await audit(tx, staff.id, "update", "service_prices", artistId, before, entries);
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret, { error: friendlyError(e) });
  }
  revalidatePath("/reservar");
  back(ret, { ok: "Precios guardados" });
}

/** Bridal offer and prices of one artist (empty = her tier's package). */
export async function saveArtistBridal(fd: FormData) {
  const staff = await requireStaff("pricing");
  const artistId = str(fd, "artistId");
  const ret = `/settings/artists/${artistId}#novias`;
  try {
    const cents = (k: string) => {
      const raw = str(fd, k).replace(/[,$\s]/g, "");
      if (raw === "") return null;
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0) throw new Error("Precio inválido");
      return Math.round(n * 100);
    };
    const included = str(fd, "includedSocials");
    if (included !== "" && !(Number.isInteger(Number(included)) && Number(included) >= 0)) throw new Error("Socials incluidos: número inválido");
    const row = { offered: fd.get("offered") === "on", priceCents: cents("priceCents"), socialPriceCents: cents("socialPriceCents"), includedSocials: included === "" ? null : Number(included),
      includesEs: str(fd, "includesEs").trim() || null, includesEn: str(fd, "includesEn").trim() || null };
    await asStaff(staff.id, async (tx) => {
      const [before] = await tx.select().from(artistBridal).where(eq(artistBridal.artistId, artistId));
      await tx.insert(artistBridal).values({ artistId, ...row }).onConflictDoUpdate({ target: artistBridal.artistId, set: row });
      await audit(tx, staff.id, "update", "artist_bridal", artistId, before ?? null, row);
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret, { error: friendlyError(e) });
  }
  revalidatePath("/novias");
  back(ret, { ok: "Novias: guardado" });
}

/** Photo shown to clients on the booking page. */
export async function saveArtistPhotoAction(fd: FormData) {
  const staff = await requireStaff("settings");
  const artistId = str(fd, "artistId");
  const ret = `/settings/artists/${artistId}#foto`;
  const remove = str(fd, "remove") === "1";
  const file = fd.get("photo");
  try {
    if (!remove && (!(file instanceof File) || !file.size)) throw new Error("Elige una foto");
    const key = remove ? null : await saveArtistPhoto(file as File);
    const old = await asStaff(staff.id, async (tx) => {
      const [a] = await tx.select({ photoFile: artists.photoFile }).from(artists).where(eq(artists.id, artistId));
      const updated = await tx.update(artists).set({ photoFile: key }).where(eq(artists.id, artistId)).returning({ id: artists.id });
      if (!updated.length) throw new Error("Tu rol no tiene permiso para hacer este cambio.");
      return a?.photoFile ?? null;
    });
    if (old && old !== key) await deleteArtistPhoto(old);
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret, { error: friendlyError(e) });
  }
  revalidatePath("/reservar");
  back(ret, { ok: remove ? "Foto quitada" : "Foto guardada" });
}
