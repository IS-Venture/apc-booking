import { and, asc, eq, gte, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { appointments, artists, clients, services } from "@/db/schema";
import { buildIcs } from "@/lib/ical";
import { addDays, todayLocal, zonedDateTime } from "@/lib/time";

// Per-artist read-only feed. The token is the only credential, so the feed
// carries first names only (no phone numbers or emails).
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const token = (await params).token.replace(/\.ics$/, "");
  if (!/^[a-f0-9]{32,}$/.test(token)) return new Response("Not found", { status: 404 });
  const [artist] = await db.select().from(artists).where(eq(artists.icalToken, token));
  // an artist who left (inactive) no longer gets the schedule on her phone
  if (!artist?.active) return new Response("Not found", { status: 404 });
  const from = zonedDateTime(addDays(todayLocal(), -30), "00:00");
  const rows = await db.select({ a: appointments, c: clients.fullName, s: services.nameEs }).from(appointments)
    .leftJoin(clients, eq(clients.id, appointments.clientId)).leftJoin(services, eq(services.id, appointments.serviceId))
    .where(and(eq(appointments.artistId, artist.id), gte(appointments.startsAt, from), ne(appointments.status, "cancelled")))
    .orderBy(asc(appointments.startsAt)).limit(2000);
  const ics = buildIcs({
    name: `APC · ${artist.name}`,
    events: rows.map(({ a, c, s }) => ({
      uid: `${a.id}@apc-studio`, start: a.startsAt, end: a.endsAt,
      summary: `${a.bridalBookingId ? "Boda" : s ?? "Cita"}${c ? ` · ${c.split(" ")[0]}` : ""}`,
      description: [a.location === "on_site" ? "A domicilio" : "En estudio", a.notes].filter(Boolean).join("\n"),
      location: a.address ?? undefined, status: a.status === "held" ? "TENTATIVE" : "CONFIRMED", updated: a.updatedAt,
    })),
  });
  return new Response(ics, { headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "private, max-age=300" } });
}
