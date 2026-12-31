/**
 * Photos in the assistant's conversation (no I/O, shared by the server and the chat panel). The panel shrinks
 * each photo before sending it and the conversation travels with every request, so the sizes here keep a request
 * under the 4.5 MB Vercel accepts. Photos are never stored on the server.
 */
import type Anthropic from "@anthropic-ai/sdk";

type Msg = Anthropic.Beta.BetaMessageParam;

/** A photo as the panel sends it: base64 JPEG, without the data: prefix. */
export type Photo = { data: string };

export const MAX_PHOTOS = 4;
export const MAX_PHOTO_CHARS = 700_000;
/** All the photos of one conversation together, the new ones included. */
export const MAX_PHOTO_TOTAL_CHARS = 3_000_000;
/** Claude reads images up to this size; larger ones are only scaled down there. */
const MAX_EDGE = 2576;
const MAX_PIXELS = 4784 * 28 * 28;

/** The size to shrink a photo to: as much detail as Claude can read, never enlarged. */
export function photoSize(width: number, height: number, factor = 1): { width: number; height: number } {
  const s = Math.min(1, MAX_EDGE / Math.max(width, height), Math.sqrt(MAX_PIXELS / (width * height))) * factor;
  return { width: Math.max(1, Math.floor(width * s)), height: Math.max(1, Math.floor(height * s)) };
}

/** What the browser sent, checked: at most MAX_PHOTOS base64 JPEGs of the allowed size. Null when it is anything else. */
export function readPhotos(v: unknown): Photo[] | null {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > MAX_PHOTOS) return null;
  const out: Photo[] = [];
  for (const p of v as unknown[]) {
    const data = (p as Photo | null)?.data;
    // "/9j/" is how every JPEG starts in base64
    if (typeof data !== "string" || data.length > MAX_PHOTO_CHARS || !data.startsWith("/9j/") || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return null;
    out.push({ data });
  }
  return out;
}

const photoLength = (b: unknown): number => {
  const x = b as { type?: string; source?: { type?: string; data?: unknown } };
  return x?.type === "image" && x.source?.type === "base64" && typeof x.source.data === "string" ? x.source.data.length : 0;
};

/** Characters of photo data in the conversation. */
export function photoChars(history: Msg[]): number {
  return history.reduce((n, m) => n + (Array.isArray(m?.content) ? m.content.reduce((s: number, b) => s + photoLength(b), 0) : 0), 0);
}

/** The conversation with its oldest photos replaced by a note, until the ones left fit in maxChars. */
export function dropOldPhotos(history: Msg[], maxChars: number): Msg[] {
  let over = photoChars(history) - maxChars;
  if (over <= 0) return history;
  return history.map((m) => {
    if (over <= 0 || !Array.isArray(m.content)) return m;
    return { ...m, content: m.content.map((b) => {
      const n = photoLength(b);
      if (!n || over <= 0) return b;
      over -= n;
      return { type: "text" as const, text: "[An earlier photo was here. It is no longer attached: ask for it again if you need to look at it.]" };
    }) } as Msg;
  });
}
