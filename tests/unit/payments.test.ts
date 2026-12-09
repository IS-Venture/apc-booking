import { describe, it, expect } from "vitest";
import { bridalSchedule, depositAmount, dueReminders, installmentStatus, serviceDeposit } from "@/lib/payments/schedule";

describe("deposit", () => {
  it("fixed and percent, never above total", () => {
    expect(depositAmount(1_000_000, { type: "percent", value: 30 })).toBe(300_000);
    expect(depositAmount(1_000_000, { type: "fixed", value: 500_000 })).toBe(500_000);
    expect(depositAmount(100_000, { type: "fixed", value: 500_000 })).toBe(100_000);
    expect(serviceDeposit(150_000, "none", 0)).toBe(0);
    expect(serviceDeposit(150_000, "percent", 50)).toBe(75_000);
  });
});

describe("bridal schedule", () => {
  it("deposit today and balance 4 months before the wedding", () => {
    const s = bridalSchedule({ totalCents: 2_500_000, weddingDate: "2027-10-15", today: "2027-01-10", deposit: { type: "percent", value: 30 }, balanceMonthsBefore: 4 });
    expect(s).toEqual([
      { kind: "deposit", labelEs: "Anticipo", amountCents: 750_000, dueDate: "2027-01-10" },
      { kind: "balance", labelEs: "Saldo", amountCents: 1_750_000, dueDate: "2027-06-15" },
    ]);
  });
  it("wedding sooner than 4 months: balance due after a short grace period", () => {
    const s = bridalSchedule({ totalCents: 1_000_000, weddingDate: "2027-03-01", today: "2027-01-10", deposit: { type: "fixed", value: 300_000 }, balanceMonthsBefore: 4, minDaysToPay: 7 });
    expect(s[1].dueDate).toBe("2027-01-17");
  });
  it("extra installments split the remainder and add up exactly", () => {
    const s = bridalSchedule({ totalCents: 1_000_001, weddingDate: "2027-12-31", today: "2027-01-01", deposit: { type: "percent", value: 20 }, balanceMonthsBefore: 4, extraInstallments: 2 });
    expect(s.map((x) => x.kind)).toEqual(["deposit", "other", "other", "balance"]);
    expect(s.reduce((a, x) => a + x.amountCents, 0)).toBe(1_000_001);
    expect(s[1].dueDate < s[2].dueDate && s[2].dueDate < s[3].dueDate).toBe(true);
  });
  it("month arithmetic clamps to the last day", () => {
    const s = bridalSchedule({ totalCents: 100, weddingDate: "2027-06-30", today: "2026-01-01", deposit: { type: "percent", value: 50 }, balanceMonthsBefore: 4 });
    expect(s[1].dueDate).toBe("2027-02-28");
  });
});

describe("installment status", () => {
  it("paid, partial, overdue, open", () => {
    const b = { amountCents: 1000, dueDate: "2027-01-10" };
    expect(installmentStatus({ ...b, paidCents: 1000, today: "2027-02-01" })).toBe("paid");
    expect(installmentStatus({ ...b, paidCents: 400, today: "2027-02-01" })).toBe("partially_paid");
    expect(installmentStatus({ ...b, paidCents: 0, today: "2027-01-11" })).toBe("overdue");
    expect(installmentStatus({ ...b, paidCents: 0, today: "2027-01-10" })).toBe("open");
  });
});

describe("reminders", () => {
  it("sends each offset once, with a short catch-up window", () => {
    const offsets = [-7, 0, 3];
    expect(dueReminders({ dueDate: "2027-01-10", today: "2027-01-03", offsets, sent: [] })).toEqual([-7]);
    expect(dueReminders({ dueDate: "2027-01-10", today: "2027-01-04", offsets, sent: ["-7"] })).toEqual([]);
    expect(dueReminders({ dueDate: "2027-01-10", today: "2027-01-10", offsets, sent: ["-7"] })).toEqual([0]);
    expect(dueReminders({ dueDate: "2027-01-10", today: "2027-01-13", offsets, sent: ["-7", "0"] })).toEqual([3]);
    expect(dueReminders({ dueDate: "2027-01-10", today: "2027-02-13", offsets, sent: [] })).toEqual([]);
  });
});
