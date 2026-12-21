import { getStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { todayLocal } from "@/lib/time";
import { mondayOf, percentText } from "@/lib/payouts";
import { loadPayoutWeeks } from "@/lib/payouts/service";
import { getStaffI18n } from "@/lib/staff-locale";
import { csvAmount, csvResponse } from "@/lib/csv";

/** One week of Pagos a artistas as a CSV file. */
export async function GET(req: Request) {
  const staff = await getStaff();
  if (!staff || !can(staff, "payouts")) return new Response("Forbidden", { status: 403 });
  const { tr, fdt } = await getStaffI18n();
  const raw = new URL(req.url).searchParams.get("week") ?? "";
  const week = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? mondayOf(raw) : mondayOf(todayLocal());
  const rows = await asStaff(staff.id, (tx) => loadPayoutWeeks(tx, week, week));
  const state = { nothing: tr("Sin pago"), unpaid: tr("Por pagar"), paid: tr("Pagado"), changed: tr("Pagado, cambió") };
  const out: unknown[][] = [[tr("Artista"), tr("Citas"), tr("Bodas"), tr("Ventas"), tr("Comisión"), tr("A pagar"), tr("Moneda"), tr("Estado"), tr("Pagado el"), tr("Monto pagado")]];
  for (const r of rows) {
    out.push([
      r.artist.name, r.totals.appointments, r.totals.weddings, csvAmount(r.totals.salesCents), r.hasRate ? `${percentText(r.rate.percentBp)}%` : "",
      csvAmount(r.totals.totalCents), r.totals.currency, state[r.state], r.paid ? fdt(r.paid.paidAt, "yyyy-MM-dd") : "", r.paid ? csvAmount(r.paid.amountCents) : "",
    ]);
  }
  return csvResponse(out, `pagos-artistas-${week}.csv`);
}
