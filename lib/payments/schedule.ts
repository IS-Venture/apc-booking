/** Payment schedules and installment status: pure functions. */
import { addDays, addMonths, diffDays } from "../time";
import type { InstallmentStatus } from "@/db/schema";

export type DepositRule = { type: "fixed" | "percent"; value: number }; // fixed: cents; percent: 0-100

export function depositAmount(totalCents: number, rule: DepositRule): number {
  if (totalCents <= 0) return 0;
  const raw = rule.type === "fixed" ? rule.value : Math.round((totalCents * rule.value) / 100);
  return Math.min(totalCents, Math.max(0, raw));
}

export type PlannedInstallment = { kind: "deposit" | "balance" | "other"; labelEs: string; amountCents: number; dueDate: string };

/**
 * Bridal schedule: deposit today, balance N months before the wedding,
 * optional extra installments spread evenly in between.
 */
export function bridalSchedule(p: {
  totalCents: number; weddingDate: string; today: string;
  deposit: DepositRule; balanceMonthsBefore: number; extraInstallments?: number; minDaysToPay?: number;
}): PlannedInstallment[] {
  const deposit = depositAmount(p.totalCents, p.deposit);
  const out: PlannedInstallment[] = [];
  if (deposit > 0) out.push({ kind: "deposit", labelEs: "Anticipo", amountCents: deposit, dueDate: p.today });
  const rest = p.totalCents - deposit;
  if (rest <= 0) return out;

  let balanceDue = addMonths(p.weddingDate, -p.balanceMonthsBefore);
  const earliest = addDays(p.today, p.minDaysToPay ?? 7);
  if (balanceDue < earliest) balanceDue = earliest < p.weddingDate ? earliest : p.weddingDate;

  const parts = 1 + Math.max(0, p.extraInstallments ?? 0);
  const span = Math.max(0, diffDays(balanceDue, p.today));
  const each = Math.floor(rest / parts);
  for (let k = 1; k <= parts; k++) {
    const last = k === parts;
    out.push({
      kind: last ? "balance" : "other",
      labelEs: last ? "Saldo" : `Pago ${k + 1}`,
      amountCents: last ? rest - each * (parts - 1) : each,
      dueDate: last ? balanceDue : addDays(p.today, Math.round((span * k) / parts)),
    });
  }
  return out;
}

export function serviceDeposit(priceCents: number, depositType: "none" | "fixed" | "percent", depositValue: number): number {
  if (depositType === "none") return 0;
  return depositAmount(priceCents, { type: depositType, value: depositValue });
}

/** Splits one payment over what is still due on each installment, in order; anything left over goes to the last one. */
export function splitPayment(amountCents: number, dueCents: number[]): number[] {
  let left = amountCents;
  const out = dueCents.map((d) => {
    const take = Math.min(left, Math.max(0, d));
    left -= take;
    return take;
  });
  if (out.length) out[out.length - 1] += left;
  return out;
}

export function installmentStatus(p: { amountCents: number; paidCents: number; dueDate: string; today: string; void?: boolean }): InstallmentStatus {
  if (p.void) return "void";
  if (p.paidCents >= p.amountCents) return "paid";
  if (p.paidCents > 0) return "partially_paid";
  if (p.today > p.dueDate) return "overdue";
  return "open";
}

/** Which reminder offsets (days relative to due date, e.g. -7, 0, 3) are due today and not yet sent. */
export function dueReminders(p: { dueDate: string; today: string; offsets: number[]; sent: string[] }): number[] {
  const delta = diffDays(p.today, p.dueDate); // negative before due date
  return p.offsets.filter((o) => delta >= o && !p.sent.includes(String(o))).filter((o) => delta - o <= 2);
}
