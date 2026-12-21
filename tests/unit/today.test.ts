import { describe, it, expect } from "vitest";
import { groupTodos, nextAppointment, todoGroup, type TodoItem } from "@/lib/today";
import { zonedDateTime } from "@/lib/time";

// Saturday 19 Dec 2026, 15:30 in Guadalajara
const now = zonedDateTime("2026-12-19", "15:30");
const at = (date: string, time: string) => zonedDateTime(date, time);
const item = (key: string, over: Partial<TodoItem>): TodoItem => ({ key, kind: "task", title: key, href: "/", at: null, urgent: false, ...over });

describe("todoGroup", () => {
  it("puts late things first, whatever their time", () => {
    expect(todoGroup({ urgent: true, at: at("2026-12-25", "10:00") }, now)).toBe("now");
    expect(todoGroup({ urgent: false, at: at("2026-12-19", "09:00") }, now)).toBe("now");
  });

  it("uses the studio's day, not UTC", () => {
    // 23:00 in Guadalajara is already the next day in UTC
    expect(todoGroup({ urgent: false, at: at("2026-12-19", "23:00") }, now)).toBe("today");
    expect(todoGroup({ urgent: false, at: at("2026-12-20", "00:30") }, now)).toBe("tomorrow");
  });

  it("sends undated items to today and far ones to later", () => {
    expect(todoGroup({ urgent: false, at: null }, now)).toBe("today");
    expect(todoGroup({ urgent: false, at: at("2026-12-22", "12:00") }, now)).toBe("later");
  });
});

describe("groupTodos", () => {
  it("groups and sorts earliest first, undated last", () => {
    const g = groupTodos([
      item("b", { at: at("2026-12-19", "18:00") }),
      item("undated", {}),
      item("a", { at: at("2026-12-19", "16:00") }),
      item("late", { urgent: true }),
      item("tomorrow", { at: at("2026-12-20", "10:00") }),
    ], now);
    expect(g.now.map((x) => x.key)).toEqual(["late"]);
    expect(g.today.map((x) => x.key)).toEqual(["a", "b", "undated"]);
    expect(g.tomorrow.map((x) => x.key)).toEqual(["tomorrow"]);
    expect(g.later).toEqual([]);
  });
});

describe("nextAppointment", () => {
  const appt = (id: string, s: string, e: string, status = "confirmed") => ({ id, startsAt: at("2026-12-19", s), endsAt: at("2026-12-19", e), status });

  it("returns the one in progress, with minutes left", () => {
    const r = nextAppointment([appt("x", "15:00", "16:00"), appt("y", "17:00", "18:00")], now);
    expect(r?.appt.id).toBe("x");
    expect(r?.inProgress).toBe(true);
    expect(r?.minutes).toBe(30);
  });

  it("otherwise the next one, skipping finished and cancelled", () => {
    const r = nextAppointment([appt("c", "16:00", "17:00", "cancelled"), appt("d", "15:00", "16:00", "completed"), appt("y", "17:00", "18:00")], now);
    expect(r?.appt.id).toBe("y");
    expect(r?.inProgress).toBe(false);
    expect(r?.minutes).toBe(90);
  });

  it("is null when the day is over", () => {
    expect(nextAppointment([appt("x", "09:00", "10:00")], now)).toBeNull();
  });
});
