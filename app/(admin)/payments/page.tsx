import Link from "next/link";
import { and, asc, desc, eq, ilike, inArray, isNull, lte, sql } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { clients, paymentInstallments, payments } from "@/db/schema";
import { PageHeader, Flash, Badge, Card, Empty, clsx } from "@/components/ui";
import { Icon } from "@/components/icons";
import { SubmitButton, CopyButton } from "@/components/client";
import { resendPaymentLink, matchUnmatched, recordManualPayment } from "./actions";
import { payUrl } from "@/lib/payments/service";
import { stripeConfigured } from "@/lib/payments/stripe";
import { money } from "@/lib/format";
import { addDays, addMonths, todayLocal } from "@/lib/time";
import { T, Opt } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { installmentLabel } from "@/lib/payments/labels";

const ownerLink = (i: { ownerType: string; ownerId: string }) => i.ownerType === "appointment" ? `/calendar/${i.ownerId}` : `/payments/go?type=${i.ownerType}&id=${i.ownerId}`;

/** a ring showing what share of this month's payments came in */
function Ring({ pct }: { pct: number }) {
  const r = 30, c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 76 76" className="size-[76px] shrink-0 -rotate-90" aria-hidden>
      <circle cx="38" cy="38" r={r} fill="none" strokeWidth="9" className="stroke-ok/15" />
      <circle cx="38" cy="38" r={r} fill="none" strokeWidth="9" strokeLinecap="round" className="stroke-ok" strokeDasharray={`${(c * Math.min(100, pct)) / 100} ${c}`} />
    </svg>
  );
}

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("payments.view");
  const { tr, te, fd, locale } = await getStaffI18n();
  const sp = await searchParams;
  const tab = ["upcoming", "overdue", "received", "unmatched"].includes(sp.tab) ? sp.tab : "upcoming";
  const q = (sp.q ?? "").trim().slice(0, 80);
  const today = todayLocal();
  const week = addDays(today, 7);
  const monthStart = today.slice(0, 8) + "01";
  const monthEnd = addDays(addMonths(monthStart, 1), -1);
  const byName = q ? ilike(clients.fullName, `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`) : undefined;
  const d = await asStaff(staff.id, async (tx) => {
    const instSel = { i: paymentInstallments, name: clients.fullName, phone: clients.phoneE164 };
    const amt = sql`${paymentInstallments.amountCents} - ${paymentInstallments.paidCents}`;
    return {
      upcoming: tab === "upcoming" ? await tx.select(instSel).from(paymentInstallments).leftJoin(clients, eq(clients.id, paymentInstallments.clientId))
        .where(and(inArray(paymentInstallments.status, ["open", "partially_paid"]), lte(paymentInstallments.dueDate, addDays(today, 60)), byName)).orderBy(asc(paymentInstallments.dueDate)).limit(300) : [],
      overdue: tab === "overdue" ? await tx.select(instSel).from(paymentInstallments).leftJoin(clients, eq(clients.id, paymentInstallments.clientId))
        .where(and(eq(paymentInstallments.status, "overdue"), byName)).orderBy(asc(paymentInstallments.dueDate)).limit(300) : [],
      received: tab === "received" ? await tx.select({ p: payments, name: clients.fullName, label: paymentInstallments.labelEs }).from(payments).leftJoin(clients, eq(clients.id, payments.clientId)).leftJoin(paymentInstallments, eq(paymentInstallments.id, payments.installmentId))
        .where(byName).orderBy(desc(payments.receivedAt)).limit(200) : [],
      unmatched: tab === "unmatched" ? await tx.select().from(payments).where(isNull(payments.installmentId)).orderBy(desc(payments.receivedAt)) : [],
      openForMatch: tab === "unmatched" ? await tx.select(instSel).from(paymentInstallments).leftJoin(clients, eq(clients.id, paymentInstallments.clientId)).where(inArray(paymentInstallments.status, ["open", "partially_paid", "overdue"])).orderBy(asc(paymentInstallments.dueDate)).limit(300) : [],
      stats: (await tx.select({
        due30: sql<number>`coalesce(sum(${amt}) filter (where ${paymentInstallments.status} in ('open','partially_paid') and ${paymentInstallments.dueDate} <= ${addDays(today, 30)}), 0)::int`,
        dueWeek: sql<number>`coalesce(sum(${amt}) filter (where ${paymentInstallments.status} in ('open','partially_paid') and ${paymentInstallments.dueDate} <= ${week}), 0)::int`,
        overdue: sql<number>`coalesce(sum(${amt}) filter (where ${paymentInstallments.status} = 'overdue'), 0)::int`,
        overdueN: sql<number>`(count(*) filter (where ${paymentInstallments.status} = 'overdue'))::int`,
        oldest: sql<string | null>`min(${paymentInstallments.dueDate}) filter (where ${paymentInstallments.status} = 'overdue')`,
        upcomingN: sql<number>`(count(*) filter (where ${paymentInstallments.status} in ('open','partially_paid') and ${paymentInstallments.dueDate} <= ${addDays(today, 60)}))::int`,
        monthDue: sql<number>`coalesce(sum(${paymentInstallments.amountCents}) filter (where ${paymentInstallments.status} <> 'void' and ${paymentInstallments.dueDate} between ${monthStart} and ${monthEnd}), 0)::int`,
      }).from(paymentInstallments))[0],
      unmatchedN: (await tx.select({ n: sql<number>`count(*)::int` }).from(payments).where(isNull(payments.installmentId)))[0].n,
      month: (await tx.select({ n: sql<number>`coalesce(sum(${payments.amountCents}),0)::int` }).from(payments).where(sql`${payments.receivedAt} >= date_trunc('month', now() at time zone 'America/Mexico_City') at time zone 'America/Mexico_City'`))[0].n,
    };
  });
  const canRecord = can(staff, "payments.record");
  const rows = tab === "overdue" ? d.overdue : d.upcoming;
  const pct = d.stats.monthDue > 0 ? Math.round((d.month / Math.max(d.stats.monthDue, d.month)) * 100) : d.month > 0 ? 100 : 0;
  const monthName = fd(today, "MMMM");
  const ago = d.stats.oldest ? Math.round((Date.parse(today) - Date.parse(d.stats.oldest)) / 86_400_000) : 0;
  const href = (patch: Record<string, string | undefined>) => {
    const qs = new URLSearchParams(Object.entries({ tab: tab === "upcoming" ? undefined : tab, q: q || undefined, ...patch }).filter((e): e is [string, string] => !!e[1])).toString();
    return "/payments" + (qs ? `?${qs}` : "");
  };
  const chip = "rounded-[6px] px-1.5 py-0.5 text-[11px] font-semibold";
  const dateCell = (due: string) => {
    if (due < today) return <span className={clsx(chip, "bg-bad/12 text-bad")}>{tr("hace {n} días", { n: Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000) })}</span>;
    if (due === today) return <span className={clsx(chip, "bg-bad/12 text-bad")}><T>Hoy</T></span>;
    if (due === addDays(today, 1)) return <span className={clsx(chip, "bg-[#ffcc00]/25 text-[#8a6d00] dark:text-[#ffd60a]")}><T>Mañana</T></span>;
    return <span>{fd(due, due.slice(0, 4) === today.slice(0, 4) ? "EEE d MMM" : "d MMM yyyy")}</span>;
  };
  type InstRow = (typeof rows)[number];
  const instRow = ({ i, name }: InstRow, strong: boolean) => (
    <div key={i.id} className="grid items-center gap-x-4 gap-y-1.5 border-b border-line px-4 py-2.5 text-[13px] last:border-0 sm:grid-cols-[minmax(0,1.6fr)_7rem_minmax(0,1.2fr)_6rem_auto]">
      <div className="min-w-0">
        <div className="truncate font-semibold">{i.clientId ? <Link href={`/clients/${i.clientId}`} className="hover:underline">{name}</Link> : "—"}</div>
        <div className="flex flex-wrap items-center gap-1 text-xs text-muted">
          <Link className="hover:underline" href={ownerLink(i)}>{installmentLabel(i, locale)}</Link> ·
          {i.ownerType === "appointment" ? <T>cita</T> : <span className={clsx(chip, "bg-novia/12 text-novia")}><T>boda</T></span>}
          {i.remindersSent.length > 0 && <> · {i.remindersSent.length} <T>recordatorio(s)</T></>}
        </div>
      </div>
      <div>{dateCell(i.dueDate)}</div>
      <div className="min-w-0">
        <div className="text-xs text-muted">{tr("{paid} de {total}", { paid: money(i.paidCents, i.currency), total: money(i.amountCents, i.currency) })}{i.status === "partially_paid" && <> · <T>parcial</T></>}</div>
        <div className="mt-1 h-1 max-w-40 overflow-hidden rounded-full bg-fill"><div className="h-full rounded-full bg-ok" style={{ width: `${Math.round((i.paidCents / Math.max(1, i.amountCents)) * 100)}%` }} /></div>
      </div>
      <div className="font-semibold tabular-nums sm:text-right">{money(i.amountCents - i.paidCents, i.currency)}</div>
      <div className="flex gap-1.5 whitespace-nowrap sm:justify-end">
        <CopyButton text={payUrl(i.publicToken)} label="Copiar enlace" className="btn-sm" />
        {canRecord && <form action={resendPaymentLink}><input type="hidden" name="installmentId" value={i.id} /><input type="hidden" name="_return" value={`/payments?tab=${tab}`} /><SubmitButton className={clsx("btn-sm", strong && "btn-primary")}><T>Reenviar</T></SubmitButton></form>}
      </div>
    </div>
  );
  const groups = tab === "overdue" ? [{ title: "Vencidos", list: rows, strong: true }] : [
    { title: "Esta semana", list: rows.filter(({ i }) => i.dueDate <= week), strong: true },
    { title: "Más adelante", list: rows.filter(({ i }) => i.dueDate > week), strong: false },
  ];
  return (
    <>
      <PageHeader title="Pagos" subtitle={<><T>Anticipos, saldos y transferencias</T> · {fd(today, "MMMM yyyy")} {!stripeConfigured() && <Badge tone="warn"><T>Modo prueba: Stripe sin conectar</T></Badge>}</>}
        actions={<>
          {canRecord && <Link href="/payments?tab=unmatched#registrar" className="btn btn-primary"><Icon name="plus" size={14} stroke={2.4} /><T>Registrar transferencia</T></Link>}
        </>} />
      <Flash sp={sp} />
      <div className="mb-5 grid gap-3 lg:grid-cols-3">
        <div className="card flex items-center gap-4 rounded-[18px]! px-4 py-3.5">
          <Ring pct={pct} />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-ok"><T>Cobrado este mes</T></div>
            <div className="text-[28px] leading-tight font-bold tabular-nums">{money(d.month)}</div>
            <div className="text-xs text-muted">{d.stats.monthDue > 0 ? tr("{pct}% de los {amount} que vencen en {month}", { pct, amount: money(d.stats.monthDue), month: monthName }) : <T>Nada vence este mes.</T>}</div>
          </div>
        </div>
        <div className="card rounded-[18px]! px-4 py-3.5">
          <div className="text-xs font-semibold text-[#b25000] dark:text-[#ff9f0a]"><T>Por cobrar · próximos 30 días</T></div>
          <div className="text-[28px] leading-tight font-bold tabular-nums">{money(d.stats.due30)}</div>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <span className={clsx(chip, "bg-[#ffcc00]/25 text-[#8a6d00] dark:text-[#ffd60a]")}>{tr("Esta semana {amount}", { amount: money(d.stats.dueWeek) })}</span>
            <span className={clsx(chip, "bg-fill text-ink/75")}>{tr("Después {amount}", { amount: money(d.stats.due30 - d.stats.dueWeek) })}</span>
          </div>
        </div>
        <div className={clsx("card rounded-[18px]! px-4 py-3.5", d.stats.overdue > 0 && "bg-bad/10!")}>
          <div className="flex items-start justify-between gap-2">
            <div className={clsx("text-xs font-semibold", d.stats.overdue > 0 ? "text-bad" : "text-muted")}><T>Vencido</T></div>
            {d.stats.overdueN > 0 && <Link href={href({ tab: "overdue" })} className="btn btn-sm bg-bad! text-white!"><T>Ver</T></Link>}
          </div>
          <div className={clsx("text-[28px] leading-tight font-bold tabular-nums", d.stats.overdue > 0 && "text-bad")}>{money(d.stats.overdue)}</div>
          <div className={clsx("text-xs", d.stats.overdue > 0 ? "text-bad" : "text-muted")}>{d.stats.overdueN > 0 ? `${tr("{n} pagos", { n: d.stats.overdueN })} · ${tr("el más viejo hace {n} días", { n: ago })}` : <T>Nada vencido. 🎉</T>}</div>
        </div>
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <nav className="seg" aria-label={tr("Pagos")}>
          <Link href={href({ tab: undefined })} aria-current={tab === "upcoming" ? "page" : undefined}><T>Próximos</T> · {d.stats.upcomingN}</Link>
          <Link href={href({ tab: "overdue" })} aria-current={tab === "overdue" ? "page" : undefined} className={d.stats.overdueN > 0 ? "text-bad!" : undefined}><T>Vencidos</T> · {d.stats.overdueN}</Link>
          <Link href={href({ tab: "received" })} aria-current={tab === "received" ? "page" : undefined}><T>Recibidos</T></Link>
          <Link href={href({ tab: "unmatched" })} aria-current={tab === "unmatched" ? "page" : undefined}><T>Sin identificar</T>{d.unmatchedN > 0 && ` · ${d.unmatchedN}`}</Link>
        </nav>
        {tab !== "unmatched" && (
          <form className="relative ml-auto">
            {tab !== "upcoming" && <input type="hidden" name="tab" value={tab} />}
            <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted"><Icon name="search" size={14} /></span>
            <input type="search" name="q" defaultValue={q} placeholder={tr("Buscar clienta")} aria-label={tr("Buscar clienta")} className="h-8 w-52 rounded-lg border-0 bg-fill pr-3 pl-8 text-[13px] outline-none placeholder:text-muted focus:ring-2 focus:ring-primary/40" />
          </form>
        )}
      </div>
      {(tab === "upcoming" || tab === "overdue") && (rows.length ? (
        <div className="space-y-6">
          {groups.filter((g) => g.list.length).map((g) => (
            <Card key={g.title} className="[&>div:last-child]:p-0!"
              title={<span className="flex items-baseline gap-2"><T>{g.title}</T><span className="text-xs font-normal text-muted">{tr("{n} pagos", { n: g.list.length })} · {money(g.list.reduce((n, { i }) => n + i.amountCents - i.paidCents, 0))}</span></span>}>
              {g.list.map((r) => instRow(r, g.strong))}
            </Card>
          ))}
        </div>
      ) : <Empty>{tab === "overdue" ? <T>Nada vencido. 🎉</T> : <T>Nada por cobrar en los próximos 60 días.</T>}</Empty>)}
      {tab === "received" && (d.received.length ? (
        <div className="card overflow-hidden">
          {d.received.map(({ p, name, label }) => (
            <div key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line px-4 py-2.5 text-[13px] last:border-0">
              <span className="w-24 shrink-0 text-muted">{fd(p.receivedAt, "d MMM yyyy")}</span>
              <span className="min-w-0 flex-1"><span className="font-semibold">{name ?? "—"}</span> <span className="text-xs text-muted">· {label ? <T>{label}</T> : <span className={clsx(chip, "bg-warn/12 text-warn")}><T>sin identificar</T></span>}</span></span>
              <span className="text-xs text-muted">{te("method", p.method)}{p.reference ?? p.stripePaymentIntentId ? ` · ${p.reference ?? p.stripePaymentIntentId}` : ""}{p.notes ? ` · ${p.notes}` : ""}</span>
              <span className="w-24 text-right font-semibold tabular-nums">{money(p.amountCents, p.currency)}</span>
              <span className="w-24 text-right">{p.receiptFile && <a className="text-accent" target="_blank" href={`/api/receipts/${p.receiptFile}`}><T>Comprobante</T></a>}</span>
            </div>
          ))}
        </div>
      ) : <Empty><T>Sin pagos registrados.</T></Empty>)}
      {tab === "unmatched" && (
        <div className="space-y-4">
          <p className="text-sm text-muted"><T>Transferencias que llegaron directo a la cuenta del estudio y aún no sabemos de quién son. Regístralas aquí y luego asígnalas al pago correcto.</T></p>
          {canRecord && (
            <form action={recordManualPayment} id="registrar" className="card grid scroll-mt-20 gap-2 p-4 sm:grid-cols-5">
              <input type="hidden" name="_return" value="/payments?tab=unmatched" /><input type="hidden" name="installmentId" value="" />
              <input name="amount" required placeholder={tr("Monto")} className="input" inputMode="decimal" />
              <input type="date" name="receivedOn" defaultValue={today} className="input" />
              <input name="reference" placeholder={tr("Referencia / nombre en el depósito")} className="input" />
              <input type="file" name="receipt" accept="image/*,application/pdf" className="input" />
              <input type="hidden" name="method" value="external_transfer" />
              <SubmitButton className="btn-primary"><T>Registrar sin asignar</T></SubmitButton>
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
