import { describe, it, expect } from "vitest";
import { bridalSchedule, depositAmount, dueReminders, installmentStatus, serviceDeposit, splitPayment } from "@/lib/payments/schedule";
import { appointmentBalance, paymentBadge } from "@/lib/payments/balance";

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

describe("appointment balance and badge", () => {
  const paid = (n: number) => ({ status: "paid", paidCents: n });
  it("counts what was paid, ignoring void installments", () => {
    expect(appointmentBalance(80_000, [paid(20_000), { status: "void", paidCents: 5_000 }])).toEqual({ paidCents: 20_000, dueCents: 60_000 });
    expect(appointmentBalance(80_000, [paid(90_000)])).toEqual({ paidCents: 90_000, dueCents: 0 });
    expect(appointmentBalance(null, [paid(20_000)])).toEqual({ paidCents: 20_000, dueCents: 0 });
  });
  it("before the service: none, unpaid, deposit, paid", () => {
    const a = { status: "confirmed", priceCents: 80_000 };
    expect(paymentBadge(a, [])).toBe("none");
    expect(paymentBadge(a, [{ status: "open", paidCents: 0 }])).toBe("unpaid");
    expect(paymentBadge(a, [paid(20_000)])).toBe("deposit");
    expect(paymentBadge(a, [paid(20_000), paid(60_000)])).toBe("paid");
  });
  it("completed with money missing is flagged until it is collected", () => {
    const a = { status: "completed", priceCents: 80_000 };
    expect(paymentBadge(a, [])).toBe("due");
    expect(paymentBadge(a, [paid(20_000)])).toBe("due");
    expect(paymentBadge(a, [paid(20_000), { status: "open", paidCents: 0 }])).toBe("due");
    expect(paymentBadge(a, [paid(20_000), paid(60_000)])).toBe("paid");
  });
  it("never flags a completed service without a price, or a bridal-day appointment", () => {
    expect(paymentBadge({ status: "completed", priceCents: null }, [])).toBe("none");
    expect(paymentBadge({ status: "completed", priceCents: 80_000, bridal: true }, [])).toBe("none");
  });
});

describe("one payment for services booked together", () => {
  it("fills each deposit in order and never loses a cent", () => {
    expect(splitPayment(185_000, [125_000, 60_000])).toEqual([125_000, 60_000]);
    expect(splitPayment(130_000, [125_000, 60_000])).toEqual([125_000, 5_000]);
    expect(splitPayment(200_000, [125_000, 60_000])).toEqual([125_000, 75_000]); // paid too much: kept on the last one
    expect(splitPayment(60_000, [0, 60_000])).toEqual([0, 60_000]); // the first was already paid
    expect(splitPayment(50_000, [])).toEqual([]);
  });
});
