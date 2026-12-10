import { sql } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { PageHeader, Card, Stat } from "@/components/ui";
import { money } from "@/lib/format";
import { todayLocal, zonedDateTime, addDays } from "@/lib/time";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { getSettings, howFoundLabel } from "@/lib/settings";

export async function generateMetadata() {
  return { title: (await getStaffI18n()).tr("Reportes") };
}
type Row = Record<string, unknown>;

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("reports");
  const { tr, te, fd, locale } = await getStaffI18n();
  const sp = await searchParams;
  const today = todayLocal();
  const from = /^\d{4}-\d{2}-\d{2}$/.test(sp.from ?? "") ? sp.from : `${today.slice(0, 7)}-01`;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(sp.to ?? "") ? sp.to : today;
  // raw SQL params must be strings: pass ISO timestamps and cast
  const a = sql`${zonedDateTime(from, "00:00").toISOString()}::timestamptz`;
  const b = sql`${zonedDateTime(addDays(to, 1), "00:00").toISOString()}::timestamptz`;
  const q = async <T extends Row>(tx: Parameters<Parameters<typeof asStaff>[1]>[0], s: ReturnType<typeof sql>) => (await tx.execute(s)) as unknown as T[];
  const d = await asStaff(staff.id, async (tx) => ({
    settings: await getSettings(tx),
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
    sources: await q<{ src: string | null; n: number; booked: number }>(tx, sql`
      select nullif(how_found,'') src, count(*)::int n, count(*) filter (where exists(select 1 from bridal_bookings bb where bb.inquiry_id=i.id))::int booked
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
      <PageHeader title="Reportes" subtitle={tr("Del {from} al {to}", { from: fd(from), to: fd(to) })} actions={
        <form className="grid w-full grid-cols-[1fr_1fr_auto] gap-2 sm:flex sm:w-auto sm:items-end"><input type="date" name="from" defaultValue={from} className="input min-w-0" aria-label={tr("Desde")} /><input type="date" name="to" defaultValue={to} className="input min-w-0" aria-label={tr("Hasta")} /><button className="btn"><T>Ver</T></button></form>
      } />
      <div className="mb-4 grid grid-cols-2 gap-3 max-sm:[&>:last-child:nth-child(odd)]:col-span-2 sm:grid-cols-4">
        <Stat label="Cobrado en el periodo" value={money(total)} />
        <Stat label="Bodas futuras confirmadas" value={money(d.pipeline.booked)} hint={tr("{amount} por cobrar", { amount: money(d.pipeline.owed) })} />
        <Stat label="Conversión novias (solicitud → anticipo)" value={pct(d.funnel.booked, d.funnel.inquiries)} hint={tr("{n} de {m}", { n: d.funnel.booked, m: d.funnel.inquiries })} />
        <Stat label="Tiempo de respuesta (mediana)" value={d.response.median !== null ? `${Math.round(d.response.median)} min` : "—"} hint={tr("{n} mensajes respondidos", { n: d.response.n })} />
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
