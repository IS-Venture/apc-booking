import { getStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { todayLocal } from "@/lib/time";
import { loadReport, reportPeriod } from "@/lib/reports";
import { getSettings, howFoundLabel } from "@/lib/settings";
import { getStaffI18n } from "@/lib/staff-locale";

/** Reportes as a CSV file, for the range the page shows. */
export async function GET(req: Request) {
  const staff = await getStaff();
  if (!staff || !can(staff, "reports")) return new Response("Forbidden", { status: 403 });
  const { tr, te, locale } = await getStaffI18n();
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  const today = todayLocal();
  const { from, to } = reportPeriod(sp, today);
  const { settings, d } = await asStaff(staff.id, async (tx) => ({ settings: await getSettings(tx), d: await loadReport(tx, from, to, today) }));
  const pesos = (c: number) => `${c < 0 ? "-" : ""}${Math.floor(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, "0")}`;
  // quote every field, and keep spreadsheet apps from running text that starts like a formula
  const cell = (v: unknown) => {
    const s = String(v ?? "");
    return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
  };
  const funnel = tr("Embudo de novias");
  const rows: unknown[][] = [[tr("Sección"), tr("Concepto"), tr("Cantidad"), tr("Importe (MXN)")]];
  for (const r of d.revenue) rows.push([tr("Cobros por método"), te("method", r.method), r.n, pesos(r.total)]);
  rows.push(
    [funnel, tr("Solicitudes"), d.funnel.inquiries, ""],
    [funnel, tr("Cotizadas"), d.funnel.quoted, ""],
    [funnel, tr("Aceptadas"), d.funnel.accepted, ""],
    [funnel, tr("Anticipo pagado"), d.funnel.booked, ""],
    [funnel, tr("Perdidas / fecha ocupada"), d.funnel.lost, ""],
  );
  for (const r of d.byService) rows.push([tr("Citas por servicio"), r.name, r.n, pesos(r.value)]);
  for (const r of d.byArtist) rows.push([tr("Carga por artista · horas reservadas"), r.name, r.hours, ""]);
  for (const r of d.sources) rows.push([tr("¿Cómo nos conocieron?"), r.src ? howFoundLabel(settings, r.src, locale) : tr("(sin dato)"), r.n, ""]);
  for (const r of d.lostReasons) rows.push([tr("Motivos de pérdida · novias"), r.reason === "date_taken" ? tr("Fecha ocupada") : r.reason === "lost" ? tr("Sin motivo") : r.reason, r.n, ""]);
  rows.push([tr("Bodas futuras"), tr("Contratado"), d.pipeline.n, pesos(d.pipeline.booked)], [tr("Bodas futuras"), tr("Por cobrar"), "", pesos(d.pipeline.owed)]);
  if (d.response.median !== null) rows.push([tr("Tiempo de respuesta"), tr("Mediana (minutos)"), d.response.n, Math.round(d.response.median)]);
  const body = "\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
  return new Response(body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="reportes-${from}-${to}.csv"`,
      "cache-control": "private, no-store",
    },
  });
}
