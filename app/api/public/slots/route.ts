import { db } from "@/lib/db";
import { availableSlots } from "@/lib/booking";

export async function GET(req: Request) {
  const u = new URL(req.url);
  const serviceId = u.searchParams.get("service") ?? "";
  const date = u.searchParams.get("date") ?? "";
  const artist = u.searchParams.get("artist");
  const token = u.searchParams.get("manage");
  if (!/^[0-9a-f-]{36}$/.test(serviceId) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ slots: [] }, { status: 400 });
  let exclude: string | undefined;
  if (token && /^[a-f0-9]{32,}$/.test(token)) {
    const { loadByManageToken } = await import("@/lib/booking");
    exclude = (await loadByManageToken(db, token))?.a.id;
  }
  const r = await availableSlots(db, { serviceId, date, artistId: artist && /^[0-9a-f-]{36}$/.test(artist) ? artist : null, excludeAppointmentId: exclude });
  // only times: no artist ids or other clients' data
  return Response.json({ slots: r.slots.map((s) => s.time) }, { headers: { "cache-control": "no-store" } });
}
