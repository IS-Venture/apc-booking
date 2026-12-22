import Link from "next/link";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { PageHeader, clsx } from "@/components/ui";
import { Icon } from "@/components/icons";
import { money } from "@/lib/format";
import { todayLocal } from "@/lib/time";
import { loadReport, reportPeriod, type ReportPreset } from "@/lib/reports";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { getSettings, howFoundLabel } from "@/lib/settings";

export async function generateMetadata() {
  return { title: (await getStaffI18n()).tr("Reportes") };
}

type Bar = { key: string; label: React.ReactNode; value: number; shown: React.ReactNode; color?: string; title?: string };

/** A card of horizontal bars, each as long as its share of the largest value. */
function BarCard({ title, rows, color, note, empty }: { title: React.ReactNode; rows: Bar[]; color: string; note?: React.ReactNode; empty: React.ReactNode }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <section className="card rounded-[18px]! px-4 py-3.5">
      <h2 className="mb-2.5 text-[13px] font-semibold">{title}</h2>
      {rows.length === 0 ? <p className="py-3 text-[13px] text-muted">{empty}</p> : (
        <div className="grid grid-cols-[minmax(0,8.5rem)_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2.5 text-[13px]">
          {rows.map((r) => (
            <div key={r.key} className="contents" title={r.title}>
              <div className="truncate">{r.label}</div>
              <div className="h-3 overflow-hidden rounded-full bg-fill">
                <div className="h-full rounded-full" style={{ width: `${Math.max(2, Math.round((100 * r.value) / max))}%`, background: r.color ?? color }} />
              </div>
              <div className="min-w-[3.5rem] text-right font-semibold tabular-nums">{r.shown}</div>
            </div>
          ))}
        </div>
      )}
      {note && rows.length > 0 && <p className="mt-3 text-xs text-muted">{note}</p>}
    </section>
  );
}

