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
/** A bride who asked for the day and has not paid: shown on her artists' day, blocks nothing. */
export type CalMaybe = { id: string; date: string; name: string; stage: string; stageLabel: string; artists: { artistId: string; role: "lead" | "makeup" | "hair" }[] };
export type CalBlock = { artistId: string; start: string; end: string; label: string };
export type CalHours = { artistId: string; weekday: number; start: string; end: string };
export type BoardProps = {
  view: "day" | "week"; days: string[]; artists: { id: string; name: string; color: string }[];
  appts: CalAppt[]; maybe: CalMaybe[]; blocks: CalBlock[]; hours: CalHours[]; dayStart: number; dayEnd: number; slotMin: number;
  canEdit: boolean; tz: string;
  /** may record payments (shows "Cobrar" in the quick view) */
  canCollect?: boolean;
  /** local studio date when the page was rendered (the board keeps its own clock after that) */
  today: string;
  /** what the page loaded, so open calendars can notice changes made by other staff */
  range: { from: string; to: string; artistIds: string[] };
};

/** pixels per hour in the day view */
const HOUR_PX = 62;
const LIVE_POLL_MS = 20_000;
const LONG_PRESS_MS = 500;

/** The payment pill on a block: red when money is missing, a white pill for a deposit or a paid service. */
function PayPill({ x }: { x: CalAppt }) {
  const { tr } = useTr();
  if (x.status === "cancelled") return null;
  if (x.payment === "due") return <span className="shrink-0 rounded-full bg-bad px-1.5 text-[10.5px] font-semibold leading-4 text-white">{tr("Falta pago")}</span>;
  if (x.payment === "unpaid") return <span className="shrink-0 rounded-full bg-bad px-1.5 text-[10.5px] font-semibold leading-4 text-white">{tr("Sin anticipo")}</span>;
  if (x.payment === "deposit") return <span className="shrink-0 rounded-full bg-surface/85 px-1.5 text-[10.5px] font-semibold leading-4 text-warn">{tr("Anticipo")}</span>;
  if (x.payment === "paid") return <span className="shrink-0 rounded-full bg-surface/85 px-1.5 text-[10.5px] font-semibold leading-4 text-ok">{tr("Pagada")}</span>;
  return null;
}
/** A check after the name of a finished, settled service. */
const done = (x: CalAppt) => x.status === "completed" && x.payment !== "due";
/** Wedding blocks read "Boda · <name>". */
function useBlockTitle() {
  const { tr } = useTr();
  return (x: CalAppt) => (x.bridal ? `${tr("Boda")} · ${x.title}` : x.title);
}
/** "Ana Paula" → AP, "Regina" → RE */
const initials = (name: string) => {
  const w = name.trim().split(/\s+/);
  return (w.length > 1 ? w[0][0] + w[1][0] : w[0].slice(0, 2)).toUpperCase();
};
/** The artist's initials in a circle ringed with her colour. */
function Avatar({ name, color, size = 34 }: { name: string; color: string; size?: number }) {
  return <span aria-hidden className="avatar-c inline-flex shrink-0 items-center justify-center rounded-full text-[11px] font-semibold" style={{ ...apptVars(color), width: size, height: size }}>{initials(name)}</span>;
}

function localParts(iso: string, tz: string) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
  const p = Object.fromEntries(f.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  const hour = p.hour === "24" ? 0 : Number(p.hour);
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: hour * 60 + Number(p.minute) };
}
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
/** 9:00, 13:30: the way times are shown on the board */
const hm = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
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
      {p.canEdit && <p className="mt-2 text-xs text-muted"><T>Haz clic en una cita para ver sus datos; arrástrala (o mantén el dedo encima) para moverla; haz clic en un espacio vacío para crear una.</T></p>}
    </div>
  );
}

