import { db } from "@/lib/db";
import { visitSuggestions } from "@/lib/booking";
import { parseItems } from "@/lib/booking/combos";

/**
 * Services to offer before a booking ends: `items` is what the client chose (JSON, see parseItems).
 * Only services with an artist free next to those times, each with her price and start time.
 */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const date = u.searchParams.get("date") ?? "";
  const items = parseItems(u.searchParams.get("items"));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !items) return Response.json({ error: "bad_request" }, { status: 400 });
  return Response.json({ suggestions: await visitSuggestions(db, { date, items }) }, { headers: { "cache-control": "no-store" } });
}
