import "server-only";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

// Payment receipts. With SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY they go to a
// private Supabase Storage bucket; otherwise to .data/receipts (dev only).
const BUCKET = process.env.SUPABASE_RECEIPTS_BUCKET || "receipts";
const LOCAL_DIR = path.join(process.cwd(), ".data", "receipts");
const ALLOWED = ["image/jpeg", "image/png", "image/webp", "image/heic", "application/pdf"];
const MAX_BYTES = 10 * 1024 * 1024;

function supabase() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? { url: url.replace(/\/$/, ""), key } : null;
}

export function storageMode(): "supabase" | "local" {
  return supabase() ? "supabase" : "local";
}

export async function saveReceipt(file: File): Promise<string> {
  if (!ALLOWED.includes(file.type)) throw new Error("Formato no permitido: sube una imagen o PDF");
  if (file.size > MAX_BYTES) throw new Error("El archivo pesa más de 10 MB");
  const ext = file.type === "application/pdf" ? "pdf" : file.type.split("/")[1];
  const key = `${new Date().toISOString().slice(0, 7)}/${randomUUID()}.${ext}`;
  const body = Buffer.from(await file.arrayBuffer());
  const sb = supabase();
  if (sb) {
    const r = await fetch(`${sb.url}/storage/v1/object/${BUCKET}/${key}`, {
      method: "POST", headers: { authorization: `Bearer ${sb.key}`, "content-type": file.type, "x-upsert": "false" }, body,
    });
    if (!r.ok) throw new Error(`No se pudo subir el comprobante (${r.status})`);
  } else {
    await mkdir(path.join(LOCAL_DIR, path.dirname(key)), { recursive: true });
    await writeFile(path.join(LOCAL_DIR, key), body);
  }
  return key;
}

export async function readReceipt(key: string): Promise<{ body: ArrayBuffer; type: string } | null> {
  if (!/^\d{4}-\d{2}\/[0-9a-f-]{36}\.(pdf|jpeg|png|webp|heic)$/.test(key)) return null;
  const type = key.endsWith(".pdf") ? "application/pdf" : `image/${key.split(".").pop()}`;
  const sb = supabase();
  if (sb) {
    const r = await fetch(`${sb.url}/storage/v1/object/${BUCKET}/${key}`, { headers: { authorization: `Bearer ${sb.key}` } });
    return r.ok ? { body: await r.arrayBuffer(), type } : null;
  }
  try {
    const b = await readFile(path.join(LOCAL_DIR, key));
    return { body: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, type };
  } catch {
    return null;
  }
}

// Artist photos for the booking page: same storage as receipts, under "artists/". They are
// served to anyone by /api/public/artist-photo/<artist id>, so only images are accepted.
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const PHOTO_MAX_BYTES = 4 * 1024 * 1024; // under the 4.5 MB request limit (next.config.ts)
const PHOTO_KEY = /^artists\/[0-9a-f-]{36}\.(jpeg|png|webp)$/;

export async function saveArtistPhoto(file: File): Promise<string> {
  if (!PHOTO_TYPES.includes(file.type)) throw new Error("Formato no permitido: sube una foto JPG, PNG o WebP");
  if (file.size > PHOTO_MAX_BYTES) throw new Error("La foto pesa más de 4 MB");
  const key = `artists/${randomUUID()}.${file.type.split("/")[1]}`;
  const body = Buffer.from(await file.arrayBuffer());
  const sb = supabase();
  if (sb) {
    const r = await fetch(`${sb.url}/storage/v1/object/${BUCKET}/${key}`, {
      method: "POST", headers: { authorization: `Bearer ${sb.key}`, "content-type": file.type, "x-upsert": "false" }, body,
    });
    if (!r.ok) throw new Error(`No se pudo subir la foto (${r.status})`);
  } else {
    await mkdir(path.join(LOCAL_DIR, "artists"), { recursive: true });
    await writeFile(path.join(LOCAL_DIR, key), body);
  }
  return key;
}

export async function readArtistPhoto(key: string): Promise<{ body: ArrayBuffer; type: string } | null> {
  if (!PHOTO_KEY.test(key)) return null;
  const type = `image/${key.split(".").pop()}`;
  const sb = supabase();
  if (sb) {
    const r = await fetch(`${sb.url}/storage/v1/object/${BUCKET}/${key}`, { headers: { authorization: `Bearer ${sb.key}` } });
    return r.ok ? { body: await r.arrayBuffer(), type } : null;
  }
  try {
    const b = await readFile(path.join(LOCAL_DIR, key));
    return { body: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, type };
  } catch {
    return null;
  }
}

export async function deleteArtistPhoto(key: string): Promise<void> {
  if (!PHOTO_KEY.test(key)) return;
  const sb = supabase();
  try {
    if (sb) await fetch(`${sb.url}/storage/v1/object/${BUCKET}/${key}`, { method: "DELETE", headers: { authorization: `Bearer ${sb.key}` } });
    else await unlink(path.join(LOCAL_DIR, key));
  } catch {
    // a leftover file is harmless; the artist row no longer points to it
  }
}
