import { describe, it, expect } from "vitest";
import { bookingMaxDate, bridalMaxDate } from "@/lib/booking/window";
import { freeSlots, isSlotFree, slotsForAnyArtist, workingIntervals, type WorkingHour } from "@/lib/availability/slots";
import { zonedDateTime } from "@/lib/time";

const TZ = "America/Mexico_City"; // UTC-6, no DST since 2022
const at = (date: string, time: string) => zonedDateTime(date, time, TZ);
const wed = "2027-03-10"; // a Wednesday
const hours: WorkingHour[] = [{ weekday: 3, startTime: "10:00", endTime: "14:00" }];

describe("working hours", () => {
  it("converts local hours to UTC", () => {
    const [w] = workingIntervals(wed, hours, TZ);
    expect(w.start.toISOString()).toBe("2027-03-10T16:00:00.000Z");
    expect(w.end.toISOString()).toBe("2027-03-10T20:00:00.000Z");
  });
  it("supports several rows per day (split shift)", () => {
    const split: WorkingHour[] = [
      { weekday: 3, startTime: "16:00", endTime: "19:00" },
      { weekday: 3, startTime: "09:00", endTime: "12:00" },
    ];
    expect(workingIntervals(wed, split, TZ).map((i) => i.start.toISOString())).toEqual([
      "2027-03-10T15:00:00.000Z",
      "2027-03-10T22:00:00.000Z",
    ]);
  });
  it("returns nothing on a day off", () => {
    expect(workingIntervals("2027-03-11", hours, TZ)).toEqual([]);
  });
  it("handles a shift that ends at midnight (24:00)", () => {
    const late: WorkingHour[] = [{ weekday: 3, startTime: "20:00", endTime: "24:00" }];
    const slots = freeSlots({ date: wed, hours: late, busy: [], durationMin: 60, stepMin: 60, tz: TZ });
    expect(slots.map((s) => s.toISOString())).toEqual([
      "2027-03-11T02:00:00.000Z",
      "2027-03-11T03:00:00.000Z",
      "2027-03-11T04:00:00.000Z",
      "2027-03-11T05:00:00.000Z", // 23:00 local, ends exactly at midnight
    ]);
  });
});

describe("free slots", () => {
  it("lists slots that fit fully inside working hours", () => {
    const s = freeSlots({ date: wed, hours, busy: [], durationMin: 90, stepMin: 30, tz: TZ });
    expect(s).toHaveLength(6); // 10:00 … 12:30
    expect(s.at(-1)!.toISOString()).toBe(at(wed, "12:30").toISOString());
  });

  it("skips slots overlapping an appointment", () => {
    const busy = [{ start: at(wed, "11:00"), end: at(wed, "12:00") }];
    const s = freeSlots({ date: wed, hours, busy, durationMin: 60, stepMin: 30, tz: TZ }).map((d) => d.toISOString());
    expect(s).toEqual([at(wed, "10:00"), at(wed, "12:00"), at(wed, "12:30"), at(wed, "13:00")].map((d) => d.toISOString()));
  });

  it("applies the new service's buffer against later appointments", () => {
    const busy = [{ start: at(wed, "12:00"), end: at(wed, "13:00") }];
    const s = freeSlots({ date: wed, hours, busy, durationMin: 60, bufferMin: 30, stepMin: 30, tz: TZ });
    // 10:30 + 60 + 30 buffer = 12:00 → fits exactly; 11:00 would collide
    expect(s.map((d) => d.toISOString())).toContain(at(wed, "10:30").toISOString());
    expect(s.map((d) => d.toISOString())).not.toContain(at(wed, "11:00").toISOString());
  });

  it("respects existing appointment buffers (busy block ends at blocked_until)", () => {
    const busy = [{ start: at(wed, "10:00"), end: at(wed, "11:15") }]; // 60 min + 15 buffer
    const s = freeSlots({ date: wed, hours, busy, durationMin: 60, stepMin: 15, tz: TZ });
    expect(s[0].toISOString()).toBe(at(wed, "11:15").toISOString());
  });

  it("blocks slots covered by time off", () => {
    const busy = [{ start: at(wed, "00:00"), end: at("2027-03-11", "00:00") }];
    expect(freeSlots({ date: wed, hours, busy, durationMin: 30, tz: TZ })).toEqual([]);
  });

  it("an appointment crossing midnight blocks the early slots of the next day", () => {
    const thu: WorkingHour[] = [{ weekday: 4, startTime: "00:00", endTime: "03:00" }];
    const busy = [{ start: at(wed, "23:00"), end: at("2027-03-11", "01:00") }];
    const s = freeSlots({ date: "2027-03-11", hours: thu, busy, durationMin: 60, stepMin: 60, tz: TZ });
    expect(s.map((d) => d.toISOString())).toEqual([at("2027-03-11", "01:00").toISOString(), at("2027-03-11", "02:00").toISOString()]);
  });

  it("enforces minimum notice", () => {
    const now = at(wed, "10:10");
    const s = freeSlots({ date: wed, hours, busy: [], durationMin: 60, stepMin: 30, now, minNoticeMin: 60, tz: TZ });
    expect(s[0].toISOString()).toBe(at(wed, "11:30").toISOString());
  });
});

describe("isSlotFree", () => {
  it("explains why a slot is not free", () => {
    const base = { date: wed, hours, durationMin: 60, tz: TZ };
    expect(isSlotFree({ ...base, busy: [], start: at(wed, "13:30") })).toEqual({ ok: false, reason: "outside_hours" });
    expect(isSlotFree({ ...base, busy: [{ start: at(wed, "10:30"), end: at(wed, "11:00") }], start: at(wed, "10:00") })).toEqual({ ok: false, reason: "busy" });
    expect(isSlotFree({ ...base, busy: [], start: at(wed, "10:00") })).toEqual({ ok: true });
  });
});

describe("any artist", () => {
  it("merges slots and keeps which artists can take them", () => {
    const res = slotsForAnyArtist(
      [
        { artistId: "a", hours, busy: [{ start: at(wed, "10:00"), end: at(wed, "13:00") }] },
        { artistId: "b", hours: [{ weekday: 3, startTime: "12:00", endTime: "14:00" }], busy: [] },
      ],
      { date: wed, durationMin: 60, stepMin: 60, tz: TZ },
    );
    expect(res.map((r) => [r.start.toISOString(), r.artistIds])).toEqual([
      [at(wed, "12:00").toISOString(), ["b"]],
      [at(wed, "13:00").toISOString(), ["a", "b"]],
    ]);
  });
});

describe("how far ahead the calendar is open", () => {
  it("a service's own months, else the general days", () => {
    expect(bookingMaxDate("2026-12-09", 6, 90)).toBe("2027-06-09");
    expect(bookingMaxDate("2026-12-09", 12, 90)).toBe("2027-12-09");
    expect(bookingMaxDate("2026-08-31", 6, 90)).toBe("2027-02-28"); // end of a shorter month
    expect(bookingMaxDate("2026-12-09", null, 90)).toBe("2027-03-09");
    expect(bookingMaxDate("2026-12-09", 0, 90)).toBe("2027-03-09");
  });
  it("brides: months ahead, 0 = no limit", () => {
    expect(bridalMaxDate("2026-12-09", 12)).toBe("2027-12-09");
    expect(bridalMaxDate("2026-12-09", 0)).toBeNull();
  });
});
