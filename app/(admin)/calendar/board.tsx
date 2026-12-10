"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import clsx from "clsx";
import { moveAppt } from "./actions";
import { T, useTr } from "@/components/staff-lang";
import { Modal } from "@/components/modal";
import { zonedDateTime } from "@/lib/time";
import { scheduleWarnings, type ScheduleWarning } from "@/lib/availability/schedule-warnings";

export type CalAppt = {
  id: string; artistId: string; start: string; end: string; title: string; subtitle: string;
  status: string; payment: "none" | "unpaid" | "deposit" | "paid" | "due"; bridal: boolean;
};
export type CalBlock = { artistId: string; start: string; end: string; label: string };
export type CalHours = { artistId: string; weekday: number; start: string; end: string };
export type BoardProps = {
  view: "day" | "week"; days: string[]; artists: { id: string; name: string; color: string }[];
  appts: CalAppt[]; blocks: CalBlock[]; hours: CalHours[]; dayStart: number; dayEnd: number; slotMin: number;
  canEdit: boolean; tz: string;
};

const ROW_PX = 26;
const PAY: Record<CalAppt["payment"], { label: string; cls: string }> = {
  none: { label: "", cls: "" },
  unpaid: { label: "Sin anticipo", cls: "bg-bad" },
  deposit: { label: "Anticipo", cls: "bg-warn" },
  paid: { label: "Pagada", cls: "bg-ok" },
  due: { label: "", cls: "" }, // shown as the "Falta pago" tag instead
};

/** Completed services: a check when settled, a red tag when money is still missing. */
function DoneMark({ x }: { x: CalAppt }) {
  const { tr } = useTr();
  if (x.payment === "due") return <span className="shrink-0 rounded bg-bad px-1 text-[9px] font-semibold uppercase leading-3.5 text-white" title={tr("Completada, falta pago")}>{tr("Falta pago")}</span>;
  if (x.status === "completed") return <span className="shrink-0 font-bold text-ok" title={tr("Completada")}>✓</span>;
  return null;
}

function localParts(iso: string, tz: string) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
  const p = Object.fromEntries(f.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  const hour = p.hour === "24" ? 0 : Number(p.hour);
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: hour * 60 + Number(p.minute) };
}
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const weekday = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();

export function CalendarBoard(p: BoardProps) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const { tr } = useTr();

  // a drop only proposes the move; it is saved once the confirmation dialog is accepted
  const [move, setMove] = useState<Move | null>(null);

  function drop(artistId: string, date: string, time: string) {
    const id = dragId;
    setDragId(null);
    if (!id || !p.canEdit) return;
    const appt = p.appts.find((x) => x.id === id);
    if (!appt) return;
    const to = zonedDateTime(date, time, p.tz);
    if (+to === +new Date(appt.start) && artistId === appt.artistId) return; // dropped where it was
    setMove({ appt, artistId, date, time, to });
  }

  function confirmMove(reason: string, notify: boolean) {
    const m = move;
    if (!m) return;
    start(async () => {
      const r = await moveAppt(m.appt.id, m.artistId, m.date, m.time, reason, notify);
      if (!r.ok) setError(tr(r.error ?? "No se pudo mover"));
      else setError(null);
      setNotice(r.ok && r.notice ? tr(r.notice) : null);
      setMove(null);
      router.refresh();
    });
  }

  return (
    <div className={clsx(pending && "opacity-70")}>
      {notice && <div role="status" className="mb-3 rounded-md border border-ok/30 bg-ok/10 px-3 py-2 text-sm text-ok">{notice}</div>}
      {error && <div role="alert" className="mb-3 rounded-md border border-bad/30 bg-bad/10 px-3 py-2 text-sm text-bad">{error}</div>}
      <MoveDialog move={move} artists={p.artists} hours={p.hours} blocks={p.blocks} tz={p.tz} pending={pending} onCancel={() => setMove(null)} onConfirm={confirmMove} />
      {p.view === "day" ? <DayView {...p} onDragStart={setDragId} onDrop={drop} /> : <WeekView {...p} onDragStart={setDragId} onDrop={drop} />}
      <div className="mt-3 flex flex-wrap gap-3 text-xs text-muted">
        <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-bad" /> <T>Sin anticipo</T></span>
        <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-warn" /> <T>Anticipo pagado</T></span>
        <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-ok" /> <T>Pagada</T></span>
        <span className="flex items-center gap-1"><span className="inline-block h-3 w-4 border border-dashed border-ink" /> <T>Apartada (esperando pago)</T></span>
        <span className="flex items-center gap-1"><span className="font-bold text-ok">✓</span> <T>Completada y pagada</T></span>
        <span className="flex items-center gap-1"><span className="rounded bg-bad px-1 text-[9px] font-semibold uppercase leading-3.5 text-white"><T>Falta pago</T></span> <T>Completada, falta pago</T></span>
        {p.canEdit && <span><T>Arrastra una cita para moverla; haz clic en un espacio vacío para crear una.</T></span>}
      </div>
    </div>
  );
}

