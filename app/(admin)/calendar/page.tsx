import Link from "next/link";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { loadCalendar } from "@/lib/calendar";
import { getSettings } from "@/lib/settings";
import { addDays, timeToMinutes, todayLocal, weekdayOf, zonedDateTime, TZ } from "@/lib/time";
import { fmtDate } from "@/lib/format";
import { PageHeader, Flash } from "@/components/ui";
import { CalendarBoard, type CalAppt } from "./board";
import { t } from "@/lib/i18n";

export const metadata = { title: "Calendario" };

export default async function CalendarPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff();
  if (!can(staff.role, "calendar.view") && !can(staff.role, "calendar.own")) return null;
  const sp = await searchParams;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? "") ? sp.date : todayLocal();
  const view = sp.view === "week" ? "week" : "day";
  const weekStart = addDays(date, -((weekdayOf(date) + 6) % 7)); // Monday
  const days = view === "day" ? [date] : Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const onlyOwn = !can(staff.role, "calendar.view");
  const artistFilter = onlyOwn ? (staff.artistId ? [staff.artistId] : ["00000000-0000-0000-0000-000000000000"]) : sp.artist ? [sp.artist] : undefined;

  const { data, settings } = await asStaff(staff.id, async (tx) => ({
    data: await loadCalendar(tx, { from: zonedDateTime(days[0], "00:00"), to: zonedDateTime(addDays(days.at(-1)!, 1), "00:00"), artistIds: artistFilter }),
    settings: await getSettings(tx),
  }));

  const artistsShown = data.artists.filter((a) => !artistFilter || artistFilter.includes(a.id));
  const appts: CalAppt[] = data.appts
    .filter((x) => !sp.category || x.category === sp.category || (sp.category === "bridal" && x.a.bridalBookingId))
    .filter((x) => !sp.bridal || x.a.bridalBookingId)
    .map((x) => ({
      id: x.a.id, artistId: x.a.artistId, start: x.a.startsAt.toISOString(), end: x.a.endsAt.toISOString(),
      title: x.clientName ?? (x.a.bridalBookingId ? "Boda" : "Sin cliente"),
      subtitle: [x.serviceName ?? (x.a.bridalBookingId ? "Novia" : "Bloque"), t("appointmentStatus", x.a.status)].join(" · "),
      status: x.a.status, payment: x.payment, bridal: !!x.a.bridalBookingId,
    }));
  const blocks = data.off.map((o) => ({ artistId: o.artistId, start: o.startsAt.toISOString(), end: o.endsAt.toISOString(), label: o.reason || { time_off: "Libre", training: "Capacitación", travel: "Viaje", block: "Bloqueo" }[o.kind] || o.kind }));
  const hours = data.hours.map((h) => ({ artistId: h.artistId, weekday: h.weekday, start: h.startTime, end: h.endTime }));

  const nav = (d: string, v = view) => `/calendar?${new URLSearchParams({ ...sp, date: d, view: v })}`;
  const step = view === "day" ? 1 : 7;
  const canEdit = can(staff.role, "calendar.edit");
  return (
    <>
      <PageHeader
        title="Calendario"
        subtitle={view === "day" ? fmtDate(date, "EEEE d 'de' MMMM yyyy") : `Semana del ${fmtDate(days[0], "d MMM")} al ${fmtDate(days[6], "d MMM yyyy")}`}
        actions={
          <>
            {canEdit && <Link href={`/calendar/new?date=${date}`} className="btn btn-primary">Nueva cita</Link>}
            {canEdit && <Link href="/calendar/bulk" className="btn">Captura rápida (agendas)</Link>}
            {staff.artistId && <Link href="/calendar/time-off" className="btn">Bloquear mi tiempo</Link>}
          </>
        }
      />
      <Flash sp={sp} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Link className="btn" href={nav(addDays(date, -step))} aria-label="Anterior">←</Link>
        <Link className="btn" href={nav(todayLocal())}>Hoy</Link>
        <Link className="btn" href={nav(addDays(date, step))} aria-label="Siguiente">→</Link>
        <div className="ml-2 inline-flex overflow-hidden rounded-md border border-line">
          <Link href={nav(date, "day")} className={`px-3 py-1.5 text-sm ${view === "day" ? "bg-ink text-white" : "bg-white"}`}>Día</Link>
          <Link href={nav(date, "week")} className={`px-3 py-1.5 text-sm ${view === "week" ? "bg-ink text-white" : "bg-white"}`}>Semana</Link>
        </div>
        <form className="ml-auto flex flex-wrap items-center gap-2">
          <input type="hidden" name="view" value={view} />
          <input type="date" name="date" defaultValue={date} className="input w-auto" />
          {!onlyOwn && (
            <select name="artist" defaultValue={sp.artist ?? ""} className="input w-auto">
              <option value="">Todas las artistas</option>
              {data.artists.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          )}
          <select name="category" defaultValue={sp.category ?? ""} className="input w-auto">
            <option value="">Todos los servicios</option>
            <option value="social">Social</option><option value="hair">Peinado</option><option value="brows">Cejas</option><option value="bridal">Novias</option>
          </select>
          <label className="flex items-center gap-1 text-sm"><input type="checkbox" name="bridal" value="1" defaultChecked={!!sp.bridal} className="accent-ink" /> Sólo bodas</label>
          <button className="btn">Filtrar</button>
        </form>
      </div>
      <CalendarBoard
        view={view} days={days} artists={artistsShown.map((a) => ({ id: a.id, name: a.name, color: a.color }))}
        appts={appts} blocks={blocks} hours={hours} canEdit={canEdit} tz={TZ}
        dayStart={timeToMinutes(settings["calendar.day_start"])} dayEnd={timeToMinutes(settings["calendar.day_end"])} slotMin={settings["calendar.slot_min"]}
      />
    </>
  );
}
