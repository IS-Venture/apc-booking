import Link from "next/link";
import { and, asc, desc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { clients, paymentInstallments, payments } from "@/db/schema";
import { PageHeader, Flash, Badge, Tabs, Empty, Stat } from "@/components/ui";
import { SubmitButton, CopyButton } from "@/components/client";
import { resendPaymentLink, matchUnmatched, recordManualPayment } from "./actions";
import { payUrl } from "@/lib/payments/service";
import { stripeConfigured } from "@/lib/payments/stripe";
import { money } from "@/lib/format";
import { addDays, todayLocal } from "@/lib/time";
import { T, Opt } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { installmentLabel } from "@/lib/payments/labels";

const ownerLink = (i: { ownerType: string; ownerId: string }) => i.ownerType === "appointment" ? `/calendar/${i.ownerId}` : `/payments/go?type=${i.ownerType}&id=${i.ownerId}`;

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("payments.view");
  const { tr, te, fd, locale } = await getStaffI18n();
  const sp = await searchParams;
  const tab = ["upcoming", "overdue", "received", "unmatched"].includes(sp.tab) ? sp.tab : "upcoming";
  const today = todayLocal();
  const d = await asStaff(staff.id, async (tx) => {
    const instSel = { i: paymentInstallments, name: clients.fullName, phone: clients.phoneE164 };
    return {
      upcoming: tab === "upcoming" ? await tx.select(instSel).from(paymentInstallments).leftJoin(clients, eq(clients.id, paymentInstallments.clientId))
        .where(and(inArray(paymentInstallments.status, ["open", "partially_paid"]), lte(paymentInstallments.dueDate, addDays(today, 60)))).orderBy(asc(paymentInstallments.dueDate)).limit(300) : [],
      overdue: tab === "overdue" ? await tx.select(instSel).from(paymentInstallments).leftJoin(clients, eq(clients.id, paymentInstallments.clientId))
        .where(eq(paymentInstallments.status, "overdue")).orderBy(asc(paymentInstallments.dueDate)).limit(300) : [],
      received: tab === "received" ? await tx.select({ p: payments, name: clients.fullName, label: paymentInstallments.labelEs }).from(payments).leftJoin(clients, eq(clients.id, payments.clientId)).leftJoin(paymentInstallments, eq(paymentInstallments.id, payments.installmentId))
        .orderBy(desc(payments.receivedAt)).limit(200) : [],
      unmatched: tab === "unmatched" ? await tx.select().from(payments).where(isNull(payments.installmentId)).orderBy(desc(payments.receivedAt)) : [],
      openForMatch: tab === "unmatched" ? await tx.select(instSel).from(paymentInstallments).leftJoin(clients, eq(clients.id, paymentInstallments.clientId)).where(inArray(paymentInstallments.status, ["open", "partially_paid", "overdue"])).orderBy(asc(paymentInstallments.dueDate)).limit(300) : [],
      stats: (await tx.select({
        due30: sql<number>`coalesce(sum(${paymentInstallments.amountCents} - ${paymentInstallments.paidCents}) filter (where ${paymentInstallments.status} in ('open','partially_paid') and ${paymentInstallments.dueDate} <= ${addDays(today, 30)}), 0)::int`,
        overdue: sql<number>`coalesce(sum(${paymentInstallments.amountCents} - ${paymentInstallments.paidCents}) filter (where ${paymentInstallments.status} = 'overdue'), 0)::int`,
      }).from(paymentInstallments))[0],
      month: (await tx.select({ n: sql<number>`coalesce(sum(${payments.amountCents}),0)::int` }).from(payments).where(sql`${payments.receivedAt} >= date_trunc('month', now() at time zone 'America/Mexico_City') at time zone 'America/Mexico_City'`))[0].n,
    };
  });
  const canRecord = can(staff, "payments.record");
  const rows = tab === "overdue" ? d.overdue : d.upcoming;
  return (
    <>
      <PageHeader title="Pagos" subtitle={<><T>Anticipos, saldos y transferencias.</T> {!stripeConfigured() && <Badge tone="warn"><T>Modo prueba: Stripe sin conectar</T></Badge>}</>} />
      <Flash sp={sp} />
      <div className="mb-4 grid grid-cols-2 gap-3 max-sm:[&>:last-child:nth-child(odd)]:col-span-2 sm:grid-cols-3">
        <Stat label="Cobrado este mes" value={money(d.month)} icon="check" tone={d.month > 0 ? "ok" : undefined} />
        <Stat label="Por cobrar (próx. 30 días)" value={money(d.stats.due30)} icon="clock" tone="info" />
        <Stat label="Vencido" value={money(d.stats.overdue)} icon="excl" tone={d.stats.overdue > 0 ? "bad" : undefined} />
      </div>
      <Tabs active={tab} items={[{ key: "upcoming", href: "/payments", label: "Próximos" }, { key: "overdue", href: "/payments?tab=overdue", label: "Vencidos" }, { key: "received", href: "/payments?tab=received", label: "Recibidos" }, { key: "unmatched", href: "/payments?tab=unmatched", label: "Sin identificar" }]} />
      {(tab === "upcoming" || tab === "overdue") && (rows.length ? (
        <div className="card overflow-x-auto"><table className="table">
          <thead><tr><th><T>Vence</T></th><th><T>Clienta</T></th><th><T>Concepto</T></th><th><T>Monto</T></th><th><T>Pagado</T></th><th><T>Estado</T></th><th></th></tr></thead>
          <tbody>{rows.map(({ i, name }) => (
            <tr key={i.id}>
              <td className={i.dueDate < today ? "text-bad" : ""}>{fd(i.dueDate)}</td>
              <td>{i.clientId ? <Link className="link" href={`/clients/${i.clientId}`}>{name}</Link> : "—"}</td>
              <td><Link className="link" href={ownerLink(i)}>{installmentLabel(i, locale)}</Link> <span className="text-xs text-muted">{i.ownerType === "appointment" ? <T>cita</T> : <T>boda</T>}</span></td>
              <td>{money(i.amountCents, i.currency)}</td><td>{money(i.paidCents, i.currency)}</td>
              <td><Badge tone={i.status === "overdue" ? "bad" : i.status === "partially_paid" ? "warn" : "neutral"}>{te("installmentStatus", i.status)}</Badge>{i.remindersSent.length > 0 && <span className="ml-1 text-[11px] text-muted">{i.remindersSent.length} <T>recordatorio(s)</T></span>}</td>
              <td className="space-x-1 whitespace-nowrap text-right">
                <CopyButton text={payUrl(i.publicToken)} label="Enlace" className="btn-sm" />
                {canRecord && <form action={resendPaymentLink} className="inline"><input type="hidden" name="installmentId" value={i.id} /><input type="hidden" name="_return" value={`/payments?tab=${tab}`} /><SubmitButton className="btn-sm btn-ghost"><T>Reenviar</T></SubmitButton></form>}
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      ) : <Empty>{tab === "overdue" ? <T>Nada vencido. 🎉</T> : <T>Nada por cobrar en los próximos 60 días.</T>}</Empty>)}
      {tab === "received" && (d.received.length ? (
        <div className="card overflow-x-auto"><table className="table">
          <thead><tr><th><T>Fecha</T></th><th><T>Clienta</T></th><th><T>Concepto</T></th><th><T>Monto</T></th><th><T>Método</T></th><th><T>Referencia</T></th><th></th></tr></thead>
          <tbody>{d.received.map(({ p, name, label }) => (
            <tr key={p.id}><td>{fd(p.receivedAt)}</td><td>{name ?? "—"}</td><td>{label ? <T>{label}</T> : <Badge tone="warn"><T>sin identificar</T></Badge>}</td><td>{money(p.amountCents, p.currency)}</td>
              <td>{te("method", p.method)}{p.notes ? <span className="block text-[11px] text-muted">{p.notes}</span> : null}</td><td className="text-xs text-muted">{p.reference ?? p.stripePaymentIntentId}</td>
              <td>{p.receiptFile && <a className="link" target="_blank" href={`/api/receipts/${p.receiptFile}`}><T>comprobante</T></a>}</td></tr>
          ))}</tbody>
        </table></div>
      ) : <Empty><T>Sin pagos registrados.</T></Empty>)}
      {tab === "unmatched" && (
        <div className="space-y-4">
          <p className="text-sm text-muted"><T>Transferencias que llegaron directo a la cuenta del estudio y aún no sabemos de quién son. Regístralas aquí y luego asígnalas al pago correcto.</T></p>
          {canRecord && (
            <form action={recordManualPayment} className="card grid gap-2 p-4 sm:grid-cols-5">
              <input type="hidden" name="_return" value="/payments?tab=unmatched" /><input type="hidden" name="installmentId" value="" />
              <input name="amount" required placeholder={tr("Monto")} className="input" inputMode="decimal" />
              <input type="date" name="receivedOn" defaultValue={today} className="input" />
              <input name="reference" placeholder={tr("Referencia / nombre en el depósito")} className="input" />
              <input type="file" name="receipt" accept="image/*,application/pdf" className="input" />
              <input type="hidden" name="method" value="external_transfer" />
              <SubmitButton><T>Registrar sin asignar</T></SubmitButton>
            </form>
          )}
          {d.unmatched.length ? d.unmatched.map((p) => (
            <div key={p.id} className="card flex flex-wrap items-center gap-3 p-3 text-sm">
              <span className="font-medium">{money(p.amountCents, p.currency)}</span><span>{fd(p.receivedAt)}</span><span className="text-muted">{p.reference}</span>
              {p.receiptFile && <a className="link" target="_blank" href={`/api/receipts/${p.receiptFile}`}><T>comprobante</T></a>}
              {canRecord && (
                <form action={matchUnmatched} className="ml-auto flex gap-2">
                  <input type="hidden" name="paymentId" value={p.id} />
                  <select name="installmentId" required className="input w-80">
                    <Opt value="">Asignar a…</Opt>
                    {d.openForMatch.map(({ i, name }) => <option key={i.id} value={i.id}>{`${name} · ${installmentLabel(i, locale)} · ${money(i.amountCents - i.paidCents)} · ${tr("vence {date}", { date: fd(i.dueDate) })}`}</option>)}
                  </select>
                  <SubmitButton><T>Asignar</T></SubmitButton>
                </form>
              )}
            </div>
          )) : <Empty><T>No hay pagos sin identificar.</T></Empty>}
        </div>
      )}
    </>
  );
}
