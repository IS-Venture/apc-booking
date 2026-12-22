/**
 * Several services for one client in one visit (makeup + hair): pure functions, no I/O.
 * Each service has its own artists; a start time is offered only when every service has a free
 * artist for its part. Two ways to fit them (setting booking.together_timing):
 * - "after": back to back, in the order given or, when that does not fit, any other order.
 *   One artist who does both services may do them one after the other.
 * - "same_time": all start together, each with a different artist.
 */
import { freeSlots, isSlotFree, type ArtistAvailabilityInput, type Interval, type SlotQuery } from "./slots";

export type Timing = "after" | "same_time";
export type Part = { durationMin: number; bufferMin: number; artists: ArtistAvailabilityInput[] };
/** One artist per part and when each part starts, in the order of the parts. */
export type Plan = { artistIds: string[]; starts: Date[] };
/** A part already on the client's day. */
export type Placed = { artistId: string; start: Date; durationMin: number; bufferMin: number };
type Base = Omit<SlotQuery, "hours" | "busy" | "durationMin" | "bufferMin">;

const MIN = 60_000;
const endOf = (p: Placed) => +p.start + p.durationMin * MIN;
const blockOf = (p: Placed): Interval => ({ start: p.start, end: new Date(endOf(p) + p.bufferMin * MIN) });

/** When the next service can start: as the last one ends, or once this artist's own margin after an earlier part is over. */
function nextStart(placed: Placed[], artistId: string): Date {
  return new Date(Math.max(...placed.map((p) => (p.artistId === artistId ? +blockOf(p).end : endOf(p)))));
}

function permutations(n: number): number[][] {
  if (n <= 1) return [Array.from({ length: n }, (_, i) => i)];
  const out: number[][] = [];
  const walk = (head: number[], rest: number[]) => {
    if (!rest.length) out.push(head);
    rest.forEach((x, i) => walk([...head, x], [...rest.slice(0, i), ...rest.slice(i + 1)]));
  };
  walk([], Array.from({ length: n }, (_, i) => i));
  return out; // the given order comes first
}

/** Every artist combination with the times the whole visit can start, in time order. */
export function plansTogether(parts: Part[], base: Base, timing: Timing): Plan[] {
  if (!parts.length || parts.some((p) => !p.artists.length)) return [];
  const combos = parts.reduce<ArtistAvailabilityInput[][]>((acc, p) => acc.flatMap((c) => p.artists.map((a) => [...c, a])), [[]]);
  const slotsOf = new Map<string, Date[]>();
  const slots = (i: number, a: ArtistAvailabilityInput) => {
    const k = `${i}|${a.artistId}`;
    if (!slotsOf.has(k)) slotsOf.set(k, freeSlots({ ...base, hours: a.hours, busy: a.busy, durationMin: parts[i].durationMin, bufferMin: parts[i].bufferMin }));
    return slotsOf.get(k)!;
  };
  const free = (i: number, a: ArtistAvailabilityInput, start: Date) =>
    isSlotFree({ ...base, hours: a.hours, busy: a.busy, durationMin: parts[i].durationMin, bufferMin: parts[i].bufferMin, start }).ok;

  const out: Plan[] = [];
  for (const team of combos) {
    const artistIds = team.map((a) => a.artistId);
    const byStart = new Map<number, Date[]>();
    if (timing === "same_time") {
      if (new Set(artistIds).size < artistIds.length) continue;
      for (const t of team.flatMap((a, i) => slots(i, a))) {
        if (!byStart.has(+t) && team.every((a, i) => free(i, a, t))) byStart.set(+t, team.map(() => t));
      }
    } else {
      for (const order of permutations(parts.length)) {
        for (const t of slots(order[0], team[order[0]])) {
          if (byStart.has(+t)) continue;
          const starts: Date[] = [];
          const placed: Placed[] = [];
          const fits = order.every((i, n) => {
            const start = n ? nextStart(placed, artistIds[i]) : t;
            if (n && !free(i, team[i], start)) return false;
            starts[i] = start;
            placed.push({ artistId: artistIds[i], start, durationMin: parts[i].durationMin, bufferMin: parts[i].bufferMin });
            return true;
          });
          if (fits) byStart.set(+t, starts);
        }
      }
    }
    for (const starts of byStart.values()) out.push({ artistIds, starts });
  }
  const first = (p: Plan) => Math.min(...p.starts.map(Number));
  return out.sort((a, b) => first(a) - first(b));
}

/**
 * Where one more service fits around what the client already chose, without moving it: right after
 * (or, when that is taken, right before), or at the same time. At most one start per artist.
 */
export function placeAddOn(placed: Placed[], part: Part, base: Base, timing: Timing): { artistId: string; start: Date }[] {
  if (!placed.length) return [];
  const firstStart = Math.min(...placed.map((p) => +p.start));
  return part.artists.flatMap((a) => {
    const own = placed.filter((p) => p.artistId === a.artistId);
    if (timing === "same_time" && own.length) return [];
    const before = new Date(firstStart - (part.durationMin + (own.some((p) => +p.start === firstStart) ? part.bufferMin : 0)) * MIN);
    const tries = timing === "same_time" ? [new Date(firstStart)] : [nextStart(placed, a.artistId), before];
    const busy = [...a.busy, ...own.map(blockOf)];
    const start = tries.find((t) => isSlotFree({ ...base, hours: a.hours, busy, durationMin: part.durationMin, bufferMin: part.bufferMin, start: t }).ok);
    return start ? [{ artistId: a.artistId, start }] : [];
  });
}

/** Do these parts make one visit: back to back with no wait, or all at the same time? */
export function isOneVisit(placed: Placed[], timing: Timing): boolean {
  if (placed.length < 2) return true;
  if (timing === "same_time") return new Set(placed.map((p) => p.artistId)).size === placed.length && placed.every((p) => +p.start === +placed[0].start);
  const sorted = [...placed].sort((a, b) => +a.start - +b.start);
  return sorted.every((p, i) => !i || +p.start === +nextStart(sorted.slice(0, i), p.artistId));
}
