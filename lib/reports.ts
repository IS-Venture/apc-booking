/** The numbers on Reportes for a date range (local studio dates, both included). Run inside asStaff: RLS applies. */
import { sql } from "drizzle-orm";
import type { Tx } from "./db";
import { addDays, addMonths, weekdayOf, zonedDateTime } from "./time";

type Row = Record<string, unknown>;

export async function loadReport(tx: Tx, from: string, to: string, today: string) {
  // raw SQL params must be strings: pass ISO timestamps and cast
  const a = sql`${zonedDateTime(from, "00:00").toISOString()}::timestamptz`;
  const b = sql`${zonedDateTime(addDays(to, 1), "00:00").toISOString()}::timestamptz`;
  const q = async <T extends Row>(tx: Tx, s: ReturnType<typeof sql>) => (await tx.execute(s)) as unknown as T[];
  return {
    revenue: await q<{ method: string; n: number; total: number }>(tx, sql`select method, count(*)::int n, sum(amount_cents)::int total from payments where received_at >= ${a} and received_at < ${b} group by 1 order by 3 desc`),
    byService: await q<{ name: string; name_en: string | null; n: number; done: number; noshow: number; cancelled: number; value: number }>(tx, sql`
      select coalesce(s.name_es, case when a.bridal_booking_id is not null then 'Boda' else 'Bloque libre' end) name, max(s.name_en) name_en, count(*)::int n,
        count(*) filter (where a.status in ('completed','confirmed'))::int done, count(*) filter (where a.status='no_show')::int noshow,
        count(*) filter (where a.status='cancelled')::int cancelled, coalesce(sum(a.price_cents) filter (where a.status in ('completed','confirmed')),0)::int value
      from appointments a left join services s on s.id=a.service_id where a.starts_at >= ${a} and a.starts_at < ${b} group by 1 order by 3 desc`),
    byArtist: await q<{ name: string; color: string; n: number; hours: number }>(tx, sql`
      select ar.name, ar.color, count(*)::int n, round(sum(extract(epoch from (a.ends_at-a.starts_at))/3600)::numeric,1)::float hours
      from appointments a join artists ar on ar.id=a.artist_id where a.starts_at >= ${a} and a.starts_at < ${b} and a.status in ('confirmed','completed') group by 1, 2 order by 4 desc`),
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
    pipeline: (await q<{ n: number; booked: number; owed: number }>(tx, sql`
      select count(*)::int n, coalesce(sum(b.total_cents),0)::int booked, coalesce((select sum(amount_cents-paid_cents) from payment_installments where owner_type='bridal_booking' and status in ('open','partially_paid','overdue')),0)::int owed
      from bridal_bookings b where b.wedding_date >= ${today} and b.status in ('confirmed','paid_in_full')`))[0],
  };
}

export type ReportPreset = "week" | "month" | "quarter" | "year" | "custom";

/** The date range Reportes shows (from ?p=week|month|quarter|year, or ?from=&to=) and the same span one period earlier, to compare with. */
export function reportPeriod(sp: Record<string, string | undefined>, today: string) {
  const iso = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
  if (iso(sp.from) || iso(sp.to)) {
    const from = iso(sp.from) ?? `${today.slice(0, 7)}-01`;
    const to = iso(sp.to) ?? today;
    const days = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1);
    return { preset: "custom" as ReportPreset, from, to, prevFrom: addDays(from, -days), prevTo: addDays(from, -1) };
  }
  const preset: ReportPreset = sp.p === "week" || sp.p === "quarter" || sp.p === "year" ? sp.p : "month";
  const m = Number(today.slice(5, 7));
  const from = preset === "week" ? addDays(today, -((weekdayOf(today) + 6) % 7))
    : preset === "quarter" ? `${today.slice(0, 4)}-${String(m - ((m - 1) % 3)).padStart(2, "0")}-01`
    : preset === "year" ? `${today.slice(0, 4)}-01-01` : `${today.slice(0, 7)}-01`;
  const back = (d: string) => (preset === "week" ? addDays(d, -7) : addMonths(d, preset === "quarter" ? -3 : preset === "year" ? -12 : -1));
  const prevFrom = back(from);
  // the same number of days into the previous period, so a half month is compared with a half month
  const prevTo = [back(today), addDays(from, -1)].sort()[0];
  return { preset, from, to: today, prevFrom, prevTo };
}
