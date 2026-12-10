import Link from "next/link";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { PageHeader, Flash, Card, Badge, Stat, Empty, type Tone } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { money } from "@/lib/format";
import { addDays, todayLocal } from "@/lib/time";
import { commissionOn, mondayOf, percentText, type PayoutState } from "@/lib/payouts";
import { loadPayoutWeeks, type ArtistWeek } from "@/lib/payouts/service";
import { markPayoutPaid, markWeekPaid, undoPayout } from "./actions";

export async function generateMetadata() {
  return { title: (await getStaffI18n()).tr("Pagos a artistas") };
}

/** Earlier weeks checked for anything still unpaid. */
const LOOKBACK_WEEKS = 8;

const STATE: Record<PayoutState, { label: string; tone: Tone }> = {
  nothing: { label: "Sin pago", tone: "neutral" },
  unpaid: { label: "Por pagar", tone: "warn" },
  paid: { label: "Pagado", tone: "ok" },
  changed: { label: "Pagado, cambió", tone: "bad" },
};

export default async function PayoutsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("payouts");
  const { tr, fd, fdt } = await getStaffI18n();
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

  const rateText = (r: ArtistWeek) => [
    r.rate.percentBp ? `${percentText(r.rate.percentBp)}%` : null,
    r.rate.weddingFeeCents ? tr("{amount} por boda", { amount: money(r.rate.weddingFeeCents, r.rate.currency) }) : null,
  ].filter(Boolean).join(" · ");

  return (
    <>
      <PageHeader
        title="Pagos a artistas"
        subtitle={<>{tr("Semana del {from} al {to}", { from: fd(week, "EEE d MMM"), to: fd(addDays(week, 6), "EEE d MMM yyyy") })} {inProgress && <Badge tone="accent">En curso</Badge>}</>}
        actions={<>
          <Link href={`/payouts?week=${addDays(week, -7)}`} className="btn"><T>← Semana anterior</T></Link>
          {!inProgress && <Link href="/payouts" className="btn"><T>Esta semana</T></Link>}
          <Link href={`/payouts?week=${addDays(week, 7)}`} className="btn"><T>Semana siguiente →</T></Link>
          <form className="flex items-center gap-2"><input type="date" name="week" defaultValue={week} className="input" aria-label={tr("Ir a la semana del día")} /><button className="btn"><T>Ver</T></button></form>
        </>}
      />
      <Flash sp={sp} />
      <div className="mb-4 grid grid-cols-2 gap-3 max-sm:[&>:last-child:nth-child(odd)]:col-span-2 sm:grid-cols-3">
        <Stat label="Total de la semana" value={money(total)} />
        <Stat label="Ya pagado" value={money(paid)} tone={paid > 0 ? "ok" : undefined} />
        <Stat label="Por pagar" value={money(pending)} tone={pending > 0 ? "bad" : undefined} />
      </div>
      {noRate.length > 0 && (
        <div role="status" className="mb-4 rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-warn">
          {tr("Sin comisión configurada: {names}. Esas citas no suman nada hasta que la pongas.", { names: noRate.map((r) => r.artist.name).join(", ") })}
        </div>
      )}

      <Card
        title="Lo que gana cada artista"
        actions={due ? (
          <form action={markWeekPaid}>
            <input type="hidden" name="week" value={week} /><input type="hidden" name="_return" value={self} />
            <SubmitButton className="btn-sm btn-primary" confirm="¿Marcar como pagado a todas las artistas con saldo esta semana?">Marcar toda la semana como pagada</SubmitButton>
          </form>
        ) : undefined}
      >
        {current.length ? (
          <div className="table-wrap"><table className="table">
            <thead><tr><th><T>Artista</T></th><th><T>Comisión</T></th><th><T>Citas</T></th><th><T>Bodas</T></th><th className="text-right"><T>Ventas</T></th><th className="text-right"><T>A pagar</T></th><th><T>Estado</T></th><th></th></tr></thead>
            {current.map((r) => {
              const st = STATE[r.state];
              return (
                <tbody key={r.artist.id} className="border-t border-line">
                  <tr>
                    <td><span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: r.artist.color }} />{r.artist.name}</span></td>
                    <td>
                      <Link href={`/settings/artists/${r.artist.id}#comision`} className="link">
                        <span className="whitespace-nowrap">{r.hasRate ? rateText(r) : <T>Poner comisión</T>}</span>
                      </Link>
                    </td>
                    <td>{r.totals.appointments}</td>
                    <td>{r.totals.weddings}</td>
                    <td className="text-right">{money(r.totals.salesCents, r.totals.currency)}</td>
                    <td className="text-right font-semibold">{money(r.totals.totalCents, r.totals.currency)}</td>
                    <td>
                      <Badge tone={st.tone}>{st.label}</Badge>
                      {r.paid && <div className="mt-0.5 text-xs text-muted">{tr("{amount} el {date}", { amount: money(r.paid.amountCents, r.paid.currency), date: fdt(r.paid.paidAt, "d MMM") })}</div>}
                    </td>
                    <td className="text-right whitespace-nowrap">
                      {(r.state === "unpaid" || r.state === "changed") && (
                        <form action={markPayoutPaid} className="inline">
                          <input type="hidden" name="week" value={week} /><input type="hidden" name="artistId" value={r.artist.id} /><input type="hidden" name="_return" value={self} />
                          <SubmitButton className="btn-sm btn-primary">{r.state === "changed" ? "Actualizar pago" : "Marcar pagado"}</SubmitButton>
                        </form>
                      )}
                      {r.paid && (
                        <form action={undoPayout} className="ml-1 inline">
                          <input type="hidden" name="week" value={week} /><input type="hidden" name="artistId" value={r.artist.id} /><input type="hidden" name="_return" value={self} />
                          <SubmitButton className="btn-sm btn-ghost" confirm="¿Deshacer este pago? La semana vuelve a quedar por pagar.">Deshacer</SubmitButton>
                        </form>
                      )}
                    </td>
                  </tr>
                  {r.state === "changed" && r.paid && (
                    <tr><td colSpan={8} className="text-xs text-bad">
                      {tr("Se pagaron {paid}, pero la semana ahora suma {now} (cambió una cita o la comisión). Paga la diferencia y pulsa \"Actualizar pago\".", { paid: money(r.paid.amountCents, r.paid.currency), now: money(r.totals.totalCents, r.totals.currency) })}
                    </td></tr>
                  )}
                  {r.lines.length > 0 && (
                    <tr><td colSpan={8} className="pt-0">
                      <details>
                        <summary className="cursor-pointer text-xs text-muted">{tr("Ver citas ({n})", { n: r.lines.length })}</summary>
                        <table className="table mt-1 text-xs">
                          <tbody>{r.lines.map((l) => {
                            const otherCurrency = !l.wedding && l.currency !== r.rate.currency;
                            const earns = l.wedding ? r.rate.weddingFeeCents : otherCurrency || !l.priceCents ? 0 : commissionOn(l.priceCents, r.rate.percentBp);
                            return (
                              <tr key={l.id}>
                                <td className="whitespace-nowrap"><Link href={`/calendar/${l.id}`} className="link">{fdt(l.startsAt)}</Link></td>
                                <td>{l.clientName ?? "—"}</td>
                                <td>{l.wedding ? <T>Boda</T> : l.serviceName ?? <T>Cita</T>}</td>
                                <td className="text-right">{l.wedding ? <span className="text-muted"><T>pago fijo</T></span> : l.priceCents ? money(l.priceCents, l.currency) : <span className="text-muted"><T>sin precio</T></span>}</td>
                                <td className="text-right">{otherCurrency ? <span className="text-muted"><T>otra moneda, no suma</T></span> : money(earns, r.rate.currency)}</td>
                              </tr>
                            );
                          })}</tbody>
                        </table>
                        <p className="mt-1 text-[11px] text-muted"><T>La comisión se calcula sobre el total de la semana, así que puede diferir por un centavo de la suma de las citas.</T></p>
                      </details>
                    </td></tr>
                  )}
                </tbody>
              );
            })}
          </table></div>
        ) : <Empty>No hay artistas activas.</Empty>}
        <p className="mt-3 text-xs text-muted"><T>Cuentan las citas confirmadas y completadas que empiezan de lunes a domingo. Las citas con precio dan el porcentaje de comisión; cada boda da el pago fijo por boda. Al marcar pagado se guarda el monto de ese momento.</T></p>
      </Card>

      {earlier.length > 0 && (
        <Card title="Semanas anteriores sin pagar" className="mt-4">
          <div className="table-wrap"><table className="table"><tbody>
            {earlier.map((r) => (
              <tr key={`${r.artist.id}|${r.weekStart}`}>
                <td><Link href={`/payouts?week=${r.weekStart}`} className="link">{tr("Semana del {date}", { date: fd(r.weekStart, "d MMM") })}</Link></td>
                <td>{r.artist.name}</td>
                <td><Badge tone={STATE[r.state].tone}>{STATE[r.state].label}</Badge></td>
                <td className="text-right">{money(r.state === "changed" ? r.totals.totalCents - r.paid!.amountCents : r.totals.totalCents, r.totals.currency)}</td>
              </tr>
            ))}
          </tbody></table></div>
          <p className="mt-2 text-xs text-muted">{tr("Últimas {n} semanas.", { n: LOOKBACK_WEEKS })}</p>
        </Card>
      )}
    </>
  );
}
