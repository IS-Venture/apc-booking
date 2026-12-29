import { asc, eq } from "drizzle-orm";
import { asStaff } from "@/lib/db";
import { artists, clients, services } from "@/db/schema";
import type { Staff } from "@/lib/auth/session";
import { todayLocal } from "@/lib/time";
import { pick, type Locale } from "@/lib/i18n";
import type { NewApptData } from "./form";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f-]{36}$/;

/** What Nueva cita starts from: the team, the services and what the link prefills (?client, ?artist, ?date, ?time, ?service). */
export async function loadNewAppt(staff: Staff, sp: Record<string, string | undefined>, locale: Locale): Promise<NewApptData> {
  const today = todayLocal();
  const { a, s, client } = await asStaff(staff.id, async (tx) => ({
    a: await tx.select({ id: artists.id, name: artists.name, color: artists.color, skills: artists.skills }).from(artists).where(eq(artists.active, true)).orderBy(asc(artists.sort), asc(artists.name)),
    s: await tx.select().from(services).where(eq(services.active, true)).orderBy(asc(services.sort)),
    client: sp.client && UUID.test(sp.client) ? (await tx.select().from(clients).where(eq(clients.id, sp.client)))[0] : undefined,
  }));
  const artist = a.find((x) => x.id === sp.artist);
  const offered = artist ? s.filter((x) => artist.skills.includes(x.skillRequired)) : s;
  return {
    today,
    artists: a,
    services: s.map((x) => ({ id: x.id, name: pick(locale, x.nameEs, x.nameEn), durationMin: x.durationMin, skill: x.skillRequired })),
    client: client ? { id: client.id, name: client.fullName, sub: [client.phoneE164, client.instagramHandle && `@${client.instagramHandle}`].filter(Boolean).join(" · ") } : undefined,
    values: {
      date: sp.date && ISO_DATE.test(sp.date) ? sp.date : today,
      time: sp.time && /^\d{2}:\d{2}$/.test(sp.time) ? sp.time : "",
      artistId: artist?.id,
      serviceId: sp.service && offered.some((x) => x.id === sp.service) ? sp.service : offered[0]?.id,
    },
  };
}
