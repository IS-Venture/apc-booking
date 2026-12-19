"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import clsx from "clsx";
import { calendarVersionAction, moveAppt, quickApptStatus } from "./actions";
import { ChatLinks } from "@/components/chat-links";
import { T, useTr } from "@/components/staff-lang";
import { Modal } from "@/components/modal";
import { zonedDateTime } from "@/lib/time";
import { scheduleWarnings, type ScheduleWarning } from "@/lib/availability/schedule-warnings";
import { apptVars, ARTIST_SWATCHES } from "@/lib/colors";
import { money } from "@/lib/format";
import { Icon } from "@/components/icons";

export type CalAppt = {
  id: string; artistId: string; start: string; end: string; title: string; subtitle: string;
  status: string; payment: "none" | "unpaid" | "deposit" | "paid" | "due"; bridal: boolean;
  service: string; statusLabel: string; notes: string | null; phone: string | null; instagram: string | null;
  location: "studio" | "on_site"; address: string | null;
  /** still owed on the appointment, cents (0 for bridal days: the wedding schedule holds that) */
  dueCents: number;
};
export type CalBlock = { artistId: string; start: string; end: string; label: string };
export type CalHours = { artistId: string; weekday: number; start: string; end: string };
export type BoardProps = {
  view: "day" | "week"; days: string[]; artists: { id: string; name: string; color: string }[];
  appts: CalAppt[]; blocks: CalBlock[]; hours: CalHours[]; dayStart: number; dayEnd: number; slotMin: number;
  canEdit: boolean; tz: string;
  /** may record payments (shows "Cobrar" in the quick view) */
  canCollect?: boolean;
  /** local studio date when the page was rendered (the board keeps its own clock after that) */
  today: string;
  /** what the page loaded, so open calendars can notice changes made by other staff */
  range: { from: string; to: string; artistIds: string[] };
};

