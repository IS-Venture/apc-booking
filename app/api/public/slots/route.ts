import { db } from "@/lib/db";
import { availableSlots, loadByManageToken } from "@/lib/booking";

/**
 * Free times for the public booking page. Returns each artist who can do the service with her
 * name, photo, price, deposit and times that day: what the client chooses from. Never other
 * clients' data. With a manage token (reschedule) only that appointment's artist is searched.
 */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const serviceId = u.searchParams.get("service") ?? "";
  const date = u.searchParams.get("date") ?? "";
  const token = u.searchParams.get("manage");
  if (!/^[0-9a-f-]{36}$/.test(serviceId) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ slots: [], artists: [] }, { status: 400 });
  const headers = { "cache-control": "no-store" };
  if (token) {
    const row = /^[a-f0-9]{32,}$/.test(token) ? await loadByManageToken(db, token) : null;
    if (!row) return Response.json({ slots: [], artists: [] }, { status: 404, headers });
    const r = await availableSlots(db, { serviceId, date, artistId: row.a.artistId, excludeAppointmentId: row.a.id });
    return Response.json({ slots: (r.artists[0]?.slots ?? []).map((s) => s.time) }, { headers });
  }
  const r = await availableSlots(db, { serviceId, date });
  const artists = r.artists.map((a) => ({ id: a.id, name: a.name, color: a.color, photoUrl: a.photoUrl, priceCents: a.priceCents, depositCents: a.depositCents, slots: a.slots.map((s) => s.time) }));
  return Response.json({ slots: r.slots.map((s) => s.time), artists }, { headers });
}
