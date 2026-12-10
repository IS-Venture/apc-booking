import Link from "next/link";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { artists } from "@/db/schema";
import { loadCalendar, searchAppointments } from "@/lib/calendar";
import { getSettings } from "@/lib/settings";
import { addDays, localDate, timeToMinutes, todayLocal, weekdayOf, zonedDateTime, TZ } from "@/lib/time";

import { FilterToggle } from "@/components/filter-toggle";
import { PageHeader, Flash } from "@/components/ui";
import { CalendarBoard, type CalAppt } from "./board";
import { T, Opt } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { pick } from "@/lib/i18n";

export async function generateMetadata() {
  return { title: (await getStaffI18n()).tr("Calendario") };
}

export default async function CalendarPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff();
  const { tr, te, fd, fdt, locale } = await getStaffI18n();
  if (!can(staff.role, "calendar.view") && !can(staff.role, "calendar.own")) return null;
  const sp = await searchParams;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? "") ? sp.date : todayLocal();
  const view = sp.view === "week" ? "week" : "day";
  const weekStart = addDays(date, -((weekdayOf(date) + 6) % 7)); // Monday
  const days = view === "day" ? [date] : Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const onlyOwn = !can(staff.role, "calendar.view");
  const artistFilter = onlyOwn ? (staff.artistId ? [staff.artistId] : ["00000000-0000-0000-0000-000000000000"]) : sp.artist ? [sp.artist] : undefined;

  const q = (sp.q ?? "").trim().slice(0, 80);
  const showCancelled = sp.cancelled === "1";
  const from = zonedDateTime(days[0], "00:00");
  const to = zonedDateTime(addDays(days.at(-1)!, 1), "00:00");
  const { data, settings, found, names } = await asStaff(staff.id, async (tx) => ({
    data: await loadCalendar(tx, { from, to, artistIds: artistFilter, includeCancelled: showCancelled, q }),
    settings: await getSettings(tx),
    found: q ? await searchAppointments(tx, q, { artistIds: artistFilter }) : [],
    // every artist, inactive ones too, for the names in the search results
    names: await tx.select({ id: artists.id, name: artists.name, active: artists.active }).from(artists),
  }));
  const label = (a: { name: string; active: boolean }) => (a.active ? a.name : tr("{name} (inactiva)", { name: a.name }));

  const artistsShown = data.artists.filter((a) => !artistFilter || artistFilter.includes(a.id));
  const appts: CalAppt[] = data.appts
    .filter((x) => !sp.category || x.category === sp.category || (sp.category === "bridal" && x.a.bridalBookingId))
    .filter((x) => !sp.bridal || x.a.bridalBookingId)
    .filter((x) => !sp.due || x.payment === "due")
    .map((x) => ({
      id: x.a.id, artistId: x.a.artistId, start: x.a.startsAt.toISOString(), end: x.a.endsAt.toISOString(),
      title: x.clientName ?? tr(x.a.bridalBookingId ? "Boda" : "Sin cliente"),
      service: (x.serviceName ? pick(locale, x.serviceName, x.serviceNameEn) : null) ?? tr(x.a.bridalBookingId ? "Novia" : "Bloque"),
      statusLabel: te("appointmentStatus", x.a.status), notes: x.a.notes, phone: x.clientPhone, instagram: x.clientInstagram,
      location: x.a.location, address: x.a.address,
      subtitle: [x.serviceName ?? tr(x.a.bridalBookingId ? "Novia" : "Bloque"), te("appointmentStatus", x.a.status), x.payment === "due" ? te("paymentBadge", "due") : null].filter(Boolean).join(" · "),
      status: x.a.status, payment: x.payment, bridal: !!x.a.bridalBookingId,
    }));
  const blocks = data.off.map((o) => ({ artistId: o.artistId, start: o.startsAt.toISOString(), end: o.endsAt.toISOString(), label: o.reason || tr({ time_off: "Libre", training: "Capacitación", travel: "Viaje", block: "Bloqueo" }[o.kind] || o.kind) }));
  const hours = data.hours.map((h) => ({ artistId: h.artistId, weekday: h.weekday, start: h.startTime, end: h.endTime }));

  // links keep the filters but not a one-off flash message
  const href = (over: Record<string, string>) => `/calendar?${new URLSearchParams(Object.entries({ ...sp, ...over }).filter(([k, v]) => v && k !== "ok" && k !== "error"))}`;
  const nav = (d: string, v = view) => href({ date: d, view: v });
  const artistName = Object.fromEntries(names.map((a) => [a.id, label(a)]));
  const step = view === "day" ? 1 : 7;
  const canEdit = can(staff.role, "calendar.edit");
  return (
    <>
      <PageHeader
        title="Calendario"
        subtitle={view === "day" ? fd(date, "EEEE d 'de' MMMM yyyy") : tr("Semana del {from} al {to}", { from: fd(days[0], "d MMM"), to: fd(days[6], "d MMM yyyy") })}
        actions={
          <>
            {canEdit && <Link href={`/calendar/new?date=${date}`} className="btn btn-primary"><T>Nueva cita</T></Link>}
            {canEdit && <Link href="/calendar/bulk" className="btn"><T>Captura rápida (agendas)</T></Link>}
            {staff.artistId && <Link href="/calendar/time-off" className="btn"><T>Bloquear mi tiempo</T></Link>}
          </>
        }
      />
      <Flash sp={sp} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Link className="btn" href={nav(addDays(date, -step))} aria-label={tr("Anterior")}>←</Link>
        <Link className="btn" href={nav(todayLocal())}><T>Hoy</T></Link>
        <Link className="btn" href={nav(addDays(date, step))} aria-label={tr("Siguiente")}>→</Link>
        <div className="inline-flex overflow-hidden rounded-md border border-line sm:ml-2">
          <Link href={nav(date, "day")} className={`flex items-center px-3 py-1.5 text-sm pointer-coarse:min-h-10 ${view === "day" ? "bg-ink text-white" : "bg-white"}`}><T>Día</T></Link>
          <Link href={nav(date, "week")} className={`flex items-center px-3 py-1.5 text-sm pointer-coarse:min-h-10 ${view === "week" ? "bg-ink text-white" : "bg-white"}`}><T>Semana</T></Link>
        </div>
        <FilterToggle active={[sp.artist, sp.category, sp.bridal, sp.due, showCancelled, q].filter(Boolean).length} className="w-full sm:ml-auto sm:w-auto">
        <form className="grid grid-cols-2 items-center gap-2 max-sm:rounded-lg max-sm:border max-sm:border-line max-sm:bg-white max-sm:p-3 sm:flex sm:flex-wrap sm:justify-end">
          <input type="hidden" name="view" value={view} />
          <input type="date" name="date" defaultValue={date} className="input sm:w-auto" aria-label={tr("Fecha")} />
          {!onlyOwn && (
            <select name="artist" defaultValue={sp.artist ?? ""} className="input sm:w-auto" aria-label={tr("Artista")}>
              <Opt value="">Todas las artistas</Opt>
              {data.artists.map((a) => <option key={a.id} value={a.id}>{label(a)}</option>)}
            </select>
          )}
          <select name="category" defaultValue={sp.category ?? ""} className="input sm:w-auto" aria-label={tr("Servicio")}>
            <Opt value="">Todos los servicios</Opt>
            <Opt value="social">Social</Opt><Opt value="hair">Peinado</Opt><Opt value="brows">Cejas</Opt><Opt value="bridal">Novias</Opt>
          </select>
          <div className="col-span-2 flex flex-wrap gap-x-4 gap-y-2 py-1 sm:contents">
            <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="bridal" value="1" defaultChecked={!!sp.bridal} className="size-4 accent-ink" /> <T>Sólo bodas</T></label>
            <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="due" value="1" defaultChecked={!!sp.due} className="size-4 accent-ink" /> <T>Sólo con pago pendiente</T></label>
            <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="cancelled" value="1" defaultChecked={showCancelled} className="size-4 accent-ink" /> <T>Mostrar canceladas</T></label>
          </div>
          <input type="search" name="q" defaultValue={q} placeholder={tr("Buscar clienta (nombre, teléfono o @)")} aria-label={tr("Buscar clienta")} className="input col-span-2 sm:w-64" />
          <button className="btn col-span-2 sm:col-span-1"><T>Filtrar</T></button>
        </form>
        </FilterToggle>
      </div>
      {q && (
        <div className="card mb-3 p-3 text-sm" data-testid="client-search">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="font-medium">{tr("Citas de clientas que coinciden con «{q}»", { q })}</span>
            <Link className="link text-xs" href={href({ q: "" })}><T>Quitar búsqueda</T></Link>
          </div>
          {found.length === 0 ? <p className="text-muted"><T>No se encontraron citas.</T></p> : (
            <ul className="divide-y divide-line">
              {found.map((f) => (
                <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                  <Link className="link font-medium" href={`/calendar/${f.id}`}>{fdt(f.startsAt, "EEE d MMM yyyy, HH:mm")}</Link>
                  <span>{f.clientName}</span>
                  <span className="text-muted">{(f.serviceName ? pick(locale, f.serviceName, f.serviceNameEn) : null) ?? tr(f.bridal ? "Novia" : "Bloque")} · {artistName[f.artistId] ?? ""} · {te("appointmentStatus", f.status)}</span>
                  <Link className="link ml-auto text-xs" href={nav(localDate(f.startsAt), "day")}><T>Ver en el calendario</T></Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <CalendarBoard
        view={view} days={days} artists={artistsShown.map((a) => ({ id: a.id, name: label(a), color: a.color }))}
        appts={appts} blocks={blocks} hours={hours} canEdit={canEdit} tz={TZ} today={todayLocal()}
        range={{ from: from.toISOString(), to: to.toISOString(), artistIds: artistFilter ?? [] }}
        dayStart={timeToMinutes(settings["calendar.day_start"])} dayEnd={timeToMinutes(settings["calendar.day_end"])} slotMin={settings["calendar.slot_min"]}
      />
    </>
  );
}