type Move = { appt: CalAppt; artistId: string; date: string; time: string; to: Date };

/** "Reschedule this appointment from … to …?" with an optional reason that goes into the history. */
function MoveDialog({ move, artists, hours, blocks, tz, pending, onCancel, onConfirm }: {
  move: Move | null; artists: BoardProps["artists"]; hours: CalHours[]; blocks: CalBlock[]; tz: string;
  pending: boolean; onCancel: () => void; onConfirm: (reason: string, notify: boolean) => void;
}) {
  const { tr, fdt } = useTr();
  const [reason, setReason] = useState("");
  const [notify, setNotify] = useState(false);
  const name = (id: string) => artists.find((a) => a.id === id)?.name ?? "";
  const reset = () => { setReason(""); setNotify(false); };
  const close = () => { if (!pending) { reset(); onCancel(); } };
  const warnings = move ? scheduleWarnings({
    date: move.date, start: move.to, end: new Date(+move.to + (+new Date(move.appt.end) - +new Date(move.appt.start))), tz,
    hours: hours.filter((h) => h.artistId === move.artistId).map((h) => ({ weekday: h.weekday, startTime: h.start, endTime: h.end })),
    timeOff: blocks.filter((b) => b.artistId === move.artistId),
  }) : [];
  const warnText = (w: ScheduleWarning) => {
    const n = name(move!.artistId);
    if (w.kind === "day_off") return tr("{name} no trabaja ese día.", { name: n });
    if (w.kind === "outside_hours") return tr("Queda fuera del horario de {name}.", { name: n });
    return tr("{name} tiene un bloqueo: {label}.", { name: n, label: w.label });
  };
  return (
    <Modal open={!!move} onClose={close}>
      {move && (
        <form onSubmit={(e) => { e.preventDefault(); onConfirm(reason, notify); reset(); }} data-testid="move-dialog">
          <h2 className="text-lg font-semibold"><T>Reprogramar cita</T></h2>
          <p className="mt-1 text-sm text-muted">{move.appt.title}{move.appt.subtitle ? ` · ${move.appt.subtitle}` : ""}</p>
          <p className="mt-3 text-sm">
            {tr("¿Reprogramar esta cita del {from} al {to}?", { from: fdt(move.appt.start, "EEE d MMM, HH:mm"), to: fdt(move.to, "EEE d MMM, HH:mm") })}
          </p>
          {move.artistId !== move.appt.artistId && (
            <p className="mt-1 text-sm">{tr("Artista: {from} → {to}", { from: name(move.appt.artistId), to: name(move.artistId) })}</p>
          )}
          {warnings.length > 0 && (
            <div role="alert" data-testid="move-warning" className="mt-3 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
              {warnings.map((w, i) => <div key={i}>⚠ {warnText(w)}</div>)}
              <div className="text-xs text-muted"><T>Puedes reprogramarla de todos modos.</T></div>
            </div>
          )}
          <label className="mt-4 block">
            <span className="label"><T>Motivo (opcional)</T></span>
            <input name="reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} autoFocus className="input" placeholder={tr("Ej. la clienta pidió cambiar la hora")} />
          </label>
          <label className="mt-3 flex items-start gap-2 text-sm">
            <input type="checkbox" name="notify" checked={notify} onChange={(e) => setNotify(e.target.checked)} className="mt-0.5 accent-ink" />
            <span><T>Avisar a la clienta del cambio</T><span className="block text-xs text-muted"><T>Le llega la nueva fecha y hora por correo o chat, como los demás avisos.</T></span></span>
          </label>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className="btn" onClick={close} disabled={pending}><T>Cancelar</T></button>
            <button type="submit" className="btn btn-primary" disabled={pending}><T>Reprogramar</T></button>
          </div>
        </form>
      )}
    </Modal>
  );
}

type ViewProps = BoardProps & { onDragStart: (id: string) => void; onDrop: (artistId: string, date: string, time: string) => void };