/** What the blocks mean, drawn with the same blocks (in the first artist's colour). */
export function Legend({ color = ARTIST_SWATCHES[1], week = false, maybe = false }: { color?: string; week?: boolean; maybe?: boolean }) {
  const sample = (props: { status: string; pay?: string; bridal?: boolean }, label: string, mark?: React.ReactNode) => (
    <span className="flex items-center gap-1.5">
      <span className="appt-c inline-flex h-3.5 w-6 items-center justify-center rounded" style={apptVars(color)} data-status={props.status} data-pay={props.pay} data-bridal={props.bridal || undefined} data-deep={(props.bridal && week) || undefined}>{mark}</span>
      <T>{label}</T>
    </span>
  );
  return (
    <div className="ml-auto flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs text-muted" data-testid="calendar-legend">
      {sample({ status: "completed", pay: "due" }, "Falta pago")}
      {sample({ status: "held" }, "Apartada")}
      {sample({ status: "completed" }, "Terminada", <span className="text-[9px] leading-none">✓</span>)}
      <span className="flex items-center gap-1.5"><span className="hatch inline-block h-3.5 w-6 rounded ring-1 ring-line" /><T>No disponible</T></span>
      {week && sample({ status: "confirmed", bridal: true }, "Boda")}
      {maybe && <span className="flex items-center gap-1.5"><span className="maybe-c inline-block h-3.5 w-6 rounded" style={apptVars(color)} /><T>Posible novia</T></span>}
    </div>
  );
}