const ROW_PX = 26;
const LIVE_POLL_MS = 20_000;
const LONG_PRESS_MS = 500;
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
  if (x.status === "completed") return <span className="inline-flex size-3 shrink-0 items-center justify-center rounded-full bg-ok text-[8px] font-bold text-white" title={tr("Completada")}>✓</span>;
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
  // "move" mode (from the quick view or a long press on touch screens): the next tap on a free slot proposes the move
  const [moving, setMoving] = useState<CalAppt | null>(null);
  const [peek, setPeek] = useState<Peek | null>(null);
  const now = useNow();

  function propose(id: string | null, artistId: string, date: string, time: string) {
    if (!id || !p.canEdit) return;
    const appt = p.appts.find((x) => x.id === id);
    if (!appt || appt.status === "cancelled") return;
    const to = zonedDateTime(date, time, p.tz);
    if (+to === +new Date(appt.start) && artistId === appt.artistId) return; // dropped where it was
    setMove({ appt, artistId, date, time, to });
  }

  function drop(artistId: string, date: string, time: string) {
    const id = dragId;
    setDragId(null);
    propose(id, artistId, date, time);
  }

  function pick(artistId: string, date: string, time: string) {
    const m = moving;
    setMoving(null);
    propose(m?.id ?? null, artistId, date, time);
  }

  useEffect(() => {
    if (!moving) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMoving(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [moving]);

  useLiveRefresh(p.range, !!(move || moving || peek || pending || dragId));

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

  function setStatus(x: CalAppt, status: "confirmed" | "no_show" | "cancelled") {
    start(async () => {
      const r = await quickApptStatus(x.id, status);
      if (!r.ok) setError(tr(r.error ?? "No se pudo guardar"));
      else setError(null);
      setNotice(r.ok ? tr("Estado actualizado") : null);
      setPeek(null);
      router.refresh();
    });
  }

  const view: ViewProps = {
    ...p, now, moving, onDragStart: setDragId, onDrop: drop, onPick: pick,
    onOpen: (x, el) => { if (!moving) setPeek({ appt: x, rect: el.getBoundingClientRect() }); },
    onLongPress: (x) => { if (p.canEdit && x.status !== "cancelled") { setPeek(null); setMoving(x); navigator.vibrate?.(30); } },
  };

  return (
    <div className={clsx(pending && "opacity-70")}>
      {notice && <div role="status" className="mb-3 rounded-md border border-ok/30 bg-ok/10 px-3 py-2 text-sm text-ok">{notice}</div>}
      {error && <div role="alert" className="mb-3 rounded-md border border-bad/30 bg-bad/10 px-3 py-2 text-sm text-bad">{error}</div>}
      {moving && (
        <div role="status" data-testid="move-mode" className="sticky top-0 z-30 mb-3 flex flex-wrap items-center gap-2 rounded-md border border-accent/40 bg-surface px-3 py-2 text-sm shadow-sm">
          <span>{tr("Moviendo {title}: toca el nuevo horario en el calendario.", { title: `${hhmm(localParts(moving.start, p.tz).minutes)} ${moving.title}` })}</span>
          <button type="button" className="btn btn-sm ml-auto" onClick={() => setMoving(null)}><T>Cancelar</T></button>
        </div>
      )}
      <MoveDialog move={move} artists={p.artists} hours={p.hours} blocks={p.blocks} tz={p.tz} pending={pending} onCancel={() => setMove(null)} onConfirm={confirmMove} />
      {peek && (
        <QuickView
          peek={peek} artist={p.artists.find((a) => a.id === peek.appt.artistId)} canEdit={p.canEdit} canCollect={!!p.canCollect} pending={pending} tz={p.tz}
          onClose={() => setPeek(null)} onMove={() => { setMoving(peek.appt); setPeek(null); }} onStatus={(s) => setStatus(peek.appt, s)}
        />
      )}
      {p.view === "day" ? <DayView {...view} /> : <WeekView {...view} />}
      <Legend color={p.artists[0]?.color ?? ARTIST_SWATCHES[0]} canEdit={p.canEdit} />
    </div>
  );
}

/** What the blocks mean, drawn with the same blocks (in the first artist's colour). */
function Legend({ color, canEdit }: { color: string; canEdit: boolean }) {
  const sample = (props: { status: string; pay?: string; bridal?: boolean }, label: string, mark?: React.ReactNode) => (
    <span className="flex items-center gap-1.5">
      <span className="appt-c inline-flex h-5 w-9 items-center justify-end rounded px-1" style={apptVars(color)} data-status={props.status} data-pay={props.pay} data-bridal={props.bridal || undefined}>{mark}</span>
      <T>{label}</T>
    </span>
  );
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted" data-testid="calendar-legend">
      {sample({ status: "confirmed" }, "Confirmada")}
      {sample({ status: "held" }, "Apartada (esperando pago)")}
      {sample({ status: "completed" }, "Completada y pagada", <span className="inline-flex size-3 items-center justify-center rounded-full bg-ok text-[8px] font-bold text-white">✓</span>)}
      {sample({ status: "completed", pay: "due" }, "Completada, falta pago")}
      {sample({ status: "confirmed", bridal: true }, "Boda")}
      <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-bad" /> <T>Sin anticipo</T></span>
      <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-warn" /> <T>Anticipo pagado</T></span>
      <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-ok" /> <T>Pagada</T></span>
      {canEdit && <span className="basis-full"><T>Haz clic en una cita para ver sus datos; arrástrala (o mantén el dedo encima) para moverla; haz clic en un espacio vacío para crear una.</T></span>}
    </div>
  );
}

/** The current time, ticking every 30 seconds; null until mounted so server and client render the same. */
function useNow() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setNow(new Date());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 30_000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, []);
  return now;
}

/**
 * Live updates between staff: polls a fingerprint of the visible range and refreshes the page when
 * someone else changed it. Waits while a dialog, the quick view or a move is open so nothing jumps under the user.
 */
