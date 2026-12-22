import Link from "next/link";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { PageHeader, Flash, Badge, Empty, clsx } from "@/components/ui";
import { Icon } from "@/components/icons";
import { apptVars } from "@/lib/colors";
import { SubmitButton } from "@/components/client";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { pick } from "@/lib/i18n";
import { money } from "@/lib/format";
import { addDays, todayLocal } from "@/lib/time";
import { commissionOn, mondayOf, percentText } from "@/lib/payouts";
import { loadPayoutWeeks, type ArtistWeek } from "@/lib/payouts/service";
import { markPayoutPaid, markWeekPaid, undoPayout } from "./actions";

export async function generateMetadata() {
  return { title: (await getStaffI18n()).tr("Pagos a artistas") };
}

/** Earlier weeks checked for anything still unpaid. */
const LOOKBACK_WEEKS = 8;

export default async function PayoutsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("payouts");
  const { tr, fd, fdt, locale } = await getStaffI18n();
  const sp = await searchParams;
  const today = todayLocal();
  const thisWeek = mondayOf(today);
  const week = /^\d{4}-\d{2}-\d{2}$/.test(sp.week ?? "") ? mondayOf(sp.week) : thisWeek;
  const rows = await asStaff(staff.id, (tx) => loadPayoutWeeks(tx, addDays(week, -7 * LOOKBACK_WEEKS), week));
  const current = rows.filter((r) => r.weekStart === week);
  const earlier = rows.filter((r) => r.weekStart < week && (r.state === "unpaid" || r.state === "changed")).reverse();
  const self = `/payouts?week=${week}`;

  const total = current.reduce((s, r) => s + r.totals.totalCents, 0);
  const paid = current.reduce((s, r) => s + (r.paid?.amountCents ?? 0), 0);
  const pending = current.reduce((s, r) => s + (r.state === "unpaid" ? r.totals.totalCents : r.state === "changed" ? Math.max(0, r.totals.totalCents - r.paid!.amountCents) : 0), 0);
  const due = current.some((r) => r.state === "unpaid" || r.state === "changed");
  const inProgress = week === thisWeek;
  const noRate = current.filter((r) => !r.hasRate && r.lines.length);

  const rateText = (r: ArtistWeek) => `${percentText(r.rate.percentBp)}%`;
  const open = sp.artist;
  const ini = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const avatar = (a: ArtistWeek["artist"]) => <span className="avatar-s inline-flex size-7 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold" style={apptVars(a.color)}>{ini(a.name)}</span>;
  const range = (monday: string) => {
    const end = addDays(monday, 6);
    return monday.slice(0, 7) === end.slice(0, 7) ? `${fd(monday, "d")} – ${fd(end, "d MMM")}` : `${fd(monday, "d MMM")} – ${fd(end, "d MMM")}`;
  };
  const owed = (r: ArtistWeek) => (r.state === "changed" ? Math.max(0, r.totals.totalCents - r.paid!.amountCents) : r.totals.totalCents);
  const worked = current.filter((r) => r.totals.appointments + r.totals.weddings > 0);
  const unpaidN = current.filter((r) => r.state === "unpaid" || r.state === "changed").length;
  const paidN = current.filter((r) => r.paid).length;
  const pct = total > 0 ? Math.round((100 * Math.min(paid, total)) / total) : 0;
  const ring = 30, circ = 2 * Math.PI * ring;
  const chip = "inline-flex items-center gap-1 rounded-[6px] px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap";
  const stateChip = (r: ArtistWeek) => r.state === "paid" && r.paid
    ? <span className={clsx(chip, "bg-ok/12 text-ok")}><Icon name="check" size={11} stroke={2.6} />{tr("Pagado {date}", { date: fdt(r.paid.paidAt, "d MMM") })}</span>
    : r.state === "changed" ? <span className={clsx(chip, "bg-bad/12 text-bad")}><T>Pagado, cambió</T></span>
    : r.state === "unpaid" ? <span className={clsx(chip, "bg-[#ffcc00]/25 text-[#8a6d00] dark:text-[#ffd60a]")}><T>Por pagar</T></span>
    : <span className={clsx(chip, "bg-fill text-muted")}><T>Sin pago</T></span>;
  const payForm = (r: ArtistWeek, weekStart: string) => (
    <form action={markPayoutPaid} className="inline">
      <input type="hidden" name="week" value={weekStart} /><input type="hidden" name="artistId" value={r.artist.id} /><input type="hidden" name="_return" value={self} />
      <SubmitButton className="btn-sm btn-primary">{r.state === "changed" ? "Actualizar pago" : "Marcar pagado"}</SubmitButton>
    </form>
  );
  const tile = "card rounded-[18px]! px-4 py-3.5";

  return (
    <>
      <PageHeader
        title="Pagos a artistas"
        subtitle={<>{tr("Semana del {from} al {to}", { from: fd(week, week.slice(0, 7) === addDays(week, 6).slice(0, 7) ? "d" : "d MMM"), to: fd(addDays(week, 6), "d MMM") })} {inProgress && <Badge tone="accent">En curso</Badge>}</>}
        actions={<>
          <div className="flex items-center gap-1.5">
            <Link href={`/payouts?week=${addDays(week, -7)}`} className="btn w-9 justify-center px-0" aria-label={tr("Semana anterior")} title={tr("Semana anterior")}><Icon name="left" size={14} /></Link>
            <details className="relative">
              <summary className="btn cursor-pointer list-none font-semibold tabular-nums">{range(week)}</summary>
              <div className="card absolute right-0 z-20 mt-2 grid w-64 gap-2 rounded-2xl! p-3 shadow-xl">
                <form className="flex items-center gap-2"><input type="date" name="week" defaultValue={week} className="input min-w-0 flex-1" aria-label={tr("Ir a la semana del día")} /><button className="btn"><T>Ver</T></button></form>
                {!inProgress && <Link href="/payouts" className="btn"><T>Esta semana</T></Link>}
              </div>
            </details>
            <Link href={`/payouts?week=${addDays(week, 7)}`} className="btn w-9 justify-center px-0" aria-label={tr("Semana siguiente")} title={tr("Semana siguiente")}><Icon name="right" size={14} /></Link>
          </div>
          <a href={`/payouts/export?week=${week}`} className="btn" download><Icon name="download" size={14} /><T>Exportar</T></a>
        </>}
      />
      <Flash sp={sp} />
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <div className={tile}>
          <div className="text-xs text-muted"><T>Total de la semana</T></div>
          <div className="text-[28px] leading-tight font-bold tabular-nums">{money(total)}</div>
          <div className="text-xs text-muted">{tr("{n} artistas · {a} citas · {w} bodas", { n: worked.length, a: current.reduce((s, r) => s + r.totals.appointments, 0), w: current.reduce((s, r) => s + r.totals.weddings, 0) })}</div>
        </div>
        <div className={clsx(tile, pending > 0 && "bg-[#ffcc00]/18! ring-1 ring-[#ffcc00]/40")}>
          <div className={clsx("text-xs", pending > 0 ? "font-semibold text-[#8a6d00] dark:text-[#ffd60a]" : "text-muted")}><T>Por pagar</T></div>
          <div className={clsx("text-[28px] leading-tight font-bold tabular-nums", pending > 0 && "text-[#8a6d00] dark:text-[#ffd60a]")}>{money(pending)}</div>
          <div className={clsx("text-xs", pending > 0 ? "text-[#8a6d00] dark:text-[#ffd60a]" : "text-muted")}>{tr("{n} artistas", { n: unpaidN })}</div>
        </div>
        <div className={clsx(tile, "flex items-center gap-4")}>
          <svg viewBox="0 0 76 76" className="size-[62px] shrink-0 -rotate-90" aria-hidden>
            <circle cx="38" cy="38" r={ring} fill="none" strokeWidth="9" className="stroke-ok/15" />
            {pct > 0 && <circle cx="38" cy="38" r={ring} fill="none" strokeWidth="9" strokeLinecap="round" className="stroke-ok" strokeDasharray={`${(circ * pct) / 100} ${circ}`} />}
          </svg>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-ok"><T>Ya pagado</T></div>
            <div className="text-[28px] leading-tight font-bold tabular-nums">{money(paid)}</div>
            <div className="text-xs text-muted">{tr("{n} artistas", { n: paidN })}</div>
          </div>
        </div>
      </div>
      {noRate.length > 0 && (
        <div role="status" className="mb-4 rounded-xl bg-[#ffcc00]/18 px-3 py-2 text-[13px] text-[#8a6d00] dark:text-[#ffd60a]">
          {tr("Sin comisión configurada: {names}. Esas citas no suman nada hasta que la pongas.", { names: noRate.map((r) => r.artist.name).join(", ") })}
        </div>
      )}

      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold"><T>Lo que gana cada artista</T></h2>
        {due && (
          <form action={markWeekPaid}>
            <input type="hidden" name="week" value={week} /><input type="hidden" name="_return" value={self} />
            <SubmitButton className="btn-sm" confirm="¿Marcar como pagado a todas las artistas con saldo esta semana?">Marcar toda la semana como pagada</SubmitButton>
          </form>
        )}
      </div>
      <div className="card overflow-hidden rounded-[18px]! p-0!">
        {current.length ? (
          <div className="table-wrap"><table className="table [&_td]:py-2.5 [&_td]:align-middle">
            <thead><tr><th><T>Artista</T></th><th className="text-right"><T>Citas</T></th><th className="text-right"><T>Bodas</T></th><th className="text-right"><T>Ventas</T></th><th className="text-right"><T>Comisión</T></th><th className="text-right"><T>A pagar</T></th><th><T>Estado</T></th></tr></thead>
            {current.map((r) => {
              const isOpen = open === r.artist.id;
              return (
                <tbody key={r.artist.id} className="border-t border-line">
                  <tr className={clsx(isOpen && "bg-fill/50")}>
                    <td>
                      <Link href={isOpen ? self : `${self}&artist=${r.artist.id}`} scroll={false} className="group inline-flex items-center gap-2.5" aria-expanded={isOpen}>
                        {avatar(r.artist)}
                        <span className="font-semibold group-hover:underline">{r.artist.name}</span>
                        {r.lines.length > 0 && <Icon name="right" size={12} className={clsx("text-muted", isOpen && "rotate-90")} />}
                      </Link>
                    </td>
                    <td className="text-right tabular-nums">{r.totals.appointments}</td>
                    <td className="text-right tabular-nums">{r.totals.weddings}</td>
                    <td className="text-right tabular-nums">{money(r.totals.salesCents, r.totals.currency)}</td>
                    <td className="text-right">
                      <Link href={`/settings/artists/${r.artist.id}#comision`} className={clsx("whitespace-nowrap tabular-nums hover:underline", !r.hasRate && "link")}>
                        {r.hasRate ? rateText(r) : <T>Poner comisión</T>}
                      </Link>
                    </td>
                    <td className="text-right font-semibold tabular-nums">{r.totals.totalCents ? money(r.totals.totalCents, r.totals.currency) : "—"}</td>
                    <td>
                      <div className="flex flex-wrap items-center gap-2">
                        {stateChip(r)}
                        {(r.state === "unpaid" || r.state === "changed") && payForm(r, week)}
                        {r.paid && (
                          <form action={undoPayout} className="inline">
                            <input type="hidden" name="week" value={week} /><input type="hidden" name="artistId" value={r.artist.id} /><input type="hidden" name="_return" value={self} />
                            <SubmitButton className="btn-sm btn-ghost" confirm="¿Deshacer este pago? La semana vuelve a quedar por pagar.">Deshacer</SubmitButton>
                          </form>
                        )}
                      </div>
                    </td>
                  </tr>
                  {r.state === "changed" && r.paid && (
                    <tr><td colSpan={7} className="pt-0 text-xs text-bad">
                      {tr("Se pagaron {paid}, pero la semana ahora suma {now} (cambió una cita o la comisión). Paga la diferencia y pulsa \"Actualizar pago\".", { paid: money(r.paid.amountCents, r.paid.currency), now: money(r.totals.totalCents, r.totals.currency) })}
                    </td></tr>
                  )}
                  {isOpen && r.lines.length > 0 && (
                    <tr className="bg-fill/50"><td colSpan={7} className="pt-0">
                      <table className="table text-xs">
                        <tbody>{r.lines.map((l) => {
                          const otherCurrency = l.currency !== r.rate.currency;
                          const earns = otherCurrency || !l.priceCents ? 0 : commissionOn(l.priceCents, r.rate.percentBp);
                          return (
                            <tr key={l.id}>
                              <td className="whitespace-nowrap"><Link href={`/calendar/${l.id}`} className="link">{fdt(l.startsAt)}</Link></td>
                              <td>{l.clientName ?? "—"}</td>
                              <td>{l.wedding ? <T>Boda</T> : l.serviceName ? pick(locale, l.serviceName, l.serviceNameEn) : <T>Cita</T>}</td>
                              <td className="text-right">{l.priceCents ? money(l.priceCents, l.currency) : <span className="text-muted">{l.wedding ? <T>sin líneas suyas en la cotización</T> : <T>sin precio</T>}</span>}</td>
                              <td className="text-right">{otherCurrency ? <span className="text-muted"><T>otra moneda, no suma</T></span> : money(earns, r.rate.currency)}</td>
                            </tr>
                          );
                        })}</tbody>
                      </table>
                      <p className="mt-1 text-[11px] text-muted"><T>La comisión se calcula sobre el total de la semana, así que puede diferir por un centavo de la suma de las citas.</T></p>
                    </td></tr>
                  )}
                </tbody>
              );
            })}
          </table></div>
        ) : <div className="p-4"><Empty>No hay artistas activas.</Empty></div>}
      </div>
      <details className="mt-2 text-xs text-muted">
        <summary className="cursor-pointer"><T>La comisión de cada artista se cambia en su ficha de Ajustes. Pulsa una artista para ver sus citas. ¿Cómo se calcula?</T></summary>
        <p className="mt-1"><T>Cuentan las citas confirmadas y completadas que empiezan de lunes a domingo. Las citas con precio dan el porcentaje de comisión. En cada boda la artista gana el mismo porcentaje de sus líneas en la cotización aceptada (su paquete, sus sociales, su peinado), sin traslado, hospedaje ni extras. Al marcar pagado se guarda el monto de ese momento.</T></p>
      </details>

      {earlier.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 flex items-center gap-1.5 text-[15px] font-semibold text-bad"><Icon name="excl" size={14} stroke={2.4} /><T>Semanas anteriores sin pagar</T></h2>
          <div className="card overflow-hidden rounded-[18px]! p-0! ring-1 ring-bad/60">
            {earlier.map((r) => (
              <div key={`${r.artist.id}|${r.weekStart}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-2.5 text-[13px] last:border-0">
                <Link href={`/payouts?week=${r.weekStart}`} className="w-28 font-semibold tabular-nums hover:underline">{range(r.weekStart)}</Link>
                <span className="flex min-w-0 flex-1 items-center gap-2">{avatar(r.artist)}<span className="truncate">{r.artist.name} · {tr("{n} citas", { n: r.totals.appointments + r.totals.weddings })}</span>{r.state === "changed" && <span className={clsx(chip, "bg-bad/12 text-bad")}><T>Pagado, cambió</T></span>}</span>
                <span className="font-semibold tabular-nums">{money(owed(r), r.totals.currency)}</span>
                {payForm(r, r.weekStart)}
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted">{tr("Últimas {n} semanas.", { n: LOOKBACK_WEEKS })}</p>
        </section>
      )}
    </>
  );
}
