import Link from "next/link";
import { and, asc, count, eq, gt, gte, inArray, isNull, lte, ne, or } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { appointments, artists, bridalInquiries, clients, conversations, paymentInstallments, payments, quotes, services, tasks } from "@/db/schema";
import { PageHeader, Card, Badge, Empty, Stat, Flash } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { doneTask } from "./actions";
import { NoticeList } from "./notices";
import { pendingNotices } from "@/lib/notifications/notices";
import { paymentBadges } from "@/lib/calendar";
import { getSettings } from "@/lib/settings";
import { dayBounds, todayLocal, addDays } from "@/lib/time";
import { isOverdue, waitingMinutes } from "@/lib/messaging/rules";
import { money } from "@/lib/format";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { installmentLabel } from "@/lib/payments/labels";

export async function generateMetadata() {
  return { title: (await getStaffI18n()).tr("Hoy") };
}

export default async function TodayPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireStaff("today");
  const { tr, te, fd, fdt, dur, locale } = await getStaffI18n();
  const today = todayLocal();
  const { start, end } = dayBounds(today);
  const d = await asStaff(staff.id, async (tx) => {
    const s = await getSettings(tx);
    const appts = await tx.select({ a: appointments, c: clients.fullName, s: services.nameEs, artist: artists.name, color: artists.color }).from(appointments)
      .leftJoin(clients, eq(clients.id, appointments.clientId)).leftJoin(services, eq(services.id, appointments.serviceId)).innerJoin(artists, eq(artists.id, appointments.artistId))
      .where(and(gte(appointments.startsAt, start), lte(appointments.startsAt, end), ne(appointments.status, "cancelled")))
      .orderBy(asc(appointments.startsAt));
    const todays = appts;
    // tomorrow's social appointments that still have no deposit
    const tb = dayBounds(addDays(today, 1));
    const tomorrow = await tx.select({ a: appointments, c: clients.fullName, s: services.nameEs }).from(appointments)
      .leftJoin(clients, eq(clients.id, appointments.clientId)).leftJoin(services, eq(services.id, appointments.serviceId))
      .where(and(gte(appointments.startsAt, tb.start), lte(appointments.startsAt, tb.end), inArray(appointments.status, ["held", "confirmed"]), isNull(appointments.bridalBookingId)))
      .orderBy(asc(appointments.startsAt));
    const tBadges = await paymentBadges(tx, tomorrow.map(({ a }) => a));
    // services done in the last 60 days whose price was not fully collected
    const done = can(staff.role, "payments.view") ? await tx.select({ a: appointments, c: clients.fullName, s: services.nameEs }).from(appointments)
      .leftJoin(clients, eq(clients.id, appointments.clientId)).leftJoin(services, eq(services.id, appointments.serviceId))
      .where(and(eq(appointments.status, "completed"), isNull(appointments.bridalBookingId), gt(appointments.priceCents, 0), gte(appointments.startsAt, dayBounds(addDays(today, -60)).start), lte(appointments.startsAt, end)))
      .orderBy(asc(appointments.startsAt)) : [];
    const doneBadges = await paymentBadges(tx, done.map(({ a }) => a));
    return {
      unpaidDone: done.filter(({ a }) => doneBadges[a.id] === "due"),
      noDeposit: tomorrow.filter(({ a }) => tBadges[a.id] === "unpaid"),
      unmatched: can(staff.role, "payments.view") ? (await tx.select({ n: count() }).from(payments).where(isNull(payments.installmentId)))[0].n : 0,
      draftQuotes: can(staff.role, "quotes") ? (await tx.select({ n: count() }).from(quotes).where(eq(quotes.status, "draft")))[0].n : 0,
      s, todays,
      badges: await paymentBadges(tx, todays.map(({ a }) => a)),
      inbox: can(staff.role, "inbox") ? await tx.select({ c: conversations, name: clients.fullName }).from(conversations).leftJoin(clients, eq(clients.id, conversations.clientId)).where(eq(conversations.status, "needs_reply")).orderBy(asc(conversations.lastInboundAt)).limit(8) : [],
      tasks: await tx.select().from(tasks).where(and(isNull(tasks.doneAt), lte(tasks.dueAt, end), or(isNull(tasks.assigneeId), eq(tasks.assigneeId, staff.id)))).orderBy(asc(tasks.dueAt)).limit(30),
      brides: can(staff.role, "brides") ? await tx.select({ i: bridalInquiries, name: clients.fullName }).from(bridalInquiries).innerJoin(clients, eq(clients.id, bridalInquiries.clientId))
        .where(or(eq(bridalInquiries.stage, "new_inquiry"), and(lte(bridalInquiries.nextActionAt, end), inArray(bridalInquiries.stage, ["quote_drafted", "quote_sent", "accepted", "deposit_paid", "balance_due", "date_taken"])))).orderBy(asc(bridalInquiries.nextActionAt)).limit(12) : [],
      notices: can(staff.role, "inbox") ? await pendingNotices(tx) : [],
      due: can(staff.role, "payments.view") ? await tx.select({ i: paymentInstallments, name: clients.fullName }).from(paymentInstallments).leftJoin(clients, eq(clients.id, paymentInstallments.clientId))
        .where(and(inArray(paymentInstallments.status, ["open", "partially_paid", "overdue"]), lte(paymentInstallments.dueDate, addDays(today, 7)), eq(paymentInstallments.ownerType, "bridal_booking"))).orderBy(asc(paymentInstallments.dueDate)).limit(10) : [],
    };
  });
  const threshold = d.s["inbox.reply_threshold_min"];
  const late = d.inbox.filter(({ c }) => isOverdue(c, threshold)).length;
  return (
    <>
      <PageHeader title={tr("Hola, {name}", { name: staff.name.split(" ")[0] })} subtitle={fd(today, "EEEE d 'de' MMMM yyyy")} />
      <Flash sp={sp} />
      <div className="mb-4 grid grid-cols-2 gap-3 max-sm:[&>:last-child:nth-child(odd)]:col-span-2 sm:grid-cols-4">
        <Stat label="Citas hoy" value={d.todays.length} />
        {can(staff.role, "inbox") && <Stat label="Por responder" value={d.inbox.length} hint={late ? tr("{n} atrasadas", { n: late }) : undefined} tone={late ? "bad" : undefined} />}
        {can(staff.role, "brides") && <Stat label="Novias con acción" value={d.brides.length} />}
        <Stat label="Pendientes" value={d.tasks.length} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Citas de hoy" actions={<Link className="link text-xs" href="/calendar"><T>Calendario</T></Link>}>
          {d.todays.length ? (
            <ul className="divide-y divide-line">
              {d.todays.map(({ a, c, s, artist, color }) => {
                const b = d.badges[a.id];
                return (
                  <li key={a.id}><Link href={`/calendar/${a.id}`} className="flex items-center gap-3 py-2 text-sm hover:bg-sand/30">
                    <span className="w-16 shrink-0 whitespace-nowrap font-medium">{fdt(a.startsAt, "HH:mm")}</span>
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
                    <span className="flex-1">{c ?? "—"} <span className="text-muted">· {a.bridalBookingId ? <T>Boda</T> : s ?? <T>bloque</T>} · {artist}</span></span>
                    {a.status === "held" && <Badge tone="warn"><T>apartada</T></Badge>}
                    {b && b !== "none" && <Badge tone={b === "paid" ? "ok" : b === "deposit" ? "accent" : "bad"}>{te("paymentBadge", b)}</Badge>}
                  </Link></li>
                );
              })}
            </ul>
          ) : <Empty><T>Sin citas hoy.</T></Empty>}
        </Card>
        {can(staff.role, "inbox") && (
          <Card title="Inbox: por responder" actions={<Link className="link text-xs" href="/inbox"><T>Abrir Inbox</T></Link>}>
            {d.inbox.length ? (
              <ul className="divide-y divide-line">{d.inbox.map(({ c, name }) => {
                const w = waitingMinutes(c);
                return <li key={c.id}><Link href={`/inbox/${c.id}`} className="flex items-center gap-2 py-2 text-sm hover:bg-sand/30">
                  <Badge tone={c.channel === "whatsapp" ? "ok" : "accent"}>{c.channel === "whatsapp" ? <T>WA</T> : <T>IG</T>}</Badge>
                  <span className="flex-1 truncate">{name ?? c.participantName} <span className="text-muted">· {c.lastMessagePreview}</span></span>
                  {w !== null && <span className={isOverdue(c, threshold) ? "text-xs font-semibold text-bad" : "text-xs text-muted"}>{dur(w)}</span>}
                </Link></li>;
              })}</ul>
            ) : <Empty><T>Todo respondido.</T></Empty>}
          </Card>
        )}
        {d.notices.length > 0 && (
          <Card title="Avisos por enviar" className="lg:col-span-2">
            <p className="mb-1 text-xs text-muted"><T>WhatsApp e Instagram no dejan enviar desde la app si la clienta no escribió en las últimas 24 horas. Ábrelos en el teléfono con el texto listo y márcalos como enviados.</T></p>
            <NoticeList items={d.notices} canSend={can(staff.role, "inbox.reply")} ret="/today" fdt={(x) => fdt(x)} tr={tr} />
          </Card>
        )}
        <Card title="Pendientes">
          {d.tasks.length ? (
            <ul className="divide-y divide-line">{d.tasks.map((x) => (
              <li key={x.id} className="flex items-center gap-2 py-2 text-sm">
                <form action={doneTask}><input type="hidden" name="id" value={x.id} /><SubmitButton className="btn-sm btn-ghost" pendingText="…">✓</SubmitButton></form>
                {x.link ? <Link className="flex-1 link" href={x.link}><T>{x.title}</T></Link> : <span className="flex-1"><T>{x.title}</T></span>}
              </li>
            ))}</ul>
          ) : <Empty><T>Nada pendiente.</T></Empty>}
        </Card>
        {can(staff.role, "brides") && (
          <Card title="Novias" actions={<Link className="link text-xs" href="/brides"><T>Tablero</T></Link>}>
            {d.brides.length ? (
              <ul className="divide-y divide-line">{d.brides.map(({ i, name }) => (
                <li key={i.id}><Link href={`/brides/${i.id}`} className="flex items-center gap-2 py-2 text-sm hover:bg-sand/30">
                  <span className="flex-1">{name} <span className="text-muted">· {fd(i.weddingDate)}</span></span>
                  <span className="text-xs">{i.nextAction ? <T>{i.nextAction}</T> : te("stage", i.stage)}</span>
                </Link></li>
              ))}</ul>
            ) : <Empty><T>Sin acciones de novias hoy.</T></Empty>}
          </Card>
        )}
        {(d.noDeposit.length > 0 || d.unmatched > 0 || d.draftQuotes > 0 || d.unpaidDone.length > 0) && (
          <Card title="Revisar">
            <ul className="divide-y divide-line text-sm">
              {d.draftQuotes > 0 && <li className="py-2"><Link className="link" href="/brides">{d.draftQuotes} <T>cotización(es) en borrador por revisar y enviar</T></Link></li>}
              {d.unmatched > 0 && <li className="py-2"><Link className="link" href="/payments?tab=unmatched">{d.unmatched} <T>pago(s) sin asignar a una clienta</T></Link></li>}
              {d.unpaidDone.map(({ a, c, s }) => (
                <li key={a.id} className="py-2"><Link className="link text-bad" href={`/calendar/${a.id}`}>{fdt(a.startsAt, "EEE d MMM HH:mm")} · {c ?? "—"} · {s ?? <T>cita</T>}<T>: completada, falta pago</T></Link></li>
              ))}
              {d.noDeposit.map(({ a, c, s }) => (
                <li key={a.id} className="py-2"><Link className="link" href={`/calendar/${a.id}`}><T>Mañana</T> {fdt(a.startsAt, "HH:mm")} · {c ?? "—"} · {s ?? <T>cita</T>}<T>: sin anticipo</T></Link></li>
              ))}
            </ul>
          </Card>
        )}
        {can(staff.role, "payments.view") && d.due.length > 0 && (
          <Card title="Saldos de novias (7 días)" actions={<Link className="link text-xs" href="/payments"><T>Pagos</T></Link>}>
            <ul className="divide-y divide-line">{d.due.map(({ i, name }) => (
              <li key={i.id} className="flex justify-between py-2 text-sm"><span>{name} · {installmentLabel(i, locale)}</span><span className={i.status === "overdue" ? "text-bad" : ""}>{money(i.amountCents - i.paidCents)} · {fd(i.dueDate)}</span></li>
            ))}</ul>
          </Card>
        )}
      </div>
    </>
  );
}