function useLiveRefresh(range: BoardProps["range"], busy: boolean) {
  const router = useRouter();
  const seen = useRef<string | null>(null);
  const stale = useRef(false);
  const busyRef = useRef(busy);
  const key = `${range.from}|${range.to}|${range.artistIds.join(",")}`;

  useEffect(() => {
    seen.current = null;
    stale.current = false;
    let alive = true;
    let running = false;
    async function check() {
      if (running || document.hidden) return;
      running = true;
      try {
        const v = await calendarVersionAction(range.from, range.to, range.artistIds);
        if (!alive || !v) return;
        if (seen.current === null) seen.current = v;
        else if (v !== seen.current) {
          seen.current = v;
          stale.current = true;
        }
        if (stale.current && !busyRef.current) {
          stale.current = false;
          router.refresh();
        }
      } catch {
        // offline or signed out: try again on the next tick
      } finally {
        running = false;
      }
    }
    check();
    const t = setInterval(check, LIVE_POLL_MS);
    const onVisible = () => { if (!document.hidden) check(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      alive = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // a change that arrived while busy is shown as soon as the dialog closes
  useEffect(() => {
    busyRef.current = busy;
    if (!busy && stale.current) {
      stale.current = false;
      router.refresh();
    }
  }, [busy, router]);
}

type Peek = { appt: CalAppt; rect: DOMRect };
const HIDDEN: React.CSSProperties = { visibility: "hidden" };

/** Quick view of an appointment next to where it was clicked, with the common actions. */
function QuickView({ peek, artist, canEdit, canCollect, pending, tz, onClose, onMove, onStatus }: {
  peek: Peek; artist?: { name: string; color: string }; canEdit: boolean; canCollect: boolean; pending: boolean; tz: string;
  onClose: () => void; onMove: () => void; onStatus: (s: "confirmed" | "no_show" | "cancelled") => void;
}) {
  const { tr, te, fdt } = useTr();
  const ref = useRef<HTMLDivElement>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const x = peek.appt;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // placed by hand once its size is known: next to the appointment, or as a bottom sheet on phones
    const r = peek.rect;
    const place = vw < 640
      ? { left: "8px", right: "8px", bottom: "8px", top: "" }
      : { left: `${r.right + 8 + w <= vw - 8 ? r.right + 8 : Math.max(8, r.left - 8 - w)}px`, top: `${Math.min(Math.max(8, r.top), Math.max(8, vh - h - 8))}px`, right: "", bottom: "" };
    Object.assign(el.style, place, { visibility: "visible" });
  }, [peek, confirmCancel]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const onDown = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  const open = !["cancelled", "completed", "no_show"].includes(x.status);
  return (
    <div
      ref={ref} role="dialog" aria-label={x.title} data-testid="quick-view"
      className="fixed z-40 w-auto rounded-xl border border-line bg-surface p-4 text-sm text-ink shadow-xl sm:w-80"
      style={HIDDEN}
    >
      <div className="flex items-start gap-2">
        <span className="mt-1.5 size-2.5 shrink-0 rounded-full" style={{ background: artist?.color }} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-base font-semibold">{x.bridal ? "💍 " : ""}{x.title}</div>
          <div className="text-muted">{fdt(x.start, "EEE d MMM")} · {hhmm(localParts(x.start, tz).minutes)}–{hhmm(localParts(x.end, tz).minutes)}</div>
        </div>
        <button type="button" className="-mr-1 -mt-1 px-1 text-lg leading-none text-muted hover:text-ink" onClick={onClose} aria-label={tr("Cerrar")}>×</button>
      </div>
      <dl className="mt-3 space-y-1">
        <div className="flex gap-2"><dt className="w-20 shrink-0 text-muted"><T>Servicio</T></dt><dd>{x.service}</dd></div>
        <div className="flex gap-2"><dt className="w-20 shrink-0 text-muted"><T>Artista</T></dt><dd>{artist?.name}</dd></div>
        <div className="flex gap-2"><dt className="w-20 shrink-0 text-muted"><T>Estado</T></dt><dd>{x.statusLabel}{x.payment !== "none" && ` · ${te("paymentBadge", x.payment)}`}</dd></div>
        {x.location === "on_site" && <div className="flex gap-2"><dt className="w-20 shrink-0 text-muted"><T>Lugar</T></dt><dd>{te("location", x.location)}{x.address ? ` · ${x.address}` : ""}</dd></div>}
        {x.phone && <div className="flex gap-2"><dt className="w-20 shrink-0 text-muted"><T>Teléfono</T></dt><dd><a className="link" href={`tel:${x.phone}`}>{x.phone}</a></dd></div>}
        {x.notes && <div className="flex gap-2"><dt className="w-20 shrink-0 text-muted"><T>Notas</T></dt><dd className="line-clamp-3 whitespace-pre-line">{x.notes}</dd></div>}
      </dl>
      {x.dueCents > 0 && x.status !== "cancelled" && (
        <div className={clsx("mt-3 flex items-center gap-2 rounded-lg px-3 py-2", x.payment === "due" ? "bg-bad/10 text-bad" : "bg-fill")}>
          <span className="flex-1"><T>Por cobrar</T> <b className="tabular-nums">{money(x.dueCents)}</b></span>
          {canCollect && <Link href={`/calendar/${x.id}?cobrar=1#cobrar`} className="btn btn-sm btn-primary" data-testid="quick-collect"><Icon name="dollar" size={13} />{tr("Cobrar {amount}", { amount: money(x.dueCents) })}</Link>}
        </div>
      )}
      {(x.phone || x.instagram) && <div className="mt-3"><ChatLinks phone={x.phone} instagram={x.instagram} inbox={false} /></div>}
      {confirmCancel ? (
        <div className="mt-4 rounded-md border border-bad/30 bg-bad/5 p-2">
          <p><T>¿Cancelar esta cita? Se libera el horario.</T></p>
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" className="btn btn-sm" onClick={() => setConfirmCancel(false)} disabled={pending}><T>No</T></button>
            <button type="button" className="btn btn-sm border-bad text-bad" onClick={() => onStatus("cancelled")} disabled={pending}><T>Sí, cancelar</T></button>
          </div>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2">
          <Link href={`/calendar/${x.id}`} className={clsx("btn btn-sm", !(canCollect && x.dueCents > 0) && "btn-primary")}><T>Abrir cita</T></Link>
          {canEdit && open && <button type="button" className="btn btn-sm" onClick={onMove} disabled={pending}><T>Mover</T></button>}
          {canEdit && x.status === "held" && <button type="button" className="btn btn-sm" onClick={() => onStatus("confirmed")} disabled={pending}><T>Confirmar</T></button>}
          {canEdit && x.status === "confirmed" && <button type="button" className="btn btn-sm" onClick={() => onStatus("no_show")} disabled={pending}><T>No asistió</T></button>}
          {canEdit && open && <button type="button" className="btn btn-sm text-bad" onClick={() => setConfirmCancel(true)} disabled={pending}><T>Cancelar cita</T></button>}
          {canEdit && x.status === "cancelled" && <button type="button" className="btn btn-sm" onClick={() => onStatus("confirmed")} disabled={pending}><T>Reactivar</T></button>}
        </div>
      )}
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
            <input type="checkbox" name="notify" checked={notify} onChange={(e) => setNotify(e.target.checked)} className="mt-0.5 accent-primary" />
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

type ViewProps = BoardProps & {
  now: Date | null; moving: CalAppt | null;
  onDragStart: (id: string | null) => void; onDrop: (artistId: string, date: string, time: string) => void;
  onPick: (artistId: string, date: string, time: string) => void;
  onOpen: (x: CalAppt, el: HTMLElement) => void; onLongPress: (x: CalAppt) => void;
};

/**
 * Click opens the quick view (a modifier click still opens the page), mouse drag moves,
 * and a long press on a touch screen starts "move" mode, since touch screens cannot drag.
 */
function useApptHandlers(p: ViewProps) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressed = useRef(false);
  const clear = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  return (x: CalAppt, extra?: { onDragStart?: (e: React.DragEvent) => void }) => ({
    href: `/calendar/${x.id}`,
    draggable: p.canEdit && x.status !== "cancelled",
    onDragStart: (e: React.DragEvent) => { extra?.onDragStart?.(e); p.onDragStart(x.id); },
    onDragEnd: () => p.onDragStart(null),
    onClick: (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      if (pressed.current) { pressed.current = false; return; }
      if (p.moving) return;
      p.onOpen(x, e.currentTarget);
    },
    onTouchStart: () => {
      pressed.current = false;
      clear();
      timer.current = setTimeout(() => { pressed.current = true; p.onLongPress(x); }, LONG_PRESS_MS);
    },
    onTouchMove: clear,
    onTouchEnd: clear,
    onTouchCancel: clear,
    onContextMenu: (e: React.MouseEvent) => { if (pressed.current || timer.current) e.preventDefault(); },
    style: { WebkitTouchCallout: "none" } as React.CSSProperties,
  });
}

/** Cancelled appointments share the slot with whatever replaced them: they take the right half, and an active one next to them the left half. */
function laneOf(x: CalAppt, all: CalAppt[]): "full" | "left" | "right" {
  if (x.status === "cancelled") return all.some((y) => y.status !== "cancelled" && y.start < x.end && x.start < y.end) ? "right" : "full";
  return all.some((y) => y.status === "cancelled" && y.start < x.end && x.start < y.end) ? "left" : "full";
}
const LANE = { full: "inset-x-1", left: "left-1 right-1/2 mr-0.5", right: "left-1/2 right-1 ml-0.5" } as const;

function DayView(p: ViewProps) {
  const router = useRouter();
  const { tr } = useTr();
  const handlers = useApptHandlers(p);
  const date = p.days[0];
  const nowLocal = p.now ? localParts(p.now.toISOString(), p.tz) : null;
  const nowMin = nowLocal?.date === date && nowLocal.minutes >= p.dayStart && nowLocal.minutes <= p.dayEnd ? nowLocal.minutes : null;
  const rows = Math.ceil((p.dayEnd - p.dayStart) / p.slotMin);
  const height = rows * ROW_PX;
  const yOf = (min: number) => ((min - p.dayStart) / p.slotMin) * ROW_PX;
  const timeAt = (y: number) => p.dayStart + Math.max(0, Math.floor(y / ROW_PX)) * p.slotMin;

  return (
    <div className="card overflow-x-auto">
      <div className="grid min-w-fit" style={{ gridTemplateColumns: `56px repeat(${p.artists.length}, minmax(150px, 1fr))` }}>
        <div className="sticky left-0 z-10 border-b border-line bg-surface" />
        {p.artists.map((a) => (
          <div key={a.id} className="border-b border-l border-line px-2 py-2 text-sm font-semibold">
            <span className="mr-1.5 inline-block size-2.5 rounded-full align-middle" style={{ background: a.color }} />{a.name}
          </div>
        ))}
        <div className="sticky left-0 z-10 bg-surface" style={{ height }}>
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className="pr-1 text-right text-[10px] text-muted" style={{ height: ROW_PX }}>
              {(p.dayStart + i * p.slotMin) % 60 === 0 ? hhmm(p.dayStart + i * p.slotMin) : ""}
            </div>
          ))}
          {nowMin !== null && (
            <div className="pointer-events-none absolute right-0 z-20 -translate-y-1/2 rounded bg-bad px-1 text-[10px] font-semibold text-white" style={{ top: yOf(nowMin) }} data-testid="now-label">{hhmm(nowMin)}</div>
          )}
        </div>
        {p.artists.map((a) => {
          const working = p.hours.filter((h) => h.artistId === a.id && h.weekday === weekday(date));
          return (
            <div
              key={a.id}
              data-testid={`col-${a.name}`}
              className={clsx("relative border-l border-line", p.moving && "cursor-copy")}
              style={{ height, backgroundImage: `repeating-linear-gradient(to bottom, transparent 0, transparent ${ROW_PX - 1}px, var(--color-line) ${ROW_PX - 1}px, var(--color-line) ${ROW_PX}px)` }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                p.onDrop(a.id, date, hhmm(timeAt(e.clientY - r.top)));
              }}
              onClick={(e) => {
                if (!p.canEdit || e.target !== e.currentTarget) return;
                const r = e.currentTarget.getBoundingClientRect();
                const time = hhmm(timeAt(e.clientY - r.top));
                if (p.moving) p.onPick(a.id, date, time);
                else router.push(`/calendar/new?artist=${a.id}&date=${date}&time=${time}`);
              }}
            >
              {nowMin !== null && <div className="pointer-events-none absolute inset-x-0 z-20 border-t-2 border-bad" style={{ top: yOf(nowMin) }} data-testid="now-line" />}
              {/* outside working hours */}
              <div className="pointer-events-none absolute inset-0 bg-sand/70 dark:bg-black/35" style={{ clipPath: working.length ? undefined : "none" }}>
                {working.map((w, i) => {
                  const s = Math.max(p.dayStart, Number(w.start.slice(0, 2)) * 60 + Number(w.start.slice(3, 5)));
                  const e = Math.min(p.dayEnd, Number(w.end.slice(0, 2)) * 60 + Number(w.end.slice(3, 5)));
                  return <div key={i} className="absolute inset-x-0 bg-surface" style={{ top: yOf(s), height: Math.max(0, yOf(e) - yOf(s)) }} />;
                })}
              </div>
              {p.blocks.filter((b) => b.artistId === a.id).map((b, i) => {
                const s = clampMin(b.start, date, p, "start");
                const e = clampMin(b.end, date, p, "end");
                if (e <= s) return null;
                return (
                  <div key={i} className="pointer-events-none absolute inset-x-1 rounded border border-line bg-[repeating-linear-gradient(45deg,var(--color-sand),var(--color-sand)_6px,var(--color-paper)_6px,var(--color-paper)_12px)] px-1.5 text-[11px] text-muted" style={{ top: yOf(s), height: yOf(e) - yOf(s) }}>
                    {b.label}
                  </div>
                );
              })}
              {p.appts.filter((x) => x.artistId === a.id).map((x, _, mine) => {
                const s = clampMin(x.start, date, p, "start");
                const e = clampMin(x.end, date, p, "end");
                if (e <= s) return null;
                const h = handlers(x);
                return (
                  <a
                    key={x.id}
                    {...h}
                    data-testid="appt"
                    data-status={x.status}
                    data-pay={x.payment}
                    data-bridal={x.bridal || undefined}
                    className={clsx(
                      "appt-c absolute select-none overflow-hidden rounded-md py-0.5 pr-1.5 pl-2 text-[11px] leading-tight hover:z-10",
                      LANE[laneOf(x, mine)],
                      x.status === "cancelled" && "opacity-70",
                      p.moving?.id === x.id && "z-10 ring-2! ring-accent!",
                    )}
                    style={{ ...h.style, ...apptVars(a.color), top: yOf(s) + 1, height: Math.max(ROW_PX - 2, yOf(e) - yOf(s) - 2) }}
                    title={`${x.title} · ${x.subtitle}`}
                  >
                    <div className="flex items-center gap-1 font-semibold">
                      {PAY[x.payment].cls && <span className={clsx("size-1.5 shrink-0 rounded-full ring-1 ring-white/70", PAY[x.payment].cls)} title={tr(PAY[x.payment].label)} />}
                      <span className="truncate">{hhmm(localParts(x.start, p.tz).minutes)} {x.title}</span>
                      <span className="ml-auto" />
                      <DoneMark x={x} />
                    </div>
                    <div className="truncate">{x.bridal ? "💍 " : ""}{x.subtitle}</div>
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
  const handlers = useApptHandlers(p);
  const today = p.now ? localParts(p.now.toISOString(), p.tz).date : p.today;
  const fmt = new Intl.DateTimeFormat(locale === "en" ? "en-US" : "es-MX", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  return (
    <div className="card overflow-x-auto">
      <table className="w-full min-w-[900px] table-fixed border-collapse text-xs">
        <thead>
          <tr>
            <th className="sticky left-0 z-10 w-24 border-b border-line bg-surface p-2 text-left font-medium text-muted sm:w-32"><T>Artista</T></th>
            {p.days.map((d) => (
              <th key={d} className={clsx("border-b border-l border-line p-2 text-left font-medium", d === today && "bg-bad/10 text-bad")} data-today={d === today || undefined}>
                <a className="link capitalize" href={`/calendar?view=day&date=${d}`}>{fmt.format(new Date(`${d}T12:00:00Z`))}</a>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {p.artists.map((a) => (
            <tr key={a.id}>
              <td className="sticky left-0 z-10 border-b border-line bg-surface p-2 align-top text-sm font-semibold break-words">
                <span className="mr-1.5 inline-block size-2.5 rounded-full" style={{ background: a.color }} />{a.name}
              </td>
              {p.days.map((d) => {
                const items = p.appts.filter((x) => x.artistId === a.id && localParts(x.start, p.tz).date === d);
                const blocks = p.blocks.filter((b) => b.artistId === a.id && localParts(b.start, p.tz).date <= d && localParts(b.end, p.tz).date >= d);
                const works = p.hours.some((h) => h.artistId === a.id && h.weekday === weekday(d));
                return (
                  <td
                    key={d}
                    className={clsx("h-20 border-b border-l border-line p-1 align-top", !works && "bg-sand/60", d === today && works && "bg-bad/[0.03]", p.moving && "cursor-copy")}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      const id = e.dataTransfer.getData("text/appt-time");
                      p.onDrop(a.id, d, id || "10:00");
                    }}
                    onClick={(e) => {
                      // in move mode a tap on the day keeps the appointment's time
                      if (!p.moving || (e.target as HTMLElement).closest("a")) return;
                      p.onPick(a.id, d, hhmm(localParts(p.moving.start, p.tz).minutes));
                    }}
                    onDoubleClick={() => p.canEdit && !p.moving && router.push(`/calendar/new?artist=${a.id}&date=${d}&time=10:00`)}
                  >
                    {blocks.map((b, i) => <div key={i} className="mb-1 rounded bg-sand px-1 text-[10px] text-muted">{b.label}</div>)}
                    {items.map((x) => {
                      const h = handlers(x, { onDragStart: (e) => e.dataTransfer.setData("text/appt-time", hhmm(localParts(x.start, p.tz).minutes)) });
                      return (
                      <a
                        key={x.id}
                        {...h}
                        data-testid="appt"
                        data-status={x.status}
                        data-pay={x.payment}
                        data-bridal={x.bridal || undefined}
                        className={clsx("appt-c mb-1 flex select-none items-center gap-1 truncate rounded-md py-0.5 pr-1 pl-1.5", x.status === "cancelled" && "opacity-70", p.moving?.id === x.id && "ring-2! ring-accent!")}
                        style={{ ...h.style, ...apptVars(a.color) }}
                        title={`${x.title} · ${x.subtitle}`}
                      >
                        {PAY[x.payment].cls && <span className={clsx("size-1.5 shrink-0 rounded-full ring-1 ring-white/70", PAY[x.payment].cls)} />}
                        <DoneMark x={x} />
                        <span className="font-semibold">{hhmm(localParts(x.start, p.tz).minutes)}</span>
                        <span className="truncate">{x.bridal ? "💍 " : ""}{x.title}</span>
                      </a>
                      );
                    })}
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
