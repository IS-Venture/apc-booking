/**
 * Social appointment availability: pure functions, no I/O.
 * A slot is free when the artist works then, has no time off and no held or
 * confirmed appointment overlaps it (busy blocks already include their buffers).
 */
import { addDays, weekdayOf, zonedDateTime, TZ } from "../time";

export type Interval = { start: Date; end: Date };
export type WorkingHour = { weekday: number; startTime: string; endTime: string };

export function overlaps(a: Interval, b: Interval): boolean {
  return a.start < b.end && b.start < a.end;
}

/** Working intervals (UTC) for one local date. Multiple rows per weekday allowed. */
export function workingIntervals(date: string, hours: WorkingHour[], tz = TZ): Interval[] {
  const wd = weekdayOf(date);
  return hours
    .filter((h) => h.weekday === wd)
    .map((h) => ({ start: zonedDateTime(date, h.startTime, tz), end: zonedDateTime(date, h.endTime, tz) }))
    .filter((i) => i.end > i.start)
    .sort((a, b) => +a.start - +b.start);
}

export type SlotQuery = {
  date: string;
  hours: WorkingHour[];
  busy: Interval[]; // appointments (starts_at..blocked_until) and time off
  durationMin: number;
  bufferMin?: number;
  stepMin?: number;
  now?: Date;
  minNoticeMin?: number;
  tz?: string;
};

/** Start times (UTC) at which a service of durationMin (+buffer) fits. */
export function freeSlots(q: SlotQuery): Date[] {
  const step = Math.max(5, q.stepMin ?? 30);
  const dur = q.durationMin * 60_000;
  const buf = (q.bufferMin ?? 0) * 60_000;
  const earliest = q.now ? new Date(+q.now + (q.minNoticeMin ?? 0) * 60_000) : null;
  const out: Date[] = [];
  for (const w of workingIntervals(q.date, q.hours, q.tz)) {
    for (let t = +w.start; t + dur <= +w.end; t += step * 60_000) {
      const start = new Date(t);
      if (earliest && start < earliest) continue;
      const block = { start, end: new Date(t + dur + buf) };
      if (q.busy.some((b) => overlaps(block, b))) continue;
      out.push(start);
    }
  }
  return out;
}

/** Is one specific start time free for this artist? */
export function isSlotFree(q: Omit<SlotQuery, "stepMin"> & { start: Date }): { ok: boolean; reason?: string } {
  const dur = q.durationMin * 60_000;
  const end = new Date(+q.start + dur);
  const block = { start: q.start, end: new Date(+end + (q.bufferMin ?? 0) * 60_000) };
  if (q.now && q.start < new Date(+q.now + (q.minNoticeMin ?? 0) * 60_000)) return { ok: false, reason: "too_soon" };
  const inHours = workingIntervals(q.date, q.hours, q.tz).some((w) => q.start >= w.start && end <= w.end);
  if (!inHours) return { ok: false, reason: "outside_hours" };
  if (q.busy.some((b) => overlaps(block, b))) return { ok: false, reason: "busy" };
  return { ok: true };
}

export type ArtistAvailabilityInput = {
  artistId: string;
  hours: WorkingHour[];
  busy: Interval[];
};

/** "Any artist": union of slots, keeping which artists can take each one. */
export function slotsForAnyArtist(
  artists: ArtistAvailabilityInput[],
  base: Omit<SlotQuery, "hours" | "busy">,
): { start: Date; artistIds: string[] }[] {
  const map = new Map<number, string[]>();
  for (const a of artists) {
    for (const s of freeSlots({ ...base, hours: a.hours, busy: a.busy })) {
      const k = +s;
      map.set(k, [...(map.get(k) ?? []), a.artistId]);
    }
  }
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([k, ids]) => ({ start: new Date(k), artistIds: ids }));
}

/** Busy intervals that can matter for a local date (includes blocks spilling over midnight). */
export function dayWindow(date: string, tz = TZ): Interval {
  return { start: zonedDateTime(addDays(date, -1), "12:00", tz), end: zonedDateTime(addDays(date, 1), "12:00", tz) };
}
