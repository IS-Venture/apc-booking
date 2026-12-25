import Link from "next/link";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { artists } from "@/db/schema";
import { loadCalendar, searchAppointments } from "@/lib/calendar";
import { potentialBrides } from "@/lib/bridal/interest";
import { getSettings } from "@/lib/settings";
import { addDays, localDate, timeToMinutes, todayLocal, weekdayOf, zonedDateTime, TZ } from "@/lib/time";

import { PageHeader, Flash, clsx } from "@/components/ui";
import { Icon } from "@/components/icons";
import { apptVars } from "@/lib/colors";
import { CalendarBoard, Legend, type CalAppt, type CalMaybe } from "./board";
import { T, Opt } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { pick } from "@/lib/i18n";

export async function generateMetadata() {
  return { title: (await getStaffI18n()).tr("Calendario") };
}

export default async function CalendarPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff();
  const { tr, te, fd, fdt, locale } = await getStaffI18n();
  if (!can(staff, "calendar.view") && !can(staff, "calendar.own")) return null;
  const sp = await searchParams;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? "") ? sp.date : todayLocal();
  const view = sp.view === "week" ? "week" : "day";
  const weekStart = addDays(date, -((weekdayOf(date) + 6) % 7)); // Monday
  const days = view === "day" ? [date] : Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const onlyOwn = !can(staff, "calendar.view");
  // ?artist= is a comma-separated list: from "Todas" a click shows only that artist, each next click adds one, clicking a chosen one removes it
  const picked = [...new Set((sp.artist ?? "").split(",").filter((id) => /^[0-9a-f-]{36}$/i.test(id)))];
  const artistFilter = onlyOwn ? (staff.artistId ? [staff.artistId] : ["00000000-0000-0000-0000-000000000000"]) : picked.length ? picked : undefined;
  const toggleArtist = (id: string) => (picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]).join(",");

  const q = (sp.q ?? "").trim().slice(0, 80);
  const showCancelled = sp.cancelled === "1";
  const from = zonedDateTime(days[0], "00:00");
  const to = zonedDateTime(addDays(days.at(-1)!, 1), "00:00");
  // brides who asked for these days and have not paid: shown apart from the appointments, they block nothing
  const showBrides = can(staff, "brides") && (!sp.category || sp.category === "bridal") && !sp.due;
  const { data, settings, found, names, brides } = await asStaff(staff.id, async (tx) => ({
    data: await loadCalendar(tx, { from, to, artistIds: artistFilter, includeCancelled: showCancelled, q }),
    settings: await getSettings(tx),
    found: q ? await searchAppointments(tx, q, { artistIds: artistFilter }) : [],
    brides: showBrides ? await potentialBrides(tx, { from: days[0], to: days.at(-1)! }) : [],
    // every artist, inactive ones too, for the names in the search results
    names: await tx.select({ id: artists.id, name: artists.name, active: artists.active }).from(artists),
  }));
  const label = (a: { name: string; active: boolean }) => (a.active ? a.name : tr("{name} (inactiva)", { name: a.name }));

  const artistsShown = data.artists.filter((a) => !artistFilter || artistFilter.includes(a.id));
  const appts: CalAppt[] = data.appts
    .filter((x) => !sp.category || x.category === sp.category || (sp.category === "bridal" && x.a.bridalBookingId))
    .filter((x) => !sp.bridal || x.a.bridalBookingId)
    .filter((x) => !sp.due || x.payment === "due")
    .map((x) => ({ x, service: (x.serviceName ? pick(locale, x.serviceName, x.serviceNameEn) : null) ?? tr(x.a.bridalBookingId ? "Novia" : "Bloque") }))
    .map(({ x, service }) => ({
      id: x.a.id, artistId: x.a.artistId, start: x.a.startsAt.toISOString(), end: x.a.endsAt.toISOString(),
      title: x.clientName ?? tr(x.a.bridalBookingId ? "Boda" : "Sin cliente"),
      service,
      statusLabel: te("appointmentStatus", x.a.status), notes: x.a.notes, phone: x.clientPhone, instagram: x.clientInstagram,
      location: x.a.location, address: x.a.address,
      subtitle: [service, te("appointmentStatus", x.a.status), x.payment === "due" ? te("paymentBadge", "due") : null].filter(Boolean).join(" · "),
      status: x.a.status, payment: x.payment, bridal: !!x.a.bridalBookingId, dueCents: x.dueCents,
    }));
  const plain = (x: string) => x.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const maybe: CalMaybe[] = brides
    .filter((b) => !q || plain(b.name).includes(plain(q)))
    .filter((b) => !artistFilter || b.artists.some((a) => artistFilter.includes(a.artistId)))
    .map((b) => ({ id: b.inquiryId, date: b.date, name: b.name, stage: b.stage, stageLabel: te("stage", b.stage), artists: b.artists }));
  const unassigned = artistFilter ? [] : brides.filter((b) => !b.hasLead && maybe.some((x) => x.id === b.inquiryId));
  const blocks = data.off.map((o) => ({ artistId: o.artistId, start: o.startsAt.toISOString(), end: o.endsAt.toISOString(), label: o.reason || tr({ time_off: "Libre", training: "Capacitación", travel: "Viaje", block: "Bloqueo" }[o.kind] || o.kind) }));
  const hours = data.hours.map((h) => ({ artistId: h.artistId, weekday: h.weekday, start: h.startTime, end: h.endTime }));

  // links keep the filters but not a one-off flash message
  const href = (over: Record<string, string>) => `/calendar?${new URLSearchParams(Object.entries({ ...sp, ...over }).filter(([k, v]) => v && k !== "ok" && k !== "error"))}`;
  const nav = (d: string, v = view) => href({ date: d, view: v });
  const artistName = Object.fromEntries(names.map((a) => [a.id, label(a)]));
  const step = view === "day" ? 1 : 7;
  const canEdit = can(staff, "calendar.edit");
  const shown = appts.filter((x) => x.status !== "cancelled");
  const summary = [
    tr("{n} citas", { n: shown.length }),
    shown.some((x) => x.bridal) && tr("{n} bodas", { n: new Set(shown.filter((x) => x.bridal).map((x) => x.title)).size }),
    shown.some((x) => x.status === "held") && tr("{n} apartadas", { n: shown.filter((x) => x.status === "held").length }),
    shown.some((x) => x.payment === "due") && tr("{n} falta pago", { n: shown.filter((x) => x.payment === "due").length }),
    maybe.length > 0 && tr(maybe.length === 1 ? "1 posible novia" : "{n} posibles novias", { n: maybe.length }),
  ].filter(Boolean).join(" · ");
  const sameMonth = days[0].slice(0, 7) === days[6]?.slice(0, 7);
  const title = view === "day"
    ? fd(date, "EEEE d 'de' MMMM 'de' yyyy")
    : `${fd(days[0], sameMonth ? "d" : "d 'de' MMMM")} – ${fd(days[6], "d 'de' MMMM 'de' yyyy")}`;
  const chip = "inline-flex h-[26px] items-center gap-1.5 rounded-full px-2.5 text-xs font-medium whitespace-nowrap";
  const chipOff = "bg-surface text-ink shadow-[0_0_0_0.5px_rgb(0_0_0/0.18)] hover:bg-sand dark:shadow-[0_0_0_0.5px_rgb(255_255_255/0.2)]";
  const filters = [sp.category, sp.bridal, sp.due, showCancelled].filter(Boolean).length;
  // phones: an iOS-style week strip and a row of artist avatars instead of the toolbar
  const week = Array.from({ length: 7 }, (_, i) => addDays(addDays(date, -((weekdayOf(date) + 6) % 7)), i));
  const narrow = new Intl.DateTimeFormat(locale === "en" ? "en-US" : "es-MX", { weekday: "narrow", timeZone: "UTC" });
  const todayD = todayLocal();
  const initials = (n: string) => { const w = n.trim().split(/\s+/); return (w.length > 1 ? w[0][0] + w[1][0] : w[0].slice(0, 2)).toUpperCase(); };
  return (
    <>
      <div className="-mx-4 -mt-5 mb-3 border-b border-line bg-surface/85 px-3 pt-2 pb-2.5 backdrop-blur-xl sm:hidden" data-testid="calendar-phone-head">
        <div className="flex items-center gap-1">
          <Link href={nav(addDays(date, -7))} className="flex items-center gap-0.5 py-1 text-[17px] font-medium text-accent capitalize" aria-label={tr("Anterior")}><Icon name="left" size={20} stroke={2.4} />{fd(week[0], "MMMM")}</Link>
          <Link href={nav(todayD)} className="ml-auto px-2 py-1 text-[15px] text-accent"><T>Hoy</T></Link>
          {canEdit && <Link href={`/calendar/new?date=${date}`} className="inline-flex size-9 items-center justify-center text-accent" aria-label={tr("Nueva cita")}><Icon name="plus" size={22} stroke={2.2} /></Link>}
        </div>
        <div className="mt-1 grid grid-cols-7 text-center">
          {week.map((w) => {
            const on = w === date && view === "day";
            const isToday = w === todayD;
            return (
              <Link key={w} href={nav(w, "day")} aria-current={on ? "date" : undefined} className="flex flex-col items-center gap-1 py-0.5">
                <span className="text-[11px] text-muted uppercase">{narrow.format(new Date(`${w}T12:00:00Z`))}</span>
                <span className={clsx("inline-flex size-8 items-center justify-center rounded-full text-[17px] tabular-nums", on && isToday && "bg-bad font-semibold text-white", on && !isToday && "bg-ink font-semibold text-paper", !on && isToday && "font-semibold text-bad")}>{Number(w.slice(8))}</span>
              </Link>
            );
          })}
        </div>
        <div className="mt-1.5 text-center text-[13px] font-semibold first-letter:uppercase">{view === "day" ? fd(date, "EEEE d 'de' MMMM 'de' yyyy") : title}</div>
        {!onlyOwn && (
          <div className="-mx-3 mt-1 flex gap-3 overflow-x-auto px-3 pt-1 pb-0.5 [scrollbar-width:none]">
            {data.artists.map((a) => {
              const on = picked.includes(a.id);
              return (
                <Link key={a.id} href={href({ artist: toggleArtist(a.id) })} aria-current={on ? "true" : undefined} className={clsx("flex w-12 shrink-0 flex-col items-center gap-1 text-[11px]", picked.length > 0 && !on && "opacity-40")}>
                  <span className="avatar-c inline-flex size-10 items-center justify-center rounded-full text-[11px] font-semibold" style={apptVars(a.color)}>{initials(a.name)}</span>
                  <span className="w-full truncate text-center">{a.name.split(" ")[0]}</span>
                </Link>
              );
            })}
          </div>
        )}
        <div className="mt-2 flex justify-center">
          <div className="seg">
            <Link href={nav(date, "day")} aria-current={view === "day" ? "page" : undefined}><T>Día</T></Link>
            <Link href={nav(date, "week")} aria-current={view === "week" ? "page" : undefined}><T>Semana</T></Link>
          </div>
        </div>
      </div>
      <div className="max-sm:hidden">
      <PageHeader
        title={title}
        subtitle={summary}
        actions={
          <>
            <div className="seg">
              <Link href={nav(date, "day")} aria-current={view === "day" ? "page" : undefined} className="flex items-center pointer-coarse:min-h-9"><T>Día</T></Link>
              <Link href={nav(date, "week")} aria-current={view === "week" ? "page" : undefined} className="flex items-center pointer-coarse:min-h-9"><T>Semana</T></Link>
            </div>
            <span className="w-2" aria-hidden />
            <Link className="btn" href={nav(todayLocal())}><T>Hoy</T></Link>
            <Link className="btn px-1.5" href={nav(addDays(date, -step))} aria-label={tr("Anterior")} title={tr("Anterior")}><Icon name="left" size={15} stroke={2.4} /></Link>
            <Link className="btn px-1.5" href={nav(addDays(date, step))} aria-label={tr("Siguiente")} title={tr("Siguiente")}><Icon name="right" size={15} stroke={2.4} /></Link>
            <button type="button" data-search-open className="hidden h-[30px] w-36 items-center gap-1.5 rounded-lg bg-fill px-2.5 text-[13px] text-muted hover:text-ink xl:flex"><Icon name="search" size={14} /><T>Buscar</T></button>
            {canEdit && <Link href={`/calendar/new?date=${date}`} className="btn btn-primary"><Icon name="plus" size={14} stroke={2.4} /><T>Nueva cita</T></Link>}
            {(canEdit || staff.artistId) && (
              <details className="relative">
                <summary className="btn list-none px-1.5 [&::-webkit-details-marker]:hidden" aria-label={tr("Más")} title={tr("Más")}><Icon name="more" size={15} /></summary>
                <div className="absolute right-0 z-30 mt-1 flex w-56 flex-col rounded-xl bg-surface p-1 text-[13px] shadow-xl ring-1 ring-black/10">
                  {canEdit && <Link href="/calendar/bulk" className="rounded-md px-3 py-1.5 hover:bg-fill"><T>Captura rápida (agendas)</T></Link>}
                  {staff.artistId && <Link href="/calendar/time-off" className="rounded-md px-3 py-1.5 hover:bg-fill"><T>Bloquear mi tiempo</T></Link>}
                </div>
              </details>
            )}
          </>
        }
      />
      </div>
      <Flash sp={sp} />
      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        {!onlyOwn && (
          <div className="contents max-sm:hidden">
            <Link href={href({ artist: "" })} aria-current={!picked.length ? "true" : undefined} className={clsx(chip, "px-3 font-semibold", !picked.length ? "bg-ink text-paper" : chipOff)}><T>Todas</T></Link>
            {data.artists.map((a) => {
              const on = picked.includes(a.id);
              return (
                <Link key={a.id} href={href({ artist: toggleArtist(a.id) })} aria-current={on ? "true" : undefined}
                  className={clsx(chip, "appt-chip pl-2", on ? "appt-chip-on" : chipOff)} style={apptVars(a.color)}>
                  <span className="size-2 rounded-full" style={{ background: a.color }} />{label(a)}
                </Link>
              );
            })}
          </div>
        )}
          <details className="group/f relative">
            <summary className={clsx(chip, chipOff, "cursor-pointer list-none [&::-webkit-details-marker]:hidden")}>
              <T>Filtros</T>{filters + (q ? 1 : 0) > 0 && <span className="rounded-full bg-accent/15 px-1.5 text-[11px] text-accent">{filters + (q ? 1 : 0)}</span>}
            </summary>
            <form className="absolute left-0 z-30 mt-2 grid w-[min(92vw,22rem)] grid-cols-2 items-center gap-2 rounded-xl bg-surface p-3 shadow-xl ring-1 ring-black/10">
              <input type="hidden" name="view" value={view} />
              {picked.length > 0 && <input type="hidden" name="artist" value={picked.join(",")} />}
              <input type="date" name="date" defaultValue={date} className="input col-span-2" aria-label={tr("Fecha")} />
              <select name="category" defaultValue={sp.category ?? ""} className="input col-span-2" aria-label={tr("Servicio")}>
                <Opt value="">Todos los servicios</Opt>
                <Opt value="social">Social</Opt><Opt value="hair">Peinado</Opt><Opt value="brows">Cejas</Opt><Opt value="bridal">Novias</Opt>
              </select>
              <div className="col-span-2 flex flex-col gap-2 py-1">
                <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="bridal" value="1" defaultChecked={!!sp.bridal} className="size-4 accent-primary" /> <T>Sólo bodas</T></label>
                <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="due" value="1" defaultChecked={!!sp.due} className="size-4 accent-primary" /> <T>Sólo con pago pendiente</T></label>
                <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="cancelled" value="1" defaultChecked={showCancelled} className="size-4 accent-primary" /> <T>Mostrar canceladas</T></label>
              </div>
              <input type="search" name="q" defaultValue={q} placeholder={tr("Buscar clienta (nombre, teléfono o @)")} aria-label={tr("Buscar clienta")} className="input col-span-2" />
              <button className="btn btn-primary col-span-2"><T>Filtrar</T></button>
            </form>
          </details>
        <div className="contents max-sm:hidden"><Legend week={view === "week"} color={data.artists[0]?.color} maybe={can(staff, "brides")} /></div>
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
      {unassigned.length > 0 && (
        <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-xl border border-dashed border-warn/60 px-3 py-2 text-[13px]" data-testid="maybe-unassigned">
          <span className="font-semibold"><T>Posibles novias sin artista asignada</T></span>
          {unassigned.map((b) => (
            <Link key={b.inquiryId} href={`/brides/${b.inquiryId}`} className="hover:underline">{b.name} <span className="text-muted">· {view === "week" ? `${fd(b.date, "EEE d MMM")} · ` : ""}{te("stage", b.stage)}</span></Link>
          ))}
        </div>
      )}
      <CalendarBoard
        view={view} days={days} artists={artistsShown.map((a) => ({ id: a.id, name: label(a), color: a.color }))}
        appts={appts} maybe={maybe} blocks={blocks} hours={hours} canEdit={canEdit} canCollect={can(staff, "payments.record")} tz={TZ} today={todayLocal()}
        range={{ from: from.toISOString(), to: to.toISOString(), artistIds: artistFilter ?? [] }}
        dayStart={timeToMinutes(settings["calendar.day_start"])} dayEnd={timeToMinutes(settings["calendar.day_end"])} slotMin={settings["calendar.slot_min"]}
      />
    </>
  );
}
