/** "Para hacer" on Hoy: one list of everything that needs a person, grouped by when. Pure. */
import { addDays, localDate, TZ } from "./time";

export type TodoKind = "chat" | "payment" | "bride" | "task" | "review" | "deposit";
export type TodoGroup = "now" | "today" | "tomorrow" | "later";

export type TodoItem = {
  key: string; kind: TodoKind; title: string; detail?: string; href: string;
  /** when it is due; null = some time today */
  at: Date | null;
  /** late already (a chat past the reply time, a payment overdue, money missing after a service) */
  urgent: boolean;
  /** a staff task, which gets a "done" button */
  taskId?: string;
  /** the small coloured chip on the right ("hace 2 h", "Vencido", "Novia") */
  tag?: { label: string; tone: "bad" | "warn" | "novia" | "muted" };
  /** text of the button that does the next step (it opens `href`) */
  action?: string;
};

export const TODO_GROUPS: TodoGroup[] = ["now", "today", "tomorrow", "later"];

/** Late or already due → now; later today (or no time) → today; then tomorrow; anything further → later. */
export function todoGroup(item: Pick<TodoItem, "at" | "urgent">, now: Date, tz = TZ): TodoGroup {
  if (item.urgent) return "now";
  if (!item.at) return "today";
  if (+item.at <= +now) return "now";
  const day = localDate(item.at, tz);
  const today = localDate(now, tz);
  if (day <= today) return "today";
  if (day === addDays(today, 1)) return "tomorrow";
  return "later";
}

/** Items in their groups, earliest first (items without a time last); empty groups are kept so callers can skip them. */
export function groupTodos(items: TodoItem[], now: Date, tz = TZ): Record<TodoGroup, TodoItem[]> {
  const out: Record<TodoGroup, TodoItem[]> = { now: [], today: [], tomorrow: [], later: [] };
  for (const it of items) out[todoGroup(it, now, tz)].push(it);
  const t = (x: TodoItem) => (x.at ? +x.at : Number.POSITIVE_INFINITY);
  for (const g of TODO_GROUPS) out[g].sort((a, b) => t(a) - t(b) || a.key.localeCompare(b.key));
  return out;
}

/** The appointment happening now, else the next one today; null when the day is over. */
export function nextAppointment<T extends { startsAt: Date; endsAt: Date; status: string }>(list: T[], now: Date): { appt: T; inProgress: boolean; minutes: number } | null {
  const live = list.filter((a) => !["cancelled", "no_show", "completed"].includes(a.status)).sort((a, b) => +a.startsAt - +b.startsAt);
  const cur = live.find((a) => +a.startsAt <= +now && +now < +a.endsAt);
  if (cur) return { appt: cur, inProgress: true, minutes: Math.round((+cur.endsAt - +now) / 60_000) };
  const next = live.find((a) => +a.startsAt > +now);
  return next ? { appt: next, inProgress: false, minutes: Math.round((+next.startsAt - +now) / 60_000) } : null;
}