/** Dashed box with the brides who want this artist that day; each opens her page. `max` = how many fit before "+n". */
function MaybeBrides({ list, artistId, color, max = Infinity, dayHref, off }: { list: CalMaybe[]; artistId: string; color: string; max?: number; dayHref?: string; off?: boolean }) {
  const { tr } = useTr();
  if (!list.length) return null;
  const role = (x: CalMaybe) => ({ lead: "", makeup: ` · ${tr("sociales")}`, hair: ` · ${tr("peinado")}` })[x.artists.find((a) => a.artistId === artistId)?.role ?? "lead"];
  // one word, so it always fits next to the name (the full stage is in the tooltip)
  const short = (x: CalMaybe) => ({ new_inquiry: tr("Nueva"), quote_drafted: tr("Borrador"), quote_sent: tr("Enviada"), accepted: tr("Aceptada") })[x.stage] ?? x.stageLabel;
  const shown = list.length > max ? list.slice(0, max) : list;
  return (
    // while an appointment is being moved, taps go through to the day
    <div className={clsx("maybe-c rounded-md px-1.5 py-1 text-[11.5px] leading-[15px]", off && "pointer-events-none")} style={apptVars(color)} data-testid="maybe-brides">
      <div className="truncate font-semibold" title={tr("Han pedido esta fecha y aún no pagan el anticipo. No bloquean el calendario.")}>{list.length === 1 ? tr("Posible novia") : tr("Posibles novias ({n})", { n: list.length })}</div>
      {shown.map((x) => (
        <Link key={x.id} href={`/brides/${x.id}`} className="flex gap-1.5 hover:underline pointer-coarse:py-1" title={`${x.name} · ${x.stageLabel}${role(x)}`}>
          <span className="min-w-0 flex-1 truncate">{x.name}</span><span className="shrink-0 opacity-75">{short(x)}</span>
        </Link>
      ))}
      {shown.length < list.length && dayHref && <Link href={dayHref} className="block font-semibold hover:underline">{tr("+{n} más", { n: list.length - shown.length })}</Link>}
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
  const s = localParts(x.start, tz);
  const today = localParts(new Date().toISOString(), tz).date;
  const day = s.date === today ? tr("Hoy") : fdt(x.start, "EEE d MMM");
  const collect = canCollect && x.dueCents > 0 && x.status !== "cancelled";
  return (
    <div
      ref={ref} role="dialog" aria-label={x.title} data-testid="quick-view"
      className="fixed z-40 w-auto rounded-[14px] bg-surface p-3.5 text-[13px] text-ink shadow-[0_0_0_0.5px_rgb(0_0_0/0.12),0_12px_36px_rgb(0_0_0/0.18)] sm:w-[290px] dark:shadow-[0_0_0_0.5px_rgb(255_255_255/0.14),0_12px_36px_rgb(0_0_0/0.5)]"
      style={HIDDEN}
    >
      <button type="button" className="absolute top-2.5 right-2.5 inline-flex size-6 items-center justify-center rounded-full bg-fill text-muted hover:text-ink" onClick={onClose} aria-label={tr("Cerrar")}><Icon name="close" size={12} stroke={2.6} /></button>
      <div className="flex items-center gap-2 pr-7">
        <span className="size-2.5 shrink-0 rounded-full" style={{ background: artist?.color }} />
        <div className="truncate text-base font-bold tracking-tight">{x.bridal ? `${tr("Boda")} · ` : ""}{x.title}</div>
      </div>
      <div className="mt-1 ml-[18px] text-[12.5px] text-ink/75">
        {x.service}{artist ? ` · ${tr("con {name}", { name: artist.name })}` : ""}<br />
        {day}, {hm(s.minutes)} – {hm(localParts(x.end, tz).minutes)} · {x.location === "on_site" ? `${te("location", x.location)}${x.address ? ` · ${x.address}` : ""}` : tr("en el estudio")}
      </div>
      <dl className="mt-2.5 ml-[18px] space-y-0.5 text-[12.5px]">
        <div className="flex gap-2"><dt className="text-muted"><T>Estado</T></dt><dd>{x.statusLabel}{x.payment !== "none" && x.payment !== "due" && ` · ${te("paymentBadge", x.payment)}`}</dd></div>
        {x.phone && <div className="flex gap-2"><dt className="text-muted"><T>Teléfono</T></dt><dd><a className="link" href={`tel:${x.phone}`}>{x.phone}</a></dd></div>}
        {x.notes && <div className="flex gap-2"><dt className="text-muted"><T>Notas</T></dt><dd className="line-clamp-3 whitespace-pre-line"><T>{x.notes}</T></dd></div>}
      </dl>
      {x.dueCents > 0 && x.status !== "cancelled" && (
        <div className={clsx("mt-3 rounded-[10px] px-3 py-2", x.payment === "due" ? "bg-bad/10 text-bad" : "bg-fill")}>
          <b>{x.payment === "due" ? tr("Falta pago") : tr("Por cobrar")} · <span className="tabular-nums">{money(x.dueCents)}</span></b>
        </div>
      )}
      {collect && <Link href={`/calendar/${x.id}?cobrar=1#cobrar`} className="btn btn-primary mt-3 h-[34px] w-full rounded-[9px]! text-sm" data-testid="quick-collect">{tr("Cobrar {amount}", { amount: money(x.dueCents) })}</Link>}
      <div className="mt-2 flex gap-2 [&>*]:flex-1">
        {(x.phone || x.instagram) && <ChatLinks phone={x.phone} instagram={x.instagram} inbox={false} />}
        <Link href={`/calendar/${x.id}`} className={clsx("btn", !collect && !(x.phone || x.instagram) && "btn-primary")}><T>Abrir cita</T></Link>
      </div>
      {confirmCancel ? (
        <div className="mt-3 rounded-[10px] bg-bad/5 p-2.5 ring-1 ring-bad/25">
          <p><T>¿Cancelar esta cita? Se libera el horario.</T></p>
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" className="btn btn-sm" onClick={() => setConfirmCancel(false)} disabled={pending}><T>No</T></button>
            <button type="button" className="btn btn-sm btn-danger" onClick={() => onStatus("cancelled")} disabled={pending}><T>Sí, cancelar</T></button>
          </div>
        </div>
      ) : canEdit && (
        <div className="mt-2 flex flex-wrap gap-x-1 border-t border-line pt-2 text-xs">
          {open && <button type="button" className="btn btn-sm btn-ghost text-accent" onClick={onMove} disabled={pending}><T>Mover</T></button>}
          {x.status === "held" && <button type="button" className="btn btn-sm btn-ghost text-accent" onClick={() => onStatus("confirmed")} disabled={pending}><T>Confirmar</T></button>}
          {x.status === "confirmed" && <button type="button" className="btn btn-sm btn-ghost text-accent" onClick={() => onStatus("no_show")} disabled={pending}><T>No asistió</T></button>}
          {open && <button type="button" className="btn btn-sm btn-ghost ml-auto text-bad" onClick={() => setConfirmCancel(true)} disabled={pending}><T>Cancelar cita</T></button>}
          {x.status === "cancelled" && <button type="button" className="btn btn-sm btn-ghost text-accent" onClick={() => onStatus("confirmed")} disabled={pending}><T>Reactivar</T></button>}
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
  const blockTitle = useBlockTitle();
  const handlers = useApptHandlers(p);
  const date = p.days[0];
  const maybeDay = p.maybe.filter((x) => x.date === date && x.artists.some((y) => p.artists.some((a) => a.id === y.artistId)));
  const ROW_PX = Math.max(16, Math.round((HOUR_PX * p.slotMin) / 60));
  const nowLocal = p.now ? localParts(p.now.toISOString(), p.tz) : null;
  const nowMin = nowLocal?.date === date && nowLocal.minutes >= p.dayStart && nowLocal.minutes <= p.dayEnd ? nowLocal.minutes : null;
  const rows = Math.ceil((p.dayEnd - p.dayStart) / p.slotMin);
  const height = rows * ROW_PX;
  const yOf = (min: number) => ((min - p.dayStart) / p.slotMin) * ROW_PX;
  const timeAt = (y: number) => p.dayStart + Math.max(0, Math.floor(y / ROW_PX)) * p.slotMin;
  // hour lines solid, the slots in between dashed and faint
  const grid = Array.from({ length: rows }, (_, i) => ((p.dayStart + i * p.slotMin) % 60 === 0 ? "hour" : "slot"));

  return (
    <div className="card overflow-x-auto">
      <div className="grid min-w-fit" style={{ gridTemplateColumns: `56px repeat(${p.artists.length}, minmax(150px, 1fr))` }}>
        <div className="sticky left-0 z-10 border-b border-line bg-surface" />
        {p.artists.map((a) => (
          <div key={a.id} className="flex flex-col items-center gap-1 border-b border-line bg-sand/30 px-2 pt-2.5 pb-2 text-xs font-semibold">
            <Avatar name={a.name} color={a.color} />
            <span className="truncate">{a.name}</span>
          </div>
        ))}
        {/* above the hours, so it is seen wherever the day is scrolled to; no row when nobody asked for the day */}
        {maybeDay.length > 0 && (
          <>
            <div className="sticky left-0 z-10 border-b border-line bg-surface" />
            {p.artists.map((a) => (
              <div key={a.id} className="min-w-0 border-b border-l border-line p-1" data-testid={`maybe-${a.name}`}>
                <MaybeBrides list={maybeDay.filter((x) => x.artists.some((y) => y.artistId === a.id))} artistId={a.id} color={a.color} off={!!p.moving} />
              </div>
            ))}
          </>
        )}
        <div className="relative sticky left-0 z-10 bg-surface" style={{ height }}>
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className="pt-0.5 pr-2 text-right text-[11px] text-muted" style={{ height: ROW_PX }}>
              {grid[i] === "hour" ? hm(p.dayStart + i * p.slotMin) : ""}
            </div>
          ))}
          {nowMin !== null && (
            <div className="pointer-events-none absolute right-1 z-20 -translate-y-1/2 rounded-full bg-bad px-1.5 text-[10.5px] font-semibold leading-4 text-white tabular-nums" style={{ top: yOf(nowMin) }} data-testid="now-label">{hm(nowMin)}</div>
          )}
        </div>
        {p.artists.map((a) => {
          const working = p.hours.filter((h) => h.artistId === a.id && h.weekday === weekday(date));
          return (
            <div
              key={a.id}
              data-testid={`col-${a.name}`}
              className={clsx("relative border-l border-line/70", p.moving && "cursor-copy")}
              style={{ height }}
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
              {grid.map((g, i) => i > 0 && (
                <div key={i} className={clsx("pointer-events-none absolute inset-x-0 border-t", g === "hour" ? "border-line" : "border-dashed border-line/50")} style={{ top: i * ROW_PX }} />
              ))}
              {nowMin !== null && <div className="pointer-events-none absolute inset-x-0 z-20 border-t-2 border-bad" style={{ top: yOf(nowMin) - 1 }} data-testid="now-line" />}
              {/* outside working hours */}
              <div className="hatch pointer-events-none absolute inset-0" style={{ clipPath: working.length ? undefined : "none" }}>
                {working.length === 0 && <span className="absolute top-1.5 left-2 text-[11px] text-muted"><T>Fuera de horario</T></span>}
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
                  <div key={i} className="hatch pointer-events-none absolute inset-x-1 rounded-md bg-surface px-2 pt-1 text-[11px] text-muted ring-1 ring-line" style={{ top: yOf(s) + 1, height: yOf(e) - yOf(s) - 2 }}>
                    {b.label}
                  </div>
                );
              })}
              {p.appts.filter((x) => x.artistId === a.id).map((x, _, mine) => {
                const s = clampMin(x.start, date, p, "start");
                const e = clampMin(x.end, date, p, "end");
                if (e <= s) return null;
                const h = handlers(x);
                const long = e - s >= 90;
                const heightPx = Math.max(ROW_PX - 2, yOf(e) - yOf(s) - 2);
                // how many text lines fit: what does not fit ends in "…" instead of being cut off
                const lines = Math.max(1, Math.floor((heightPx - 6) / 15));
                const what = `${x.service}${x.location === "on_site" ? ` · ${tr("a domicilio")}` : ""}`;
                const name = `${blockTitle(x)}${done(x) ? " ✓" : ""}`;
                return (
                  <a
                    key={x.id}
                    {...h}
                    data-testid="appt"
                    data-status={x.status}
                    data-pay={x.payment}
                    data-bridal={x.bridal || undefined}
                    className={clsx(
                      "appt-c absolute select-none overflow-hidden rounded-md pr-1 pl-2.5 text-[11.5px] leading-[15px] hover:z-10",
                      lines > 1 ? "py-[3px]" : "flex items-center",
                      LANE[laneOf(x, mine)],
                      x.status === "cancelled" && "opacity-70",
                      p.moving?.id === x.id && "z-10 ring-2! ring-accent!",
                    )}
                    style={{ ...h.style, ...apptVars(a.color), top: yOf(s) + 1, height: heightPx }}
                    title={`${hm(s)} – ${hm(e)} · ${blockTitle(x)} · ${x.subtitle}`}
                  >
                    {/* first line: the time (or everything, on a short block) with the payment pill in the top right */}
                    <div className="flex min-w-0 items-center gap-1">
                      {/* the time always shows in full; what follows it gets the "…" */}
                      <span className="shrink-0 tabular-nums">{hm(s)}{long ? ` – ${hm(e)}` : ""}</span>
                      <span className="min-w-0 flex-1 truncate">
                        {lines > 1 ? (x.status === "held" ? `· ${tr("apartada")}` : "") : <><b>{name}</b> · {what}</>}
                      </span>
                      <PayPill x={x} />
                    </div>
                    {lines >= 3 && <div className="truncate font-semibold">{name}</div>}
                    {lines >= 3 && <div className="truncate">{what}</div>}
                    {lines === 2 && <div className="truncate"><b>{name}</b> · {what}</div>}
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
  const { tr, locale } = useTr();
  const blockTitle = useBlockTitle();
  const handlers = useApptHandlers(p);
  const today = p.now ? localParts(p.now.toISOString(), p.tz).date : p.today;
  const wd = new Intl.DateTimeFormat(locale === "en" ? "en-US" : "es-MX", { weekday: "short", timeZone: "UTC" });
  const dayInfo = (d: string) => {
    const list = p.appts.filter((x) => x.status !== "cancelled" && localParts(x.start, p.tz).date === d);
    const weddings = new Set(list.filter((x) => x.bridal).map((x) => x.title)).size;
    const maybe = p.maybe.filter((x) => x.date === d).length;
    return [tr("{n} citas", { n: list.length }), weddings ? tr("{n} bodas", { n: weddings }) : null, maybe ? tr("{n} posibles", { n: maybe }) : null].filter(Boolean).join(" · ");
  };
  return (
    <div className="card overflow-x-auto">
      <table className="w-full min-w-[900px] table-fixed border-collapse text-xs">
        <thead>
          <tr>
            <th className="sticky left-0 z-10 w-24 border-b border-line bg-surface p-2 sm:w-32"><span className="sr-only"><T>Artista</T></span></th>
            {p.days.map((d) => {
              const isToday = d === today;
              return (
                <th key={d} className={clsx("border-b border-l border-line px-2.5 pt-2 pb-1.5 text-left font-normal", isToday && "bg-bad/[0.05]")} data-today={isToday || undefined}>
                  <a className="flex items-center gap-2 hover:opacity-80" href={`/calendar?view=day&date=${d}`}>
                    <span className={clsx("text-[13px] capitalize", isToday ? "font-semibold text-bad" : "text-muted")}>{wd.format(new Date(`${d}T12:00:00Z`)).replace(".", "")}</span>
                    <span className={clsx("inline-flex min-w-7 items-center justify-center text-[17px] font-semibold tabular-nums", isToday ? "size-7 rounded-full bg-bad text-white" : "text-ink")}>{Number(d.slice(8))}</span>
                  </a>
                  <div className={clsx("mt-0.5 text-[11.5px]", isToday ? "font-semibold text-info" : "text-muted")}>{dayInfo(d)}</div>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {p.artists.map((a) => (
            <tr key={a.id}>
              <td className="sticky left-0 z-10 border-b border-line bg-surface p-2 align-middle text-xs font-semibold break-words">
                <span className="flex items-center gap-2"><Avatar name={a.name} color={a.color} size={30} /><span className="min-w-0">{a.name}</span></span>
              </td>
              {p.days.map((d) => {
                const items = p.appts.filter((x) => x.artistId === a.id && localParts(x.start, p.tz).date === d);
                const blocks = p.blocks.filter((b) => b.artistId === a.id && localParts(b.start, p.tz).date <= d && localParts(b.end, p.tz).date >= d);
                const works = p.hours.some((h) => h.artistId === a.id && h.weekday === weekday(d));
                return (
                  <td
                    key={d}
                    className={clsx("h-[74px] border-b border-l border-line p-1.5 align-top", !works && "hatch", d === today && works && "bg-bad/[0.04]", p.moving && "cursor-copy")}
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
                    {blocks.map((b, i) => <div key={i} className="mb-1 truncate px-1 text-[11px] text-muted">{b.label}</div>)}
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
                        data-deep={x.bridal || undefined}
                        className={clsx("appt-c mb-1 flex select-none items-center gap-1 truncate rounded-[5px] py-[3px] pr-1.5 pl-2 text-[11.5px]", x.status === "cancelled" && "opacity-70", p.moving?.id === x.id && "ring-2! ring-accent!")}
                        style={{ ...h.style, ...apptVars(a.color) }}
                        title={`${blockTitle(x)} · ${x.subtitle}`}
                      >
                        {!x.bridal && <span className="font-semibold tabular-nums">{hm(localParts(x.start, p.tz).minutes)}</span>}
                        <span className={clsx("truncate", x.bridal && "font-semibold")}>{blockTitle(x)}{done(x) ? " ✓" : ""}{x.payment === "due" ? " · $" : ""}</span>
                      </a>
                      );
                    })}
                    <MaybeBrides list={p.maybe.filter((x) => x.date === d && x.artists.some((y) => y.artistId === a.id))} artistId={a.id} color={a.color} max={3} dayHref={`/calendar?view=day&date=${d}`} off={!!p.moving} />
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
