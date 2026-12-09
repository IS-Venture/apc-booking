import { connection } from "next/server";
import type { Metadata } from "next";
import { asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { artists } from "@/db/schema";
import { bookableServices } from "@/lib/booking";
import { getSettings } from "@/lib/settings";
import { addDays, todayLocal } from "@/lib/time";
import { BookingForm } from "./form";

export const metadata: Metadata = { title: "Reservar", robots: { index: true, follow: true } };

export default async function ReservarPage() {
  await connection(); // settings, services and "today" must be read per request, not at build time
  const s = await getSettings(db);
  if (!s["booking.enabled"]) return <div className="card p-8 text-center">Las reservas en línea están pausadas por el momento. Escríbenos por WhatsApp.</div>;
  const svcs = await bookableServices(db);
  const team = (await db.select({ id: artists.id, name: artists.name, level: artists.level, skills: artists.skills }).from(artists).where(eq(artists.active, true)).orderBy(asc(artists.sort))).filter((a) => a.level !== "ana_paula");
  return (
    <div className="space-y-5">
      <h1 className="text-center text-4xl">Reserva tu cita</h1>
      <BookingForm
        services={svcs.map((x) => ({ id: x.id, name: x.nameEs, description: x.descriptionEs, durationMin: x.durationMin, priceCents: x.priceCents, deposit: x.depositType === "none" ? 0 : x.depositType === "fixed" ? x.depositValue * 100 : Math.round((x.priceCents * x.depositValue) / 100), skill: x.skillRequired }))}
        artists={team} minDate={todayLocal()} maxDate={addDays(todayLocal(), s["booking.max_days_ahead"])} policy={s["booking.cancellation_policy_es"]} holdMinutes={s["booking.hold_minutes"]}
      />
    </div>
  );
}
