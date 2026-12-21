import { describe, expect, it } from "vitest";
import { reportPeriod } from "@/lib/reports";

describe("reportPeriod", () => {
  const today = "2026-12-20"; // a Sunday

  it("defaults to this month, compared with the same days of last month", () => {
    expect(reportPeriod({}, today)).toEqual({ preset: "month", from: "2026-12-01", to: today, prevFrom: "2026-11-01", prevTo: "2026-11-20" });
  });

  it("starts the week on Monday", () => {
    expect(reportPeriod({ p: "week" }, today)).toEqual({ preset: "week", from: "2026-12-14", to: today, prevFrom: "2026-12-07", prevTo: "2026-12-13" });
  });

  it("covers the quarter and the year so far", () => {
    expect(reportPeriod({ p: "quarter" }, today)).toMatchObject({ from: "2026-10-01", prevFrom: "2026-07-01", prevTo: "2026-09-20" });
    expect(reportPeriod({ p: "year" }, today)).toMatchObject({ from: "2026-01-01", prevFrom: "2025-01-01", prevTo: "2025-12-20" });
  });

  it("never lets the previous span run into the current one", () => {
    // 31 March: one month back is clamped to 28 Feb, before 1 March
    expect(reportPeriod({}, "2026-03-31")).toMatchObject({ from: "2026-03-01", prevFrom: "2026-02-01", prevTo: "2026-02-28" });
  });

  it("compares a custom range with the same number of days before it", () => {
    expect(reportPeriod({ from: "2026-12-10", to: "2026-12-19" }, today)).toEqual({ preset: "custom", from: "2026-12-10", to: "2026-12-19", prevFrom: "2026-11-30", prevTo: "2026-12-09" });
  });

  it("ignores dates that are not dates", () => {
    expect(reportPeriod({ from: "x", to: "'; drop" }, today).preset).toBe("month");
  });
});