/** A small "↑ 12% vs noviembre" line; good says whether up is good. */
function Delta({ diff, unit, vs, good = "up" }: { diff: number | null; unit: string; vs: string; good?: "up" | "down" }) {
  if (diff === null || !Number.isFinite(diff)) return null;
  const up = diff > 0;
  const better = diff === 0 ? null : (up ? good === "up" : good === "down");
  return (
    <div className={clsx("text-xs font-semibold", better === null ? "text-muted" : better ? "text-ok" : "text-bad")}>
      {diff === 0 ? "=" : up ? "↑" : "↓"} {Math.abs(Math.round(diff))}{unit} {vs}
    </div>
  );
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("reports");
  const { tr, te, fd, locale } = await getStaffI18n();
  const sp = await searchParams;
  const today = todayLocal();
  const per = reportPeriod(sp, today);
  const { from, to } = per;
  const { d, prev } = await asStaff(staff.id, async (tx) => ({
    d: { settings: await getSettings(tx), ...(await loadReport(tx, from, to, today)) },
    prev: await loadReport(tx, per.prevFrom, per.prevTo, today),
  }));
  const sum = (r: { total: number }[]) => r.reduce((s, x) => s + x.total, 0);
  const total = sum(d.revenue), prevTotal = sum(prev.revenue);
  const rate = (f: { booked: number; inquiries: number }) => (f.inquiries ? (100 * f.booked) / f.inquiries : null);
  const conv = rate(d.funnel), prevConv = rate(prev.funnel);
  const mins = d.response.median, prevMins = prev.response.median;
  const dur = (m: number) => (m < 60 ? tr("{m} min", { m: Math.round(m) }) : Math.round(m % 60) === 0 ? tr("{h} h", { h: Math.floor(m / 60) }) : tr("{h} h {m} min", { h: Math.floor(m / 60), m: Math.round(m % 60) }));
  const vs = per.preset === "month" ? tr("vs {month}", { month: fd(per.prevFrom, "MMMM") })
    : per.preset === "year" ? tr("vs {year}", { year: per.prevFrom.slice(0, 4) })
    : per.preset === "week" ? tr("vs semana anterior") : per.preset === "quarter" ? tr("vs trimestre anterior") : tr("vs periodo anterior");
  const periodName = per.preset === "month" ? fd(from, "MMMM") : per.preset === "week" ? tr("esta semana") : per.preset === "quarter" ? tr("este trimestre") : per.preset === "year" ? from.slice(0, 4) : tr("periodo");
  const slower = mins !== null && ((prevMins !== null && mins > prevMins) || mins > 120);
  const inquiries = d.sources.reduce((s, r) => s + r.n, 0);
  const bestSource = [...d.sources].filter((r) => r.src && r.n >= 2).sort((x, y) => y.booked / y.n - x.booked / x.n)[0];
  const presets: [ReportPreset, string][] = [["week", tr("Semana")], ["month", tr("Mes")], ["quarter", tr("Trimestre")], ["year", tr("Año")]];
  const exportQs = new URLSearchParams({ from, to }).toString();
  const svc = d.byService.reduce((s, r) => ({ value: s.value + r.value, noshow: s.noshow + r.noshow, cancelled: s.cancelled + r.cancelled }), { value: 0, noshow: 0, cancelled: 0 });
  const r = 30, c = 2 * Math.PI * r;
  const tile = "card rounded-[18px]! px-4 py-3.5";
  return (
    <>
      <PageHeader title="Reportes"
        subtitle={per.preset === "month" ? <span className="capitalize">{fd(from, "MMMM yyyy")}</span> : tr("Del {from} al {to}", { from: fd(from), to: fd(to) })}
        actions={<>
          <nav className="seg" aria-label={tr("Periodo")}>
            {presets.map(([k, label]) => <Link key={k} href={k === "month" ? "/reports" : `/reports?p=${k}`} aria-current={per.preset === k ? "page" : undefined}>{label}</Link>)}
          </nav>
          <details className="relative">
            <summary className={clsx("btn cursor-pointer list-none", per.preset === "custom" && "ring-2 ring-primary/40")}><Icon name="calendar" size={14} /><T>Fechas</T></summary>
            <form className="card absolute right-0 z-20 mt-2 grid w-72 gap-2 rounded-2xl! p-3 shadow-xl">
              <label className="text-xs text-muted"><T>Desde</T><input type="date" name="from" defaultValue={from} className="input mt-1 w-full" aria-label={tr("Desde")} /></label>
              <label className="text-xs text-muted"><T>Hasta</T><input type="date" name="to" defaultValue={to} className="input mt-1 w-full" aria-label={tr("Hasta")} /></label>
              <button className="btn btn-primary"><T>Ver</T></button>
            </form>
          </details>
          <a href={`/reports/export?${exportQs}`} className="btn" download><Icon name="download" size={14} /><T>Exportar CSV</T></a>
        </>} />
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className={tile}>
          <div className="text-xs text-muted">{tr("Cobrado · {period}", { period: periodName })}</div>
          <div className="text-[28px] leading-tight font-bold tabular-nums">{money(total)}</div>
          <Delta diff={prevTotal > 0 ? (100 * (total - prevTotal)) / prevTotal : null} unit="%" vs={vs} />
        </div>
        <div className={tile}>
          <div className="text-xs text-muted"><T>Bodas futuras</T></div>
          <div className="text-[28px] leading-tight font-bold tabular-nums">{d.pipeline.n}</div>
          <div className="text-xs text-muted">{tr("{amount} contratados · {owed} por cobrar", { amount: money(d.pipeline.booked), owed: money(d.pipeline.owed) })}</div>
        </div>
        <div className={clsx(tile, "flex items-center gap-4")}>
          <svg viewBox="0 0 76 76" className="size-[62px] shrink-0 -rotate-90" aria-hidden>
            <circle cx="38" cy="38" r={r} fill="none" strokeWidth="10" className="stroke-novia/15" />
            <circle cx="38" cy="38" r={r} fill="none" strokeWidth="10" strokeLinecap="round" className="stroke-novia" strokeDasharray={`${(c * Math.min(100, conv ?? 0)) / 100} ${c}`} />
          </svg>
          <div className="min-w-0">
            <div className="text-xs text-muted"><T>Conversión de novias</T></div>
            <div className="text-[28px] leading-tight font-bold tabular-nums">{conv === null ? "—" : `${Math.round(conv)}%`}</div>
            {conv !== null && prevConv !== null ? <Delta diff={Math.round(conv) - Math.round(prevConv)} unit={` ${tr("pts")}`} vs={vs} />
              : <div className="text-xs text-muted">{tr("{n} de {m} solicitudes pagaron anticipo", { n: d.funnel.booked, m: d.funnel.inquiries })}</div>}
          </div>
        </div>
        <div className={clsx(tile, slower && "bg-[#ffcc00]/18! ring-1 ring-[#ffcc00]/40")}>
          <div className={clsx("text-xs", slower ? "font-semibold text-[#8a6d00] dark:text-[#ffd60a]" : "text-muted")}><T>Tiempo de respuesta</T></div>
          <div className={clsx("text-[28px] leading-tight font-bold tabular-nums", slower && "text-[#8a6d00] dark:text-[#ffd60a]")}>{mins === null ? "—" : dur(mins)}</div>
          {mins !== null && prevMins !== null && Math.round(mins) !== Math.round(prevMins)
            ? <div className={clsx("text-xs font-semibold", mins > prevMins ? "text-[#8a6d00] dark:text-[#ffd60a]" : "text-ok")}>{mins > prevMins ? "↓" : "↑"} {mins > prevMins ? tr("más lento que el periodo anterior ({time})", { time: dur(prevMins) }) : tr("más rápido que el periodo anterior ({time})", { time: dur(prevMins) })}</div>
            : <div className="text-xs text-muted">{tr("mediana de {n} mensajes respondidos", { n: d.response.n })}</div>}
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <BarCard title={<T>Cobros por método</T>} color="#34c759" empty={<T>Sin cobros en este periodo.</T>}
          rows={d.revenue.map((x) => ({ key: x.method, label: te("method", x.method), value: x.total, shown: money(x.total), title: tr("{n} pagos", { n: x.n }) }))}
          note={tr("{n} pagos en total", { n: d.revenue.reduce((s, x) => s + x.n, 0) })} />
        <BarCard title={<T>Embudo de novias</T>} color="#5856d6" empty={<T>Sin solicitudes en este periodo.</T>}
          rows={d.funnel.inquiries === 0 ? [] : [
            { key: "i", label: <T>Solicitudes</T>, value: d.funnel.inquiries, shown: d.funnel.inquiries },
            { key: "q", label: <T>Cotizadas</T>, value: d.funnel.quoted, shown: d.funnel.quoted },
            { key: "a", label: <T>Aceptadas</T>, value: d.funnel.accepted, shown: d.funnel.accepted },
            { key: "b", label: <T>Anticipo pagado</T>, value: d.funnel.booked, shown: d.funnel.booked },
          ]}
          note={tr("{n} perdidas o con fecha ocupada.", { n: d.funnel.lost })} />
        <BarCard title={<T>Citas por servicio</T>} color="#32ade6" empty={<T>Sin citas en este periodo.</T>}
          rows={d.byService.map((x) => ({ key: x.name, label: (locale === "en" && x.name_en) || tr(x.name), value: x.n, shown: x.n, title: tr("{noshow} no asistió · {cancelled} canceladas · {value}", { noshow: x.noshow, cancelled: x.cancelled, value: money(x.value) }) }))}
          note={tr("Valor {value} · {noshow} no asistió · {cancelled} canceladas", { noshow: svc.noshow, cancelled: svc.cancelled, value: money(svc.value) })} />
        <BarCard title={<T>Carga por artista · horas reservadas</T>} color="var(--color-primary)" empty={<T>Sin citas en este periodo.</T>}
          rows={d.byArtist.map((x) => ({ key: x.name, label: x.name, value: x.hours, shown: tr("{h} h", { h: x.hours }), color: x.color, title: tr("{n} citas", { n: x.n }) }))}
          note={d.byArtist.length >= 2 ? tr("{a} tiene más horas; {b} tiene más espacio.", { a: d.byArtist[0].name, b: d.byArtist[d.byArtist.length - 1].name }) : undefined} />
        <BarCard title={<T>¿Cómo nos conocieron?</T>} color="#af52de" empty={<T>Sin solicitudes en este periodo.</T>}
          rows={d.sources.map((x) => ({ key: x.src ?? "", label: x.src ? howFoundLabel(d.settings, x.src, locale) : <T>(sin dato)</T>, value: x.n, shown: `${Math.round((100 * x.n) / Math.max(1, inquiries))}%`, title: tr("{n} solicitudes · {booked} contrataron", { n: x.n, booked: x.booked }) }))}
          note={bestSource ? tr("{src} convierte mejor: {booked} de {n} contrataron.", { src: howFoundLabel(d.settings, bestSource.src!, locale), booked: bestSource.booked, n: bestSource.n }) : undefined} />
        <BarCard title={<T>Motivos de pérdida · novias</T>} color="#ff9500" empty={<T>Ninguna novia perdida en este periodo.</T>}
          rows={d.lostReasons.map((x) => ({ key: x.reason, label: x.reason === "date_taken" ? <T>Fecha ocupada</T> : x.reason === "lost" ? <T>Sin motivo</T> : x.reason, value: x.n, shown: x.n }))} />
      </div>
    </>
  );
}
