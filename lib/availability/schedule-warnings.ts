/**
 * Warnings for staff when an appointment is moved or edited: pure, no I/O, safe in client components.
 * Staff may still book outside the rules (the calendar only refuses overlaps); this only tells them.
 */
import { TZ } from "../time";
import { workingIntervals, type WorkingHour } from "./slots";

export type ScheduleWarning = { kind: "day_off" } | { kind: "outside_hours" } | { kind: "time_off"; label: string };

export function scheduleWarnings(p: {
  /** local studio date of the start, YYYY-MM-DD */
  date: string; start: Date; end: Date; hours: WorkingHour[];
  timeOff: { start: Date | string; end: Date | string; label: string }[]; tz?: string;
}): ScheduleWarning[] {
  const out: ScheduleWarning[] = [];
  const work = workingIntervals(p.date, p.hours, p.tz ?? TZ);
  if (!work.length) out.push({ kind: "day_off" });
  else if (!work.some((w) => w.start <= p.start && p.end <= w.end)) out.push({ kind: "outside_hours" });
  for (const o of p.timeOff) {
    if (new Date(o.start) < p.end && p.start < new Date(o.end)) out.push({ kind: "time_off", label: o.label });
  }
  return out;
}