function DayView(p: ViewProps) {
  const router = useRouter();
  const { tr } = useTr();
  const date = p.days[0];
  const rows = Math.ceil((p.dayEnd - p.dayStart) / p.slotMin);
  const height = rows * ROW_PX;
  const yOf = (min: number) => ((min - p.dayStart) / p.slotMin) * ROW_PX;
  const timeAt = (y: number) => p.dayStart + Math.max(0, Math.floor(y / ROW_PX)) * p.slotMin;

  return (
    <div className="card overflow-x-auto">
      <div className="grid min-w-fit" style={{ gridTemplateColumns: `56px repeat(${p.artists.length}, minmax(150px, 1fr))` }}>
        <div className="sticky left-0 z-10 border-b border-line bg-white" />
        {p.artists.map((a) => (
          <div key={a.id} className="border-b border-l border-line px-2 py-2 text-sm font-medium">
            <span className="mr-1.5 inline-block size-2.5 rounded-full align-middle" style={{ background: a.color }} />{a.name}
          </div>
        ))}
        <div className="sticky left-0 z-10 bg-white" style={{ height }}>
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className="pr-1 text-right text-[10px] text-muted" style={{ height: ROW_PX }}>
              {(p.dayStart + i * p.slotMin) % 60 === 0 ? hhmm(p.dayStart + i * p.slotMin) : ""}
            </div>
          ))}
        </div>
        {p.artists.map((a) => {
          const working = p.hours.filter((h) => h.artistId === a.id && h.weekday === weekday(date));
          return (
            <div
              key={a.id}
              data-testid={`col-${a.name}`}
              className="relative border-l border-line"
              style={{ height, backgroundImage: `repeating-linear-gradient(to bottom, transparent 0, transparent ${ROW_PX - 1}px, #efe8dd ${ROW_PX - 1}px, #efe8dd ${ROW_PX}px)` }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                p.onDrop(a.id, date, hhmm(timeAt(e.clientY - r.top)));
              }}
              onClick={(e) => {
                if (!p.canEdit || e.target !== e.currentTarget) return;
                const r = e.currentTarget.getBoundingClientRect();
                router.push(`/calendar/new?artist=${a.id}&date=${date}&time=${hhmm(timeAt(e.clientY - r.top))}`);
              }}
            >
              {/* outside working hours */}
              <div className="pointer-events-none absolute inset-0 bg-sand/70" style={{ clipPath: working.length ? undefined : "none" }}>
                {working.map((w, i) => {
                  const s = Math.max(p.dayStart, Number(w.start.slice(0, 2)) * 60 + Number(w.start.slice(3, 5)));
                  const e = Math.min(p.dayEnd, Number(w.end.slice(0, 2)) * 60 + Number(w.end.slice(3, 5)));
                  return <div key={i} className="absolute inset-x-0 bg-white" style={{ top: yOf(s), height: Math.max(0, yOf(e) - yOf(s)) }} />;
                })}
              </div>
              {p.blocks.filter((b) => b.artistId === a.id).map((b, i) => {
                const s = clampMin(b.start, date, p, "start");
                const e = clampMin(b.end, date, p, "end");
                if (e <= s) return null;
                return (
                  <div key={i} className="pointer-events-none absolute inset-x-1 rounded border border-line bg-[repeating-linear-gradient(45deg,#efe8dd,#efe8dd_6px,#faf7f2_6px,#faf7f2_12px)] px-1.5 text-[11px] text-muted" style={{ top: yOf(s), height: yOf(e) - yOf(s) }}>
                    {b.label}
                  </div>
                );
              })}
              {p.appts.filter((x) => x.artistId === a.id).map((x) => {
                const s = clampMin(x.start, date, p, "start");
                const e = clampMin(x.end, date, p, "end");
                if (e <= s) return null;
                return (
                  <a
                    key={x.id}
                    href={`/calendar/${x.id}`}
                    draggable={p.canEdit}
                    onDragStart={() => p.onDragStart(x.id)}
                    data-testid="appt"
                    className={clsx(
                      "absolute inset-x-1 overflow-hidden rounded border-l-4 px-1.5 py-0.5 text-[11px] leading-tight shadow-sm hover:z-10 hover:ring-accent",
                      x.payment === "due" ? "bg-[#fbf1f1] ring-2 ring-bad" : "bg-white ring-1 ring-line",
                      x.status === "held" && "border-dashed ring-dashed",
                      x.status === "completed" && x.payment !== "due" && "opacity-60",
                      x.status === "no_show" && "line-through opacity-60",
                    )}
                    style={{ top: yOf(s) + 1, height: Math.max(ROW_PX - 2, yOf(e) - yOf(s) - 2), borderLeftColor: a.color }}
                    title={`${x.title} · ${x.subtitle}`}
                  >
                    <div className="flex items-center gap-1 font-medium">
                      {PAY[x.payment].cls && <span className={clsx("size-1.5 shrink-0 rounded-full", PAY[x.payment].cls)} title={tr(PAY[x.payment].label)} />}
                      <DoneMark x={x} />
                      <span className="truncate">{hhmm(localParts(x.start, p.tz).minutes)} {x.title}</span>
                    </div>
                    <div className="truncate text-muted">{x.bridal ? "💍 " : ""}{x.subtitle}</div>
                  </a>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function clampMin(iso: string, date: string, p: BoardProps, edge: "start" | "end") {
  const l = localParts(iso, p.tz);
  if (l.date < date) return p.dayStart;
  if (l.date > date) return p.dayEnd;
  return edge === "start" ? Math.max(p.dayStart, l.minutes) : Math.min(p.dayEnd, l.minutes);
}

function WeekView(p: ViewProps) {
  const router = useRouter();
  const { locale } = useTr();
  const fmt = new Intl.DateTimeFormat(locale === "en" ? "en-US" : "es-MX", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  return (
    <div className="card overflow-x-auto">
      <table className="w-full min-w-[900px] table-fixed border-collapse text-xs">
        <thead>
          <tr>
            <th className="w-32 border-b border-line p-2 text-left font-medium text-muted"><T>Artista</T></th>
            {p.days.map((d) => (
              <th key={d} className="border-b border-l border-line p-2 text-left font-medium">
                <a className="link capitalize" href={`/calendar?view=day&date=${d}`}>{fmt.format(new Date(`${d}T12:00:00Z`))}</a>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {p.artists.map((a) => (
            <tr key={a.id}>
              <td className="border-b border-line p-2 align-top text-sm font-medium">
                <span className="mr-1.5 inline-block size-2.5 rounded-full" style={{ background: a.color }} />{a.name}
              </td>
              {p.days.map((d) => {
                const items = p.appts.filter((x) => x.artistId === a.id && localParts(x.start, p.tz).date === d);
                const blocks = p.blocks.filter((b) => b.artistId === a.id && localParts(b.start, p.tz).date <= d && localParts(b.end, p.tz).date >= d);
                const works = p.hours.some((h) => h.artistId === a.id && h.weekday === weekday(d));
                return (
                  <td
                    key={d}
                    className={clsx("h-20 border-b border-l border-line p-1 align-top", !works && "bg-sand/60")}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      const id = e.dataTransfer.getData("text/appt-time");
                      p.onDrop(a.id, d, id || "10:00");
                    }}
                    onDoubleClick={() => p.canEdit && router.push(`/calendar/new?artist=${a.id}&date=${d}&time=10:00`)}
                  >
                    {blocks.map((b, i) => <div key={i} className="mb-1 rounded bg-sand px-1 text-[10px] text-muted">{b.label}</div>)}
                    {items.map((x) => (
                      <a
                        key={x.id}
                        href={`/calendar/${x.id}`}
                        draggable={p.canEdit}
                        onDragStart={(e) => {
                          e.dataTransfer.setData("text/appt-time", hhmm(localParts(x.start, p.tz).minutes));
                          p.onDragStart(x.id);
                        }}
                        className={clsx("mb-1 flex items-center gap-1 truncate rounded border-l-2 px-1 py-0.5 hover:ring-accent", x.payment === "due" ? "bg-[#fbf1f1] ring-2 ring-bad" : "bg-white ring-1 ring-line", x.status === "held" && "border-dashed", x.status === "completed" && x.payment !== "due" && "opacity-60")}
                        style={{ borderLeftColor: a.color }}
                        title={`${x.title} · ${x.subtitle}`}
                      >
                        {PAY[x.payment].cls && <span className={clsx("size-1.5 shrink-0 rounded-full", PAY[x.payment].cls)} />}
                        <DoneMark x={x} />
                        <span className="font-medium">{hhmm(localParts(x.start, p.tz).minutes)}</span>
                        <span className="truncate">{x.bridal ? "💍 " : ""}{x.title}</span>
                      </a>
                    ))}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
