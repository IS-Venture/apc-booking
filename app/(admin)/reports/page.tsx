import { sql } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { PageHeader, Card, Stat } from "@/components/ui";
import { money } from "@/lib/format";
import { t } from "@/lib/i18n";
import { todayLocal, zonedDateTime, addDays } from "@/lib/time";

export const metadata = { title: "Reportes" };
type Row = Record<string, unknown>;

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("reports");
  const sp = await searchParams;
  const today = todayLocal();
  const from = /^\d{4}-\d{2}-\d{2}$/.test(sp.from ?? "") ? sp.from : `${today.slice(0, 7)}-01`;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(sp.to ?? "") ? sp.to : today;
  // raw SQL params must be strings: pass ISO timestamps and cast
  const a = sql`${zonedDateTime(from, "00:00").toISOString()}::timestamptz`;
  const b = sql`${zonedDateTime(addDays(to, 1), "00:00").toISOString()}::timestamptz`;
  const q = async <T extends Row>(tx: Parameters<Parameters<typeof asStaff>[1]>[0], s: ReturnType<typeof sql>) => (await tx.execute(s)) as unknown as T[];
  const d = await asStaff(staff.id, async (tx) => ({
    revenue: await q<{ method: string; n: number; total: number }>(tx, sql`select method, count(*)::int n, sum(amount_cents)::int total from payments where received_at >= ${a} and received_at < ${b} group by 1 order by 3 desc`),
    byService: await q<{ name: string; n: number; done: number; noshow: number; cancelled: number; value: number }>(tx, sql`
      select coalesce(s.name_es, case when a.bridal_booking_id is not null then 'Boda' else 'Bloque libre' end) name, count(*)::int n,
        count(*) filter (where a.status in ('completed','confirmed'))::int done, count(*) filter (where a.status='no_show')::int noshow,
        count(*) filter (where a.status='cancelled')::int cancelled, coalesce(sum(a.price_cents) filter (where a.status in ('completed','confirmed')),0)::int value
      from appointments a left join services s on s.id=a.service_id where a.starts_at >= ${a} and a.starts_at < ${b} group by 1 order by 2 desc`),
    byArtist: await q<{ name: string; n: number; hours: number }>(tx, sql`
      select ar.name, count(*)::int n, round(sum(extract(epoch from (a.ends_at-a.starts_at))/3600)::numeric,1)::float hours
      from appointments a join artists ar on ar.id=a.artist_id where a.starts_at >= ${a} and a.starts_at < ${b} and a.status in ('confirmed','completed') group by 1 order by 2 desc`),
    funnel: (await q<{ inquiries: number; quoted: number; accepted: number; booked: number; lost: number }>(tx, sql`
      select count(*)::int inquiries,
        count(*) filter (where exists(select 1 from quotes q where q.inquiry_id=i.id and q.sent_at is not null))::int quoted,
        count(*) filter (where exists(select 1 from quotes q where q.inquiry_id=i.id and q.status='accepted'))::int accepted,
        count(*) filter (where exists(select 1 from bridal_bookings bb where bb.inquiry_id=i.id))::int booked,
        count(*) filter (where i.stage in ('lost','date_taken'))::int lost
      from bridal_inquiries i where i.created_at >= ${a} and i.created_at < ${b}`))[0],
    sources: await q<{ src: string; n: number; booked: number }>(tx, sql`
      select coalesce(nullif(how_found,''),'(sin dato)') src, count(*)::int n, count(*) filter (where exists(select 1 from bridal_bookings bb where bb.inquiry_id=i.id))::int booked
      from bridal_inquiries i where i.created_at >= ${a} and i.created_at < ${b} group by 1 order by 2 desc`),
    lostReasons: await q<{ reason: string; n: number }>(tx, sql`select coalesce(lost_reason, stage) reason, count(*)::int n from bridal_inquiries where stage in ('lost','date_taken') and updated_at >= ${a} and updated_at < ${b} group by 1 order by 2 desc limit 10`),
    response: (await q<{ median: number | null; n: number }>(tx, sql`
      select percentile_cont(0.5) within group (order by mins)::float median, count(*)::int n from (
        select extract(epoch from (o.created_at - m.created_at))/60 mins from messages m
        join lateral (select created_at from messages o where o.conversation_id=m.conversation_id and o.direction='out' and o.created_at > m.created_at order by created_at limit 1) o on true
        where m.direction='in' and m.created_at >= ${a} and m.created_at < ${b}
          and not exists (select 1 from messages p where p.conversation_id=m.conversation_id and p.direction='in' and p.created_at > m.created_at and p.created_at < o.created_at)
      ) x`))[0],
    pipeline: (await q<{ booked: number; owed: number }>(tx, sql`
      select coalesce(sum(b.total_cents),0)::int booked, coalesce((select sum(amount_cents-paid_cents) from payment_installments where owner_type='bridal_booking' and status in ('open','partially_paid','overdue')),0)::int owed
      from bridal_bookings b where b.wedding_date >= ${today} and b.status in ('confirmed','paid_in_full')`))[0],
  }));
  const total = d.revenue.reduce((s, r) => s + r.total, 0);
  const pct = (x: number, y: number) => (y ? `${Math.round((100 * x) / y)}%` : "—");
  return (
    <>
      <PageHeader title="Reportes" subtitle={`Del ${from} al ${to}`} actions={
        <form className="flex items-end gap-2"><input type="date" name="from" defaultValue={from} className="input" /><input type="date" name="to" defaultValue={to} className="input" /><button className="btn">Ver</button></form>
      } />
      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        <Stat label="Cobrado en el periodo" value={money(total)} />
        <Stat label="Bodas futuras confirmadas" value={money(d.pipeline.booked)} hint={`${money(d.pipeline.owed)} por cobrar`} />
        <Stat label="Conversión novias (solicitud → anticipo)" value={pct(d.funnel.booked, d.funnel.inquiries)} hint={`${d.funnel.booked} de ${d.funnel.inquiries}`} />
        <Stat label="Tiempo de respuesta (mediana)" value={d.response.median !== null ? `${Math.round(d.response.median)} min` : "—"} hint={`${d.response.n} mensajes respondidos`} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Cobros por método">
          <table className="table"><tbody>{d.revenue.map((r) => <tr key={r.method}><td>{t("method", r.method)}</td><td>{r.n} pagos</td><td className="text-right">{money(r.total)}</td></tr>)}</tbody></table>
        </Card>
        <Card title="Embudo de novias (solicitudes del periodo)">
          <table className="table"><tbody>
            <tr><td>Solicitudes</td><td className="text-right">{d.funnel.inquiries}</td><td></td></tr>
            <tr><td>Cotización enviada</td><td className="text-right">{d.funnel.quoted}</td><td className="text-muted">{pct(d.funnel.quoted, d.funnel.inquiries)}</td></tr>
            <tr><td>Aceptada</td><td className="text-right">{d.funnel.accepted}</td><td className="text-muted">{pct(d.funnel.accepted, d.funnel.quoted)}</td></tr>
            <tr><td>Anticipo pagado</td><td className="text-right">{d.funnel.booked}</td><td className="text-muted">{pct(d.funnel.booked, d.funnel.accepted)}</td></tr>
            <tr><td>Perdidas / fecha ocupada</td><td className="text-right">{d.funnel.lost}</td><td></td></tr>
          </tbody></table>
        </Card>
        <Card title="Citas por servicio">
          <table className="table"><thead><tr><th>Servicio</th><th>Citas</th><th>No asistió</th><th>Canceladas</th><th className="text-right">Valor</th></tr></thead>
            <tbody>{d.byService.map((r) => <tr key={r.name}><td>{r.name}</td><td>{r.n}</td><td>{r.noshow}</td><td>{r.cancelled}</td><td className="text-right">{money(r.value)}</td></tr>)}</tbody></table>
        </Card>
        <Card title="Carga por artista">
          <table className="table"><thead><tr><th>Artista</th><th>Citas</th><th>Horas</th></tr></thead>
            <tbody>{d.byArtist.map((r) => <tr key={r.name}><td>{r.name}</td><td>{r.n}</td><td>{r.hours}</td></tr>)}</tbody></table>
        </Card>
        <Card title="¿Cómo nos conocieron? (novias)">
          <table className="table"><thead><tr><th>Fuente</th><th>Solicitudes</th><th>Contrataron</th></tr></thead>
            <tbody>{d.sources.map((r) => <tr key={r.src}><td>{r.src}</td><td>{r.n}</td><td>{r.booked} <span className="text-muted">({pct(r.booked, r.n)})</span></td></tr>)}</tbody></table>
        </Card>
        <Card title="Motivos de pérdida">
          <table className="table"><tbody>{d.lostReasons.map((r) => <tr key={r.reason}><td>{r.reason === "date_taken" ? "Fecha ocupada" : r.reason === "lost" ? "Sin motivo" : r.reason}</td><td className="text-right">{r.n}</td></tr>)}</tbody></table>
        </Card>
      </div>
    </>
  );
}
