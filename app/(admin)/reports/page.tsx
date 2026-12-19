import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { PageHeader, Card, Stat } from "@/components/ui";
import { money } from "@/lib/format";
import { todayLocal } from "@/lib/time";
import { loadReport } from "@/lib/reports";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { getSettings, howFoundLabel } from "@/lib/settings";

export async function generateMetadata() {
  return { title: (await getStaffI18n()).tr("Reportes") };
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("reports");
  const { tr, te, fd, locale } = await getStaffI18n();
  const sp = await searchParams;
  const today = todayLocal();
  const from = /^\d{4}-\d{2}-\d{2}$/.test(sp.from ?? "") ? sp.from : `${today.slice(0, 7)}-01`;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(sp.to ?? "") ? sp.to : today;
  const d = await asStaff(staff.id, async (tx) => ({ settings: await getSettings(tx), ...(await loadReport(tx, from, to, today)) }));
  const total = d.revenue.reduce((s, r) => s + r.total, 0);
  const pct = (x: number, y: number) => (y ? `${Math.round((100 * x) / y)}%` : "—");
  return (
    <>
      <PageHeader title="Reportes" subtitle={tr("Del {from} al {to}", { from: fd(from), to: fd(to) })} actions={
        <form className="grid w-full grid-cols-[1fr_1fr_auto] gap-2 sm:flex sm:w-auto sm:items-end"><input type="date" name="from" defaultValue={from} className="input min-w-0" aria-label={tr("Desde")} /><input type="date" name="to" defaultValue={to} className="input min-w-0" aria-label={tr("Hasta")} /><button className="btn"><T>Ver</T></button></form>
      } />
      <div className="mb-4 grid grid-cols-2 gap-3 max-sm:[&>:last-child:nth-child(odd)]:col-span-2 sm:grid-cols-4">
        <Stat label="Cobrado en el periodo" value={money(total)} icon="dollar" tone={total > 0 ? "ok" : undefined} />
        <Stat icon="heart" tone="novia" label="Bodas futuras confirmadas" value={money(d.pipeline.booked)} hint={tr("{amount} por cobrar", { amount: money(d.pipeline.owed) })} />
        <Stat icon="chart" tone="info" label="Conversión novias (solicitud → anticipo)" value={pct(d.funnel.booked, d.funnel.inquiries)} hint={tr("{n} de {m}", { n: d.funnel.booked, m: d.funnel.inquiries })} />
        <Stat icon="clock" tone="warn" label="Tiempo de respuesta (mediana)" value={d.response.median !== null ? `${Math.round(d.response.median)} min` : "—"} hint={tr("{n} mensajes respondidos", { n: d.response.n })} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Cobros por método">
          <div className="table-wrap"><table className="table"><tbody>{d.revenue.map((r) => <tr key={r.method}><td>{te("method", r.method)}</td><td>{r.n} <T>pagos</T></td><td className="text-right">{money(r.total)}</td></tr>)}</tbody></table></div>
        </Card>
        <Card title="Embudo de novias (solicitudes del periodo)">
          <div className="table-wrap"><table className="table"><tbody>
            <tr><td><T>Solicitudes</T></td><td className="text-right">{d.funnel.inquiries}</td><td></td></tr>
            <tr><td><T>Cotización enviada</T></td><td className="text-right">{d.funnel.quoted}</td><td className="text-muted">{pct(d.funnel.quoted, d.funnel.inquiries)}</td></tr>
            <tr><td><T>Aceptada</T></td><td className="text-right">{d.funnel.accepted}</td><td className="text-muted">{pct(d.funnel.accepted, d.funnel.quoted)}</td></tr>
            <tr><td><T>Anticipo pagado</T></td><td className="text-right">{d.funnel.booked}</td><td className="text-muted">{pct(d.funnel.booked, d.funnel.accepted)}</td></tr>
            <tr><td><T>Perdidas / fecha ocupada</T></td><td className="text-right">{d.funnel.lost}</td><td></td></tr>
          </tbody></table></div>
        </Card>
        <Card title="Citas por servicio">
          <div className="table-wrap"><table className="table"><thead><tr><th><T>Servicio</T></th><th><T>Citas</T></th><th><T>No asistió</T></th><th><T>Canceladas</T></th><th className="text-right"><T>Valor</T></th></tr></thead>
            <tbody>{d.byService.map((r) => <tr key={r.name}><td>{r.name}</td><td>{r.n}</td><td>{r.noshow}</td><td>{r.cancelled}</td><td className="text-right">{money(r.value)}</td></tr>)}</tbody></table></div>
        </Card>
        <Card title="Carga por artista">
          <div className="table-wrap"><table className="table"><thead><tr><th><T>Artista</T></th><th><T>Citas</T></th><th><T>Horas</T></th></tr></thead>
            <tbody>{d.byArtist.map((r) => <tr key={r.name}><td>{r.name}</td><td>{r.n}</td><td>{r.hours}</td></tr>)}</tbody></table></div>
        </Card>
        <Card title="¿Cómo nos conocieron? (novias)">
          <div className="table-wrap"><table className="table"><thead><tr><th><T>Fuente</T></th><th><T>Solicitudes</T></th><th><T>Contrataron</T></th></tr></thead>
            <tbody>{d.sources.map((r) => <tr key={r.src ?? ""}><td>{r.src ? howFoundLabel(d.settings, r.src, locale) : <T>(sin dato)</T>}</td><td>{r.n}</td><td>{r.booked} <span className="text-muted">({pct(r.booked, r.n)})</span></td></tr>)}</tbody></table></div>
        </Card>
        <Card title="Motivos de pérdida">
          <div className="table-wrap"><table className="table"><tbody>{d.lostReasons.map((r) => <tr key={r.reason}><td>{r.reason === "date_taken" ? <T>Fecha ocupada</T> : r.reason === "lost" ? <T>Sin motivo</T> : r.reason}</td><td className="text-right">{r.n}</td></tr>)}</tbody></table></div>
        </Card>
      </div>
    </>
  );
}
