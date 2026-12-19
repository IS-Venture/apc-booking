import Link from "next/link";
import { and, asc, count, eq, gt, gte, inArray, isNull, lte, ne, or } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { appointments, artists, bridalInquiries, clients, conversations, paymentInstallments, payments, quotes, services, tasks } from "@/db/schema";
import { sum } from "drizzle-orm";
import { PageHeader, Card, Badge, Empty, Stat, Flash, clsx } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { doneTask } from "./actions";
import { NoticeList } from "./notices";
import { pendingNotices } from "@/lib/notifications/notices";
import { paymentBadges, paymentStates } from "@/lib/calendar";
import { getSettings } from "@/lib/settings";
import { dayBounds, todayLocal, addDays, zonedDateTime } from "@/lib/time";
import { groupTodos, nextAppointment, TODO_GROUPS, type TodoItem, type TodoKind, type TodoGroup } from "@/lib/today";
import { apptVars } from "@/lib/colors";
import { Icon, type IconName } from "@/components/icons";
import { ChatLinks } from "@/components/chat-links";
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
    const appts = await tx.select({ a: appointments, c: clients.fullName, phone: clients.phoneE164, ig: clients.instagramHandle, s: services.nameEs, artist: artists.name, color: artists.color }).from(appointments)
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
    const done = can(staff, "payments.view") ? await tx.select({ a: appointments, c: clients.fullName, s: services.nameEs }).from(appointments)
      .leftJoin(clients, eq(clients.id, appointments.clientId)).leftJoin(services, eq(services.id, appointments.serviceId))
      .where(and(eq(appointments.status, "completed"), isNull(appointments.bridalBookingId), gt(appointments.priceCents, 0), gte(appointments.startsAt, dayBounds(addDays(today, -60)).start), lte(appointments.startsAt, end)))
      .orderBy(asc(appointments.startsAt)) : [];
    const doneBadges = await paymentBadges(tx, done.map(({ a }) => a));
    return {
      unpaidDone: done.filter(({ a }) => doneBadges[a.id] === "due"),
      noDeposit: tomorrow.filter(({ a }) => tBadges[a.id] === "unpaid"),
      unmatched: can(staff, "payments.view") ? (await tx.select({ n: count() }).from(payments).where(isNull(payments.installmentId)))[0].n : 0,
      draftQuotes: can(staff, "quotes") ? (await tx.select({ n: count() }).from(quotes).where(eq(quotes.status, "draft")))[0].n : 0,
      s, todays,
      pay: await paymentStates(tx, todays.map(({ a }) => a)),
      collected: can(staff, "payments.view") ? Number((await tx.select({ n: sum(payments.amountCents) }).from(payments).where(and(gte(payments.receivedAt, start), lte(payments.receivedAt, end))))[0].n ?? 0) : null,
      inbox: can(staff, "inbox") ? await tx.select({ c: conversations, name: clients.fullName }).from(conversations).leftJoin(clients, eq(clients.id, conversations.clientId)).where(eq(conversations.status, "needs_reply")).orderBy(asc(conversations.lastInboundAt)).limit(8) : [],
      tasks: await tx.select().from(tasks).where(and(isNull(tasks.doneAt), lte(tasks.dueAt, end), or(isNull(tasks.assigneeId), eq(tasks.assigneeId, staff.id)))).orderBy(asc(tasks.dueAt)).limit(30),
      brides: can(staff, "brides") ? await tx.select({ i: bridalInquiries, name: clients.fullName }).from(bridalInquiries).innerJoin(clients, eq(clients.id, bridalInquiries.clientId))
        .where(or(eq(bridalInquiries.stage, "new_inquiry"), and(lte(bridalInquiries.nextActionAt, end), inArray(bridalInquiries.stage, ["quote_drafted", "quote_sent", "accepted", "deposit_paid", "balance_due", "date_taken"])))).orderBy(asc(bridalInquiries.nextActionAt)).limit(12) : [],
      notices: can(staff, "inbox") ? await pendingNotices(tx) : [],
      due: can(staff, "payments.view") ? await tx.select({ i: paymentInstallments, name: clients.fullName }).from(paymentInstallments).leftJoin(clients, eq(clients.id, paymentInstallments.clientId))
        .where(and(inArray(paymentInstallments.status, ["open", "partially_paid", "overdue"]), lte(paymentInstallments.dueDate, addDays(today, 7)), eq(paymentInstallments.ownerType, "bridal_booking"))).orderBy(asc(paymentInstallments.dueDate)).limit(10) : [],
    };
  });
  const threshold = d.s["inbox.reply_threshold_min"];
  const now = new Date();
  const lateChats = d.inbox.filter(({ c }) => isOverdue(c, threshold, now));
  const late = lateChats.length;
  const sep = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");

  // everything that needs a person, in one list grouped by when (lib/today.ts)
  const todos: TodoItem[] = [
    ...lateChats.map(({ c, name }): TodoItem => ({
      key: `chat-${c.id}`, kind: "chat", urgent: true, at: c.lastInboundAt, href: `/inbox/${c.id}`,
      title: name ?? c.participantName ?? "—", detail: sep(tr("Esperando {time}", { time: dur(waitingMinutes(c, now) ?? 0) }), c.lastMessagePreview),
    })),
    ...d.unpaidDone.map(({ a, c, s }): TodoItem => ({
      key: `due-${a.id}`, kind: "payment", urgent: true, at: a.startsAt, href: `/calendar/${a.id}?cobrar=1#cobrar`,
      title: c ?? "—", detail: sep(tr("Completada, falta pago"), fdt(a.startsAt, "EEE d MMM HH:mm"), s),
    })),
    ...d.due.map(({ i, name }): TodoItem => ({
      key: `inst-${i.id}`, kind: "payment", urgent: i.status === "overdue", at: zonedDateTime(i.dueDate, "12:00"), href: i.status === "overdue" ? "/payments?tab=overdue" : "/payments",
      title: name ?? "—", detail: sep(installmentLabel(i, locale), money(i.amountCents - i.paidCents), i.status === "overdue" ? tr("Vencido") : fd(i.dueDate, "EEE d MMM")),
    })),
    ...d.noDeposit.map(({ a, c, s }): TodoItem => ({
      key: `dep-${a.id}`, kind: "deposit", urgent: false, at: a.startsAt, href: `/calendar/${a.id}`,
      title: c ?? "—", detail: sep(tr("Sin anticipo"), fdt(a.startsAt, "EEE HH:mm"), s),
    })),
    ...d.brides.map(({ i, name }): TodoItem => ({
      key: `bride-${i.id}`, kind: "bride", urgent: false, at: i.nextActionAt, href: `/brides/${i.id}`,
      title: name, detail: sep(i.nextAction ? tr(i.nextAction) : te("stage", i.stage), tr("Boda {date}", { date: fd(i.weddingDate, "d MMM yyyy") })),
    })),
    ...d.tasks.map((x): TodoItem => ({ key: `task-${x.id}`, kind: "task", urgent: false, at: x.dueAt, href: x.link ?? "", title: tr(x.title), taskId: x.id })),
    ...(d.draftQuotes > 0 ? [{ key: "drafts", kind: "review", urgent: false, at: null, href: "/brides", title: `${d.draftQuotes} ${tr("cotización(es) en borrador por revisar y enviar")}` } satisfies TodoItem] : []),
    ...(d.unmatched > 0 ? [{ key: "unmatched", kind: "review", urgent: false, at: null, href: "/payments?tab=unmatched", title: `${d.unmatched} ${tr("pago(s) sin asignar a una clienta")}` } satisfies TodoItem] : []),
  ];
  const groups = groupTodos(todos, now);
  const next = nextAppointment(d.todays.map((x) => ({ ...x, startsAt: x.a.startsAt, endsAt: x.a.endsAt, status: x.a.status })), now);
  const GROUP_LABEL: Record<TodoGroup, string> = { now: "Ahora", today: "Hoy", tomorrow: "Mañana", later: "Próximos días" };
  const KIND: Record<TodoKind, { icon: IconName; cls: string }> = {
    chat: { icon: "inbox", cls: "bg-info" }, payment: { icon: "dollar", cls: "bg-bad" }, bride: { icon: "heart", cls: "bg-novia" },
    task: { icon: "check", cls: "bg-muted" }, review: { icon: "excl", cls: "bg-warn" }, deposit: { icon: "card", cls: "bg-warn" },
  };

  return (
    <>
      <PageHeader title={tr("Hola, {name}", { name: staff.name.split(" ")[0] })} subtitle={fd(today, "EEEE d 'de' MMMM yyyy")} />
      <Flash sp={sp} />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Urgente" icon="excl" tone={groups.now.length ? "bad" : undefined} value={groups.now.length} hint={groups.now.length ? "Atiéndelo primero" : "Nada atrasado"} />
        {can(staff, "inbox")
          ? <Stat label="Por responder" icon="inbox" tone="info" href="/inbox" value={d.inbox.length} hint={late ? tr("{n} atrasadas", { n: late }) : undefined} />
          : <Stat label="Pendientes" icon="check" value={d.tasks.length} />}
        <Stat label="Citas hoy" icon="calendar" tone="novia" href="/calendar" value={d.todays.length}
          hint={next ? (next.inProgress ? tr("En curso: {name}", { name: next.appt.c ?? "—" }) : tr("Siguiente {time} · {name}", { time: fdt(next.appt.a.startsAt, "HH:mm"), name: next.appt.c ?? "—" })) : undefined} />
        {d.collected !== null
          ? <Stat label="Cobrado hoy" icon="dollar" tone={d.collected > 0 ? "ok" : undefined} href="/payments?tab=received" value={money(d.collected)} />
          : <Stat label="Novias con acción" icon="heart" tone="novia" value={d.brides.length} />}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <Card title="Para hacer" className="overflow-hidden">
            {todos.length === 0 ? <Empty><T>Nada pendiente.</T></Empty> : (
              <div className="-m-4">
                {TODO_GROUPS.filter((g) => groups[g].length).map((g) => (
                  <section key={g} data-testid={`todo-${g}`}>
                    <h3 className={clsx("flex items-center gap-2 bg-fill/50 px-4 py-1.5 text-xs font-semibold", g === "now" ? "text-bad" : "text-muted")}>
                      <T>{GROUP_LABEL[g]}</T><span className="tabular-nums">{groups[g].length}</span>
                    </h3>
                    <ul className="divide-y divide-line">
                      {groups[g].map((x) => {
                        const k = KIND[x.kind];
                        const body = (
                          <>
                            <span className={clsx("ico", x.urgent ? "bg-bad" : k.cls)}><Icon name={x.urgent && x.kind !== "chat" ? "excl" : k.icon} size={14} stroke={2.3} /></span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-medium">{x.title}</span>
                              {x.detail && <span className="block truncate text-xs text-muted">{x.detail}</span>}
                            </span>
                            {x.at && g !== "now" && <span className="shrink-0 text-xs text-muted tabular-nums">{g === "today" ? fdt(x.at, "HH:mm") : fdt(x.at, "EEE d MMM")}</span>}
                          </>
                        );
                        return (
                          <li key={x.key} className="flex items-center gap-2 pr-4">
                            {x.href ? <Link href={x.href} className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-4 text-sm hover:bg-fill/40">{body}</Link>
                              : <div className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-4 text-sm">{body}</div>}
                            {x.taskId && <form action={doneTask}><input type="hidden" name="id" value={x.taskId} /><SubmitButton className="btn-sm" pendingText="…"><Icon name="check" size={13} /><T>Listo</T></SubmitButton></form>}
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </Card>
          {d.notices.length > 0 && (
            <Card title="Avisos por enviar">
              <p className="mb-1 text-xs text-muted"><T>WhatsApp e Instagram no dejan enviar desde la app si la clienta no escribió en las últimas 24 horas. Ábrelos en el teléfono con el texto listo y márcalos como enviados.</T></p>
              <NoticeList items={d.notices} canSend={can(staff, "inbox.reply")} ret="/today" fdt={(x) => fdt(x)} tr={tr} />
            </Card>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {next && (
            <section className="card appt-c overflow-hidden rounded-xl! p-4" style={apptVars(next.appt.color)} data-status={next.appt.a.status} data-bridal={next.appt.a.bridalBookingId ? true : undefined} data-testid="next-appt">
              <div className="text-xs font-semibold">{next.inProgress ? tr("En curso · termina en {time}", { time: dur(next.minutes) }) : tr("Siguiente cita · en {time}", { time: dur(next.minutes) })}</div>
              <div className="mt-1 text-2xl font-bold tracking-tight tabular-nums">{fdt(next.appt.a.startsAt, "HH:mm")} <span className="font-semibold">{next.appt.c ?? "—"}</span></div>
              <div className="mt-0.5 text-sm">{sep(next.appt.a.bridalBookingId ? tr("Boda") : next.appt.s, next.appt.artist)}</div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Link href={`/calendar/${next.appt.a.id}`} className="btn btn-sm"><T>Abrir cita</T></Link>
                {(d.pay[next.appt.a.id]?.dueCents ?? 0) > 0 && can(staff, "payments.record") && (
                  <Link href={`/calendar/${next.appt.a.id}?cobrar=1#cobrar`} className="btn btn-sm btn-primary">{tr("Cobrar {amount}", { amount: money(d.pay[next.appt.a.id].dueCents) })}</Link>
                )}
                {(next.appt.phone || next.appt.ig) && <ChatLinks phone={next.appt.phone} instagram={next.appt.ig} inbox={false} />}
              </div>
            </section>
          )}
          <Card title="Citas de hoy" actions={<Link className="link text-xs" href="/calendar"><T>Calendario</T></Link>}>
            {d.todays.length ? (
              <ul className="flex flex-col gap-1.5" data-testid="today-timeline">
                {d.todays.map(({ a, c, s, artist, color }, n) => {
                  const b = d.pay[a.id]?.badge;
                  const past = +a.endsAt <= +now;
                  const nowHere = !past && (n === 0 || +d.todays[n - 1].a.endsAt <= +now) && d.todays.some((x) => +x.a.endsAt <= +now);
                  return (
                    <li key={a.id}>
                      {nowHere && <div className="my-1 flex items-center gap-2 text-[11px] font-semibold text-bad"><span className="size-1.5 rounded-full bg-bad" /><T>Ahora</T><span className="h-px flex-1 bg-bad/60" /></div>}
                      <Link href={`/calendar/${a.id}`} className="appt-c flex items-center gap-3 rounded-lg py-2 pr-3 pl-3.5 text-sm"
                        style={apptVars(color)} data-status={a.status} data-pay={b} data-bridal={a.bridalBookingId ? true : undefined}>
                        <span className="w-11 shrink-0 font-semibold tabular-nums">{fdt(a.startsAt, "HH:mm")}</span>
                        <span className="min-w-0 flex-1 truncate"><b className="font-semibold">{c ?? "—"}</b> · {a.bridalBookingId ? <T>Boda</T> : s ?? <T>bloque</T>} · {artist}</span>
                        {a.status === "held" && <Badge tone="warn"><T>apartada</T></Badge>}
                        {a.status === "completed" && b !== "due" && <span className="inline-flex size-4 items-center justify-center rounded-full bg-ok text-[10px] font-bold text-white">✓</span>}
                        {b && b !== "none" && b !== "paid" && <Badge tone={b === "deposit" ? "warn" : "bad"}>{te("paymentBadge", b)}</Badge>}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : <Empty><T>Sin citas hoy.</T></Empty>}
          </Card>
          {can(staff, "inbox") && (
            <Card title="Inbox: por responder" actions={<Link className="link text-xs" href="/inbox"><T>Abrir Inbox</T></Link>}>
              {d.inbox.length ? (
                <ul className="divide-y divide-line">{d.inbox.map(({ c, name }) => {
                  const w = waitingMinutes(c, now);
                  return <li key={c.id}><Link href={`/inbox/${c.id}`} className="flex items-center gap-2 py-2 text-sm hover:bg-fill/40">
                    <Badge tone={c.channel === "whatsapp" ? "ok" : "accent"}>{c.channel === "whatsapp" ? <T>WA</T> : <T>IG</T>}</Badge>
                    <span className="flex-1 truncate">{name ?? c.participantName} <span className="text-muted">· {c.lastMessagePreview}</span></span>
                    {w !== null && <span className={isOverdue(c, threshold, now) ? "text-xs font-semibold text-bad" : "text-xs text-muted"}>{dur(w)}</span>}
                  </Link></li>;
                })}</ul>
              ) : <Empty><T>Todo respondido.</T></Empty>}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
