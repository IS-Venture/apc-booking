import { db } from "@/lib/db";
import { bridalDayFor } from "@/lib/bridal/service";
import { getSettings } from "@/lib/settings";
import { todayLocal } from "@/lib/time";
import { bridalMaxDate } from "@/lib/booking/window";

// Public: yes/no per artist offered to brides and for "any artist", the free artists for additional
// socials (ids only: the page already shows these artists) and how many hairstylists are free.
// No other brides' data, no pending quotes.
export async function GET(req: Request) {
  const u = new URL(req.url);
  const date = u.searchParams.get("date") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date <= todayLocal()) return Response.json({ error: "Fecha inválida" }, { status: 400 });
  const dest = u.searchParams.get("destination");
  const s = await getSettings(db);
  const max = bridalMaxDate(todayLocal(), s["bridal.max_months_ahead"]);
  if (max && date > max) return Response.json({ error: "notOpenYet", maxDate: max }, { status: 400 });
  const { day, artists } = await bridalDayFor(db, { date, destinationId: dest && /^[0-9a-f-]{36}$/.test(dest) ? dest : null, settings: s });
  const few = s["bridal.show_few_spots"];
  const offered = artists.filter((a) => a.active && a.bridal?.offered && a.skills.includes("makeup"));
  return Response.json({
    date,
    artists: Object.fromEntries(offered.map((a) => [a.id, { available: day.status[a.id].free, fewSpots: few && day.status[a.id].fewSpots }])),
    any: { available: s["bridal.offer_any_artist"] && day.any.available, fewSpots: few && day.any.fewSpots },
    social: day.social.freeArtistIds,
    hair: day.hair.freeArtistIds.length,
  }, { headers: { "cache-control": "no-store" } });
}
