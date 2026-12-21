import Link from "next/link";
import { and, asc, eq, gt, gte, lt, notInArray } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { appointments, artists, clients, timeOff } from "@/db/schema";
import { PageHeader, Flash, Empty, clsx } from "@/components/ui";
import { SubmitButton, CopyButton } from "@/components/client";
import { Icon } from "@/components/icons";
import { addTimeOff, deleteTimeOff } from "../../settings/actions";
import { appUrl } from "@/lib/actions";
import { addDays, addMonths, localDate, localTime, todayLocal, weekdayOf, zonedDateTime } from "@/lib/time";
import { T, Opt } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";

const RET = "/calendar/time-off";
const KIND: Record<string, string> = { time_off: "Día libre / vacaciones", training: "Capacitación", travel: "Viaje", block: "Bloqueo" };

// An artist's own page: block time and subscribe to her calendar on the phone.
export default async function MyTimeOff({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff();
  const { tr, fd } = await getStaffI18n();
  const sp = await searchParams;
  if (!staff.artistId) {
    return (<><PageHeader title="Mis bloqueos" /><Empty><T>Tu usuario no está vinculado a una artista. Los bloqueos de cada artista se manejan en</T> <Link className="link" href="/settings/e/artists"><T>Ajustes → Artistas</T></Link>.</Empty></>);
  }
  const artistId = staff.artistId;
  const today = todayLocal();
  const month = /^\d{4}-\d{2}$/.test(sp.m ?? "") ? sp.m : today.slice(0, 7);
  const first = `${month}-01`;
  const gridStart = addDays(first, -((weekdayOf(first) + 6) % 7));
  const gridEnd = addDays(gridStart, 41);
  const now = new Date();
  const { a, off, clashes, monthOff } = await asStaff(staff.id, async (tx) => {
    const upcoming = await tx.select().from(timeOff).where(and(eq(timeOff.artistId, artistId), gte(timeOff.endsAt, now))).orderBy(asc(timeOff.startsAt));
    return {
      a: (await tx.select().from(artists).where(eq(artists.id, artistId)))[0],
      off: upcoming,
      // her own appointments that fall inside one of her upcoming blocks
      clashes: upcoming.length ? (await tx.select({ id: appointments.id, startsAt: appointments.startsAt, endsAt: appointments.endsAt, name: clients.fullName }).from(appointments)
        .leftJoin(clients, eq(clients.id, appointments.clientId))
        .where(and(eq(appointments.artistId, artistId), notInArray(appointments.status, ["cancelled", "no_show"]), gt(appointments.endsAt, now), lt(appointments.startsAt, upcoming[upcoming.length - 1].endsAt)))
        .orderBy(asc(appointments.startsAt))).filter((x) => upcoming.some((o) => x.startsAt < o.endsAt && x.endsAt > o.startsAt)) : [],
      monthOff: await tx.select({ startsAt: timeOff.startsAt, endsAt: timeOff.endsAt }).from(timeOff)
        .where(and(eq(timeOff.artistId, artistId), lt(timeOff.startsAt, zonedDateTime(addDays(gridEnd, 1), "00:00")), gt(timeOff.endsAt, zonedDateTime(gridStart, "00:00")))),
    };
  });
  const feed = a ? appUrl(`/api/ical/${a.icalToken}.ics`) : "";

  // the local days a block covers (an all-day block ends at 00:00 of the next day)
  const daysOf = (o: { startsAt: Date; endsAt: Date }) => {
    const out: string[] = [];
    const last = localDate(new Date(o.endsAt.getTime() - 1));
    for (let d = localDate(o.startsAt); d <= last && out.length < 400; d = addDays(d, 1)) out.push(d);
    return out;
  };
  const blocked = new Set(monthOff.flatMap(daysOf));
  const clashDays = new Set(clashes.map((c) => localDate(c.startsAt)));
  const allDay = (o: { startsAt: Date; endsAt: Date }) => localTime(o.startsAt) === "00:00" && localTime(o.endsAt) === "00:00";
  const when = (o: { startsAt: Date; endsAt: Date }) => {
    const ds = daysOf(o);
    if (allDay(o)) return ds.length === 1 ? tr("Todo el día") : `${fd(ds[0], "d MMM")} – ${fd(ds[ds.length - 1], "d MMM")}`;
    const s = localDate(o.startsAt), e = localDate(o.endsAt);
    return s === e ? `${localTime(o.startsAt)} – ${localTime(o.endsAt)}` : `${fd(s, "d MMM")} ${localTime(o.startsAt)} – ${fd(e, "d MMM")} ${localTime(o.endsAt)}`;
  };
  const days = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  const weekdays = Array.from({ length: 7 }, (_, i) => fd(addDays(gridStart, i), "EEEEE"));
  const row = "flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-0";

  return (
    <>
      <PageHeader title="Mis bloqueos" subtitle="Horas en que no se puede reservar contigo"
        actions={<>
          <Link href="/calendar" className="btn"><Icon name="calendar" size={14} /><T>Mi calendario</T></Link>
          <details className="relative">
            <summary className="btn cursor-pointer list-none"><Icon name="send" size={14} /><T>Ver mis citas en el teléfono</T></summary>
            <div className="card absolute right-0 z-20 mt-2 w-[min(24rem,calc(100vw-2rem))] rounded-2xl! p-3 shadow-xl">
              <p className="mb-2 text-[13px]"><T>Copia este enlace y agrégalo como calendario suscrito (iPhone: Ajustes → Calendario → Cuentas → Añadir cuenta → Otra → Calendario suscrito; Google Calendar: Otros calendarios → Desde URL). Se actualiza solo.</T></p>
              <div className="flex gap-2"><input readOnly value={feed} aria-label={tr("Enlace de calendario (iCal)")} className="input min-w-0 font-mono text-xs" /><CopyButton text={feed} /></div>
            </div>
          </details>
        </>} />
      <Flash sp={sp} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:items-start">
        <div className="grid gap-4">
          <section>
            <h2 className="mb-1.5 px-1 text-[13px] font-semibold"><T>Próximos bloqueos</T></h2>
            <ul className="card overflow-hidden rounded-[14px]! p-0!">
              {off.map((o) => (
                <li key={o.id} className={row}>
                  <span className="w-10 shrink-0 text-center leading-none">
                    <span className="block text-[10px] font-semibold text-bad uppercase">{fd(localDate(o.startsAt), "MMM")}</span>
                    <span className="block text-xl font-bold tabular-nums">{fd(localDate(o.startsAt), "d")}</span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold">{o.reason || tr(KIND[o.kind] ?? o.kind)}</span>
                    <span className="block truncate text-xs text-muted">{when(o)}{o.reason && <> · {tr(KIND[o.kind] ?? o.kind)}</>}</span>
                  </span>
                  <form action={deleteTimeOff}><input type="hidden" name="id" value={o.id} /><input type="hidden" name="_return" value={RET} /><SubmitButton className="btn-sm text-bad!"><T>Quitar</T></SubmitButton></form>
                </li>
              ))}
              {!off.length && <li className="px-4 py-3 text-[13px] text-muted"><T>Sin bloqueos próximos.</T></li>}
            </ul>
          </section>
          {clashes.map((c) => (
            <div key={c.id} role="alert" className="flex items-center gap-3 rounded-[14px] bg-bad/10 px-4 py-2.5 text-[13px] text-bad">
              <span className="ico bg-bad"><Icon name="excl" size={14} stroke={2.6} /></span>
              <span className="min-w-0 flex-1">
                <b><T>Choque:</T></b> {tr("el {date} tienes a {name} a las {time}. Muévela o acorta el bloqueo.", { date: fd(localDate(c.startsAt), "d MMM"), name: c.name ?? tr("una clienta"), time: localTime(c.startsAt) })}
              </span>
              <Link href={`/calendar/${c.id}`} className="btn btn-sm shrink-0"><T>Ver cita</T></Link>
            </div>
          ))}
          <section className="card rounded-[14px]! px-4 py-3.5">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-[17px] font-bold capitalize">{fd(first, "MMMM")} <span className="text-bad">{month.slice(0, 4)}</span></h2>
              <div className="flex gap-1">
                <Link href={`${RET}?m=${addMonths(first, -1).slice(0, 7)}`} className="btn btn-sm w-8 justify-center px-0" aria-label={tr("Mes anterior")}><Icon name="left" size={13} /></Link>
                <Link href={`${RET}?m=${addMonths(first, 1).slice(0, 7)}`} className="btn btn-sm w-8 justify-center px-0" aria-label={tr("Mes siguiente")}><Icon name="right" size={13} /></Link>
              </div>
            </div>
            <div className="grid grid-cols-7 text-center">
              {weekdays.map((w, i) => <div key={i} className="pb-1 text-[11px] font-semibold text-muted uppercase">{w}</div>)}
              {days.map((d) => (
                <div key={d} className="flex h-11 flex-col items-center justify-center gap-0.5">
                  <span className={clsx("inline-flex size-7 items-center justify-center rounded-full text-[14px] tabular-nums",
                    d.slice(0, 7) !== month && "text-muted/50", d === today && "bg-bad font-semibold text-white", blocked.has(d) && d !== today && "bg-fill")}>{fd(d, "d")}</span>
                  <span className={clsx("size-1.5 rounded-full", clashDays.has(d) ? "bg-bad" : blocked.has(d) ? "bg-muted" : "bg-transparent")} />
                </div>
              ))}
            </div>
            <p className="mt-2 text-xs text-muted"><T>Punto gris = bloqueo · punto rojo = choca con una cita</T></p>
          </section>
        </div>

        <section className="max-lg:order-first">
          <h2 className="mb-1.5 px-1 text-[13px] font-semibold"><T>Nuevo bloqueo</T></h2>
          <form action={addTimeOff} className="group">
            <input type="hidden" name="artistId" value={artistId} />
            <input type="hidden" name="_return" value={RET} />
            <div className="card overflow-hidden rounded-[14px]! p-0!">
              <div className={row}><input name="reason" placeholder={tr("Motivo: vacaciones, cita médica…")} aria-label={tr("Motivo")} className="w-full bg-transparent text-[14px] outline-none placeholder:text-muted" /></div>
              <label className={clsx(row, "cursor-pointer")}>
                <span className="flex-1 text-[14px]"><T>Todo el día</T></span>
                <input type="checkbox" name="all_day" defaultChecked className="peer sr-only" />
                <span aria-hidden className="relative h-[26px] w-11 rounded-full bg-line transition-colors peer-checked:bg-[#34c759] peer-focus-visible:ring-2 peer-focus-visible:ring-primary/40 after:absolute after:top-0.5 after:left-0.5 after:size-[22px] after:rounded-full after:bg-white after:shadow after:transition-all peer-checked:after:left-[1.25rem]" />
              </label>
              <div className={row}>
                <span className="flex-1 text-[14px]"><T>Empieza</T></span>
                <input type="date" name="start_date" defaultValue={today} required aria-label={tr("Empieza")} className="input h-8 w-auto py-0 text-[13px]" />
                <input type="time" name="start_time" aria-label={tr("Hora de inicio")} className="input h-8 w-auto py-0 text-[13px] group-has-checked:hidden" />
              </div>
              <div className={row}>
                <span className="flex-1 text-[14px]"><T>Termina</T></span>
                <input type="date" name="end_date" aria-label={tr("Termina")} className="input h-8 w-auto py-0 text-[13px]" />
                <input type="time" name="end_time" aria-label={tr("Hora de fin")} className="input h-8 w-auto py-0 text-[13px] group-has-checked:hidden" />
              </div>
              <label className={row}>
                <span className="flex-1 text-[14px]"><T>Tipo</T></span>
                <select name="kind" className="bg-transparent text-right text-[13px] text-muted outline-none">
                  {Object.entries(KIND).map(([k, label]) => <Opt key={k} value={k}>{label}</Opt>)}
                </select>
              </label>
            </div>
            <SubmitButton className="btn-primary mt-3 w-full justify-center"><T>Agregar bloqueo</T></SubmitButton>
            <p className="mt-2 px-1 text-xs text-muted"><T>Las clientas no podrán reservar en esas horas. Las citas ya agendadas no se mueven solas. Si no pones fin, dura solo ese día.</T></p>
          </form>
        </section>
      </div>
    </>
  );
}
