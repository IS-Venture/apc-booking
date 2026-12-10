import { describe, it, expect } from "vitest";
import { scheduleWarnings } from "@/lib/availability/schedule-warnings";
import type { WorkingHour } from "@/lib/availability/slots";
import { zonedDateTime } from "@/lib/time";

const TZ = "America/Mexico_City";
const at = (date: string, time: string) => zonedDateTime(date, time, TZ);
const wed = "2027-03-10"; // a Wednesday
const hours: WorkingHour[] = [{ weekday: 3, startTime: "10:00", endTime: "14:00" }, { weekday: 3, startTime: "16:00", endTime: "19:00" }];
const q = (start: string, end: string, extra: Partial<Parameters<typeof scheduleWarnings>[0]> = {}) =>
  scheduleWarnings({ date: wed, start: at(wed, start), end: at(wed, end), hours, timeOff: [], tz: TZ, ...extra });

describe("schedule warnings for a moved appointment", () => {
  it("none inside working hours", () => {
    expect(q("10:00", "11:15")).toEqual([]);
    expect(q("16:00", "19:00")).toEqual([]);
  });
  it("flags a day the artist does not work", () => {
    expect(scheduleWarnings({ date: "2027-03-11", start: at("2027-03-11", "10:00"), end: at("2027-03-11", "11:00"), hours, timeOff: [], tz: TZ })).toEqual([{ kind: "day_off" }]);
  });
  it("flags times outside her hours, including the gap of a split shift and running past closing", () => {
    expect(q("08:00", "09:00")).toEqual([{ kind: "outside_hours" }]);
    expect(q("13:30", "14:30")).toEqual([{ kind: "outside_hours" }]);
    expect(q("14:30", "15:30")).toEqual([{ kind: "outside_hours" }]);
  });
  it("flags overlapping time off with its label", () => {
    const timeOff = [{ start: at(wed, "11:00"), end: at(wed, "12:00"), label: "Dentista" }, { start: at(wed, "12:00"), end: at(wed, "13:00"), label: "Comida" }];
    expect(q("10:00", "11:15", { timeOff })).toEqual([{ kind: "time_off", label: "Dentista" }]);
    expect(q("10:00", "11:00", { timeOff })).toEqual([]); // touching is fine
  });
  it("accepts ISO strings for time off (as the calendar board passes them)", () => {
    const timeOff = [{ start: at(wed, "00:00").toISOString(), end: at("2027-03-11", "00:00").toISOString(), label: "Vacaciones" }];
    expect(q("10:00", "11:00", { timeOff })).toEqual([{ kind: "time_off", label: "Vacaciones" }]);
  });
});
