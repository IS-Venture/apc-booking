import { db } from "@/lib/db";
import { rescheduleOptions, visitOptions } from "@/lib/booking";
import { MAX_TOGETHER } from "@/lib/booking/combos";

const UUID = /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/;

/**
 * Free times for the public booking page. `services` is one or more service ids: returns who can do
 * each one (name, photo, price, deposit) and the times when all of them can be done, per choice of
 * artists. Never other clients' data. With a manage token (reschedule) it returns the times when
 * that booking's own artists are free.
 */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const date = u.searchParams.get("date") ?? "";
  const token = u.searchParams.get("manage");
  const headers = { "cache-control": "no-store" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ error: "bad_request" }, { status: 400 });
  if (token) {
    const r = /^[a-f0-9]{32,}$/.test(token) ? await rescheduleOptions(db, token, date) : null;
    if (!r) return Response.json({ slots: [] }, { status: 404, headers });
    return Response.json({ slots: r.plans.map((x) => x.time) }, { headers });
  }
  const serviceIds = (u.searchParams.get("services") ?? "").split(",");
  if (serviceIds.length > MAX_TOGETHER || new Set(serviceIds).size < serviceIds.length || serviceIds.some((x) => !UUID.test(x))) return Response.json({ error: "bad_request" }, { status: 400 });
  return Response.json(await visitOptions(db, { serviceIds, date }), { headers });
}
