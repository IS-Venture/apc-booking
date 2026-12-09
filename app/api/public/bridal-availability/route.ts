import { db } from "@/lib/db";
import { bridalAvailabilityFor } from "@/lib/bridal/service";
import { getSettings } from "@/lib/settings";
import { todayLocal } from "@/lib/time";

// Public: only yes/no per package (no artist names or other brides' data).
export async function GET(req: Request) {
  const u = new URL(req.url);
  const date = u.searchParams.get("date") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date <= todayLocal()) return Response.json({ error: "Fecha inválida" }, { status: 400 });
  const socials = Math.min(50, Math.max(0, Number(u.searchParams.get("socials")) || 0));
  const dest = u.searchParams.get("destination");
  const s = await getSettings(db);
  const { avail } = await bridalAvailabilityFor(db, { date, extraSocials: socials, destinationId: dest && /^[0-9a-f-]{36}$/.test(dest) ? dest : null, settings: s });
  const few = s["bridal.show_few_spots"];
  return Response.json({
    date,
    ana_paula: { available: avail.ana_paula.available, fewSpots: few && avail.ana_paula.available && avail.ana_paula.fewSpots },
    team: { available: avail.team.available, fewSpots: few && avail.team.available && avail.team.fewSpots },
  }, { headers: { "cache-control": "no-store" } });
}
