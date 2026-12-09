import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { artists } from "@/db/schema";
import { readArtistPhoto } from "@/lib/storage";

/** An artist's photo for the public booking page. Inactive artists' photos are not served. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("Not found", { status: 404 });
  const [a] = await db.select({ photoFile: artists.photoFile, active: artists.active }).from(artists).where(eq(artists.id, id));
  const file = a?.active && a.photoFile ? await readArtistPhoto(a.photoFile) : null;
  if (!file) return new Response("Not found", { status: 404 });
  // the URL carries a version (?v=…) that changes with the photo, so it can be cached for long
  return new Response(file.body, { headers: { "content-type": file.type, "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff" } });
}
