import Link from "next/link";
import { and, asc, count, eq, gt, gte, inArray, isNull, lte, ne, or } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { appointments, artists, bridalInquiries, clients, conversations, paymentInstallments, payments, quotes, services, tasks } from "@/db/schema";
import { sum } from "drizzle-orm";
import { PageHeader, Card, Empty, Stat, Flash, clsx } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { doneTask } from "./actions";
import { NoticeList } from "./notices";
import { pendingNotices } from "@/lib/notifications/notices";
import { paymentBadges, paymentStates, serviceNameIn } from "@/lib/calendar";
import { getSettings } from "@/lib/settings";
import { dayBounds, todayLocal, addDays, zonedDateTime, timeToMinutes, minutesToTime, localTime } from "@/lib/time";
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
    const appts = await tx.select({ a: appointments, c: clients.fullName, phone: clients.phoneE164, ig: clients.instagramHandle, s: serviceNameIn(locale), artist: artists.name, color: artists.color }).from(appointments)
      .leftJoin(clients, eq(clients.id, appointments.clientId)).leftJoin(services, eq(services.id, appointments.serviceId)).innerJoin(artists, eq(artists.id, appointments.artistId))
      .where(and(gte(appointments.startsAt, start), lte(appointments.startsAt, end), ne(appointments.status, "cancelled")))
      .orderBy(asc(appointments.startsAt));
    const todays = appts;
    // tomorrow's social appointments that still have no deposit
    const tb = dayBounds(addDays(today, 1));
    const tomorrow = await tx.select({ a: appointments, c: clients.fullName, s: serviceNameIn(locale) }).from(appointments)
      .leftJoin(clients, eq(clients.id, appointments.clientId)).leftJoin(services, eq(services.id, appointments.serviceId))
      .where(and(gte(appointments.startsAt, tb.start), lte(appointments.startsAt, tb.end), inArray(appointments.status, ["held", "confirmed"]), isNull(appointments.bridalBookingId)))
      .orderBy(asc(appointments.startsAt));
    const tBadges = await paymentBadges(tx, tomorrow.map(({ a }) => a));
    // services done in the last 60 days whose price was not fully collected
    const done = can(staff, "payments.view") ? await tx.select({ a: appointments, c: clients.fullName, s: serviceNameIn(locale) }).from(appointments)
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
      artists: await tx.select({ id: artists.id, name: artists.name, color: artists.color }).from(artists).where(eq(artists.active, true)).orderBy(asc(artists.sort), asc(artists.name)),
      due: can(staff, "payments.view") ? await tx.select({ i: paymentInstallments, name: clients.fullName }).from(paymentInstallments).leftJoin(clients, eq(clients.id, paymentInstallments.clientId))
        .where(and(inArray(paymentInstallments.status, ["open", "partially_paid", "overdue"]), lte(paymentInstallments.dueDate, addDays(today, 7)), eq(paymentInstallments.ownerType, "bridal_booking"))).orderBy(asc(paymentInstallments.dueDate)).limit(10) : [],
    };
  });
  const threshold = d.s["inbox.reply_threshold_min"];
  const now = new Date();
  const lateChats = d.inbox.filter(({ c }) => isOverdue(c, threshold, now));
  const sep = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");

  // everything that needs a person, in one list grouped by when (lib/today.ts)
  const todos: TodoItem[] = [
    ...lateChats.map(({ c, name }): TodoItem => ({
      key: `chat-${c.id}`, kind: "chat", urgent: true, at: c.lastInboundAt, href: `/inbox/${c.id}`,
      title: tr("{name} espera respuesta", { name: name ?? c.participantName ?? "—" }), detail: sep(c.channel === "whatsapp" ? "WhatsApp" : "Instagram", c.lastMessagePreview ? `“${c.lastMessagePreview}”` : null),
      tag: { label: tr("hace {time}", { time: dur(waitingMinutes(c, now) ?? 0) }), tone: "bad" }, action: tr("Responder"),
    })),
    ...d.unpaidDone.map(({ a, c, s }): TodoItem => ({
      key: `due-${a.id}`, kind: "payment", urgent: true, at: a.startsAt, href: `/calendar/${a.id}?cobrar=1#cobrar`,
      title: c ?? "—", detail: sep(tr("Completada, falta pago"), fdt(a.startsAt, "EEE d MMM HH:mm"), s),
      tag: { label: tr("Falta pago"), tone: "bad" }, action: tr("Registrar pago"),
    })),
    ...d.due.map(({ i, name }): TodoItem => ({
      key: `inst-${i.id}`, kind: "payment", urgent: i.status === "overdue", at: zonedDateTime(i.dueDate, "12:00"), href: i.status === "overdue" ? "/payments?tab=overdue" : "/payments",
      title: name ?? "—", detail: sep(installmentLabel(i, locale), money(i.amountCents - i.paidCents), i.status === "overdue" ? null : fd(i.dueDate, "EEE d MMM")),
      tag: i.status === "overdue" ? { label: tr("Vencido"), tone: "bad" } : undefined, action: tr("Ver pago"),
    })),
    ...d.noDeposit.map(({ a, c, s }): TodoItem => ({
      key: `dep-${a.id}`, kind: "deposit", urgent: false, at: a.startsAt, href: `/calendar/${a.id}`,
      title: tr("{name}, {time}, sin anticipo", { name: c ?? "—", time: fdt(a.startsAt, "HH:mm") }), detail: sep(s, tr("se libera si no paga")),
      tag: { label: tr("Mañana"), tone: "warn" }, action: tr("Abrir cita"),
    })),
    ...d.brides.map(({ i, name }): TodoItem => ({
      key: `bride-${i.id}`, kind: "bride", urgent: false, at: i.nextActionAt, href: `/brides/${i.id}`,
      title: name, detail: sep(i.nextAction ? tr(i.nextAction) : te("stage", i.stage), tr("Boda {date}", { date: fd(i.weddingDate, "d MMM yyyy") })),
      tag: { label: tr("Novia"), tone: "novia" }, action: i.stage === "new_inquiry" ? tr("Cotizar") : tr("Abrir"),
    })),
    ...(d.draftQuotes > 0 ? [{ key: "drafts", kind: "review", urgent: false, at: null, href: "/brides", title: `${d.draftQuotes} ${tr("cotización(es) en borrador por revisar y enviar")}`, action: tr("Revisar") } satisfies TodoItem] : []),
    ...(d.unmatched > 0 ? [{ key: "unmatched", kind: "review", urgent: false, at: null, href: "/payments?tab=unmatched", title: `${d.unmatched} ${tr("pago(s) sin asignar a una clienta")}`, action: tr("Revisar") } satisfies TodoItem] : []),
  ];
  const groups = groupTodos(todos, now);
  const next = nextAppointment(d.todays.map((x) => ({ ...x, startsAt: x.a.startsAt, endsAt: x.a.endsAt, status: x.a.status })), now);
  const GROUP_LABEL: Record<TodoGroup, string> = { now: "Ahora", today: "Hoy", tomorrow: "Mañana", later: "Próximos días" };
  const GROUP_TEXT: Record<TodoGroup, string> = { now: "text-bad", today: "text-warn", tomorrow: "text-muted", later: "text-muted" };
  const KIND: Record<TodoKind, { icon: IconName; cls: string }> = {
    chat: { icon: "inbox", cls: "bg-info" }, payment: { icon: "dollar", cls: "bg-ok" }, bride: { icon: "heart", cls: "bg-novia" },
    task: { icon: "check", cls: "bg-muted" }, review: { icon: "excl", cls: "bg-warn" }, deposit: { icon: "clock", cls: "bg-warn" },
  };
  const TAG = { bad: "bg-bad/10 text-bad", warn: "bg-warn/10 text-warn", novia: "bg-novia/10 text-novia", muted: "bg-fill text-muted" } as const;

  // the tiles
  const lateCount = groups.now.filter((x) => x.kind === "chat").length;
  const moneyCount = groups.now.length - lateCount;
  const oldest = d.inbox.length ? waitingMinutes(d.inbox[0].c, now) : null;
  const weddings = new Set(d.todays.filter((x) => x.a.bridalBookingId).map((x) => x.a.bridalBookingId)).size;
  const held = d.todays.filter((x) => x.a.status === "held").length;
  const expected = d.collected !== null ? d.collected + d.todays.reduce((n, x) => n + (d.pay[x.a.id]?.dueCents ?? 0), 0) : 0;

  // "Hoy en el estudio": one bar per appointment on a line per artist
  const dayStart = timeToMinutes(d.s["calendar.day_start"]);
  const dayEnd = Math.max(dayStart + 60, timeToMinutes(d.s["calendar.day_end"]));
  const span = dayEnd - dayStart;
  const pct = (m: number) => `${(Math.min(Math.max(m - dayStart, 0), span) / span) * 100}%`;
  const minOf = (t: Date) => timeToMinutes(localTime(t));
  const nowMin = minOf(now);
  const ticks = Array.from({ length: Math.floor(span / 120) + 1 }, (_, k) => dayStart + k * 120);
  const lines = d.artists.filter((a) => d.todays.some((x) => x.a.artistId === a.id) || d.artists.length <= 10);
  const firstName = (n: string | null) => (n ?? "—").split(" ")[0];

  return (
    <>
      <PageHeader
        title="Hoy"
        subtitle={`${fd(today, "EEEE d 'de' MMMM")} · ${fdt(now, "HH:mm")}`}
        actions={
          <>
            <button type="button" data-search-open className="hidden h-[30px] min-w-52 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-fill px-2.5 text-[13px] text-muted hover:text-ink xl:flex"><Icon name="search" size={14} /><T>Buscar clienta o cita</T></button>
            {can(staff, "payments.record") && <Link href="/payments?tab=unmatched#registrar" className="btn"><T>Registrar pago</T></Link>}
            {can(staff, "calendar.edit") && <Link href="/calendar/new" className="btn btn-primary"><Icon name="plus" size={14} stroke={2.4} /><T>Nueva cita</T></Link>}
          </>
        }
      />
      <Flash sp={sp} />
      <div className="mb-5 grid grid-cols-2 gap-3.5 sm:grid-cols-4">
        <Stat label="Urgente" icon="excl" tone="bad" href="#urgente" value={groups.now.length}
          hint={groups.now.length ? sep(lateCount ? tr("{n} mensajes atrasados", { n: lateCount }) : null, moneyCount ? tr("{n} por cobrar", { n: moneyCount }) : null) : "Nada atrasado"} />
        {can(staff, "inbox")
          ? <Stat label="Por responder" icon="inbox" tone="info" href="/inbox" value={d.inbox.length} hint={oldest !== null ? tr("la más vieja hace {time}", { time: dur(oldest) }) : "Todo respondido."} />
          : <Stat label="Pendientes" icon="check" value={d.tasks.length} />}
        <Stat label="Citas hoy" icon="calendar" href="/calendar" value={d.todays.length}
          hint={sep(weddings ? tr("{n} bodas", { n: weddings }) : null, held ? tr("{n} apartadas", { n: held }) : null) || (next ? tr("Siguiente {time} · {name}", { time: fdt(next.appt.a.startsAt, "HH:mm"), name: next.appt.c ?? "—" }) : undefined)} />
        {d.collected !== null
          ? <Stat label="Cobrado hoy" icon="dollar" tone="ok" href="/payments?tab=received" value={money(d.collected)} hint={expected > d.collected ? tr("de {amount} esperados hoy", { amount: money(expected) }) : undefined} />
          : <Stat label="Novias con acción" icon="heart" tone="novia" value={d.brides.length} />}
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          <Card id="urgente" title={<>{tr("Para hacer")} <span className="font-normal text-muted">{todos.length}</span></>} actions={<span className="text-xs text-muted"><T>Lo más urgente arriba</T></span>}>
            {todos.length === 0 ? <Empty><T>Nada pendiente.</T></Empty> : (
              <div className="-m-4">
                {TODO_GROUPS.filter((g) => groups[g].length).map((g, gi) => (
                  <section key={g} data-testid={`todo-${g}`} className={clsx(gi > 0 && "border-t border-line")}>
                    <h3 className={clsx("flex items-center gap-1.5 px-3.5 pt-2.5 pb-0.5 text-xs font-bold", GROUP_TEXT[g])}>
                      <T>{GROUP_LABEL[g]}</T><span className="font-medium text-muted tabular-nums">{groups[g].length}</span>
                    </h3>
                    <ul className="[&>li+li]:border-t [&>li+li]:border-line">
                      {groups[g].map((x) => {
                        const k = KIND[x.kind];
                        return (
                          <li key={x.key} className="ml-14 flex items-center gap-3 py-2.5 pr-3.5 [&:first-child]:border-0">
                            <span className={clsx("ico -ml-11 size-[30px]", x.kind === "payment" && x.urgent ? "bg-ok" : k.cls)}><Icon name={k.icon} size={15} stroke={2.4} /></span>
                            {x.href ? <Link href={x.href} className="min-w-0 flex-1 hover:opacity-80"><b className="block truncate font-semibold">{x.title}</b>{x.detail && <span className="block truncate text-xs text-muted">{x.detail}</span>}</Link>
                              : <span className="min-w-0 flex-1"><b className="block truncate font-semibold">{x.title}</b>{x.detail && <span className="block truncate text-xs text-muted">{x.detail}</span>}</span>}
                            {x.tag && <span className={clsx("shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap", TAG[x.tag.tone])}>{x.tag.label}</span>}
                            {!x.tag && x.at && g !== "now" && <span className="shrink-0 text-xs text-muted tabular-nums">{g === "today" ? fdt(x.at, "HH:mm") : fdt(x.at, "EEE d MMM")}</span>}
                            {x.action && x.href && <Link href={x.href} className={clsx("btn min-w-[118px] shrink-0 max-sm:hidden", g === "now" && "btn-primary")}>{x.action}</Link>}
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </Card>
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          {next && (
            <section className="min-w-0">
              <h2 className="mb-2 px-1 text-[13px] font-semibold"><T>{next.inProgress ? "En curso" : "Siguiente cita"}</T></h2>
              <Link href={`/calendar/${next.appt.a.id}`} className="appt-c block rounded-[18px] px-4 py-3.5" style={apptVars(next.appt.color)} data-status={next.appt.a.status} data-pay={d.pay[next.appt.a.id]?.badge} data-testid="next-appt">
                <div className="flex items-center gap-2">
                  <b className="tabular-nums">{fdt(next.appt.a.startsAt, "HH:mm")} – {fdt(next.appt.a.endsAt, "HH:mm")}</b>
                  <span className="rounded-full bg-surface/75 px-2 py-0.5 text-[11px] font-semibold">{next.inProgress ? tr("termina en {time}", { time: dur(next.minutes) }) : tr("en {time}", { time: dur(next.minutes) })}</span>
                  {(d.pay[next.appt.a.id]?.dueCents ?? 0) > 0 && <span className="ml-auto rounded-full bg-bad px-2 py-0.5 text-[11px] font-semibold text-white">{te("paymentBadge", d.pay[next.appt.a.id].badge === "deposit" ? "deposit" : "due")}</span>}
                </div>
                <div className="mt-1.5 text-xl font-bold tracking-tight text-ink">{next.appt.c ?? "—"}</div>
                <div>{sep(next.appt.a.bridalBookingId ? tr("Boda") : next.appt.s, tr("con {name}", { name: next.appt.artist }), next.appt.a.location === "on_site" ? tr("a domicilio") : tr("en el estudio"))}</div>
              </Link>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {(d.pay[next.appt.a.id]?.dueCents ?? 0) > 0 && can(staff, "payments.record") && (
                  <Link href={`/calendar/${next.appt.a.id}?cobrar=1#cobrar`} className="btn btn-sm btn-primary">{tr("Cobrar {amount}", { amount: money(d.pay[next.appt.a.id].dueCents) })}</Link>
                )}
                {(next.appt.phone || next.appt.ig) && <ChatLinks phone={next.appt.phone} instagram={next.appt.ig} inbox={false} />}
              </div>
            </section>
          )}
          <Card title={<>{tr("Pendientes")} <span className="font-normal text-muted">{d.tasks.length}</span></>}>
            {d.tasks.length === 0 ? <Empty><T>Nada pendiente.</T></Empty> : (
              <ul className="-m-4 [&>li+li]:border-t [&>li+li]:border-line" data-testid="tasks">
                {d.tasks.map((x) => (
                  <li key={x.id} className="ml-11 flex items-center gap-3 py-2.5 pr-3.5 first:border-0">
                    <form action={doneTask} className="-ml-8 flex">
                      <input type="hidden" name="id" value={x.id} />
                      <SubmitButton className="btn-ghost size-[18px] rounded-full! p-0! shadow-[inset_0_0_0_1.5px_#c7c7cc]! hover:bg-ok/15!" pendingText="·"><span className="sr-only"><T>Listo</T></span></SubmitButton>
                    </form>
                    {x.link ? <Link href={x.link} className="min-w-0 flex-1 hover:opacity-80">{tr(x.title)}</Link> : <span className="min-w-0 flex-1">{tr(x.title)}</span>}
                    {x.dueAt && <span className={clsx("shrink-0 text-xs", +x.dueAt <= +now ? "text-bad" : "text-muted")}>{+x.dueAt <= +end ? tr("Hoy") : fdt(x.dueAt, "EEE d MMM")}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <section className="card mt-5 rounded-[18px]! px-[18px] py-4" data-testid="today-timeline">
        <div className="mb-3 flex items-center gap-2 px-1">
          <h2 className="text-[13px] font-semibold"><T>Hoy en el estudio</T></h2>
          <span className="text-[13px] text-muted">{sep(tr("{n} citas", { n: d.todays.length }), weddings ? tr("{n} bodas", { n: weddings }) : null)}</span>
          <Link href="/calendar" className="ml-auto text-[13px] text-accent"><T>Abrir Calendario</T></Link>
        </div>
        {d.todays.length === 0 && lines.length === 0 ? <Empty><T>Sin citas hoy.</T></Empty> : (
          <div className="overflow-x-auto">
            <div className="relative grid min-w-[640px] grid-cols-[110px_minmax(0,1fr)] gap-x-2.5 gap-y-1.5">
              <div />
              <div className="relative h-4 text-[11px] text-muted">
                {ticks.map((t) => <span key={t} className={clsx("absolute", t + 60 > dayEnd ? "-translate-x-full" : "-translate-x-1/2")} style={{ left: pct(t) }}>{minutesToTime(t).replace(/^0/, "")}</span>)}
              </div>
              {lines.map((a) => (
                <div key={a.id} className="contents">
                  <div className="flex min-w-0 items-center gap-2 font-medium"><span className="size-2.5 shrink-0 rounded-full" style={{ background: a.color }} /><span className="truncate">{a.name}</span></div>
                  <div className="relative h-[34px] rounded-[7px] bg-fill/50">
                    {nowMin > dayStart && nowMin < dayEnd && <div className="pointer-events-none absolute -top-0.5 -bottom-0.5 z-10 border-l-2 border-bad" style={{ left: pct(nowMin) }} />}
                    {d.todays.filter((x) => x.a.artistId === a.id).map(({ a: x, c }) => {
                      const b = d.pay[x.id]?.badge;
                      const s0 = minOf(x.startsAt);
                      const e0 = Math.max(s0 + 15, minOf(x.endsAt));
                      return (
                        <Link key={x.id} href={`/calendar/${x.id}`} title={`${fdt(x.startsAt, "HH:mm")} ${c ?? ""}`}
                          className="appt-c absolute top-[3px] bottom-[3px] flex items-center overflow-hidden rounded-md pr-1.5 pl-2 text-[11.5px] font-semibold whitespace-nowrap"
                          style={{ ...apptVars(a.color), left: pct(s0), width: `calc(${pct(e0)} - ${pct(s0)} - 3px)` }}
                          data-status={x.status} data-pay={b}>
                          <span className="truncate">{x.bridalBookingId ? `${tr("Boda")} · ` : ""}{firstName(c)}{x.status === "completed" && b !== "due" ? " ✓" : ""}{b === "due" ? " · $" : ""}</span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        {can(staff, "inbox") && (
          <Card title={<span className="flex items-center gap-2"><T>Inbox</T>{d.inbox.length > 0 && <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-bad px-1.5 text-[11px] font-semibold text-white">{d.inbox.length}</span>}</span>} actions={<Link className="text-accent" href="/inbox"><T>Ver todo</T></Link>}>
            {d.inbox.length ? (
              <ul className="-m-4 [&>li+li]:border-t [&>li+li]:border-line">{d.inbox.map(({ c, name }) => {
                const w = waitingMinutes(c, now);
                const who = name ?? c.participantName ?? "—";
                return <li key={c.id} className="ml-[70px]"><Link href={`/inbox/${c.id}`} className="-ml-[58px] flex items-center gap-3 py-2.5 pr-3.5 hover:opacity-80">
                  <span className={clsx("size-2 shrink-0 rounded-full", isOverdue(c, threshold, now) ? "bg-info" : "")} />
                  <span className={clsx("inline-flex size-[30px] shrink-0 items-center justify-center rounded-full text-[10px] font-semibold", c.channel === "whatsapp" ? "bg-ok/15 text-ok" : "bg-[#E1306C]/12 text-[#c1124f]")}>{who.replace(/[^\p{L} ]/gu, "").split(" ").filter(Boolean).map((p) => p[0]).slice(0, 2).join("").toUpperCase() || (c.channel === "whatsapp" ? "WA" : "IG")}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex gap-1.5"><b className="flex-1 truncate font-semibold">{who}</b>{w !== null && <span className={clsx("text-xs", isOverdue(c, threshold, now) ? "font-semibold text-bad" : "text-muted")}>{dur(w)}</span>}</span>
                    <span className="block truncate text-xs text-muted">{sep(c.channel === "whatsapp" ? "WhatsApp" : "Instagram", c.lastMessagePreview)}</span>
                  </span>
                </Link></li>;
              })}</ul>
            ) : <Empty><T>Todo respondido.</T></Empty>}
          </Card>
        )}
        {can(staff, "brides") && (
          <Card title="Novias que piden algo" actions={<Link className="text-accent" href="/brides"><T>Abrir tablero</T></Link>}>
            {d.brides.length ? (
              <ul className="-m-4 [&>li+li]:border-t [&>li+li]:border-line">{d.brides.map(({ i, name }) => {
                const late = i.stage === "new_inquiry" || (i.nextActionAt && +i.nextActionAt <= +end);
                return <li key={i.id} className="ml-3.5"><Link href={`/brides/${i.id}`} className="-ml-3.5 flex items-center gap-3 px-3.5 py-2.5 hover:opacity-80">
                  <b className="min-w-0 flex-1 truncate font-semibold">{name}</b>
                  <span className="text-xs text-muted">{fd(i.weddingDate, "d MMM yyyy")}</span>
                  <span className={clsx("rounded-md px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap", late && i.stage === "new_inquiry" ? TAG.bad : TAG.warn)}>{i.nextAction ? tr(i.nextAction) : te("stage", i.stage)}</span>
                </Link></li>;
              })}</ul>
            ) : <Empty><T>Nada pendiente.</T></Empty>}
          </Card>
        )}
      </div>
      {d.notices.length > 0 && (
        <div className="mt-5">
          <Card title="Avisos por enviar">
            <p className="mb-1 text-xs text-muted"><T>WhatsApp e Instagram no dejan enviar desde la app si la clienta no escribió en las últimas 24 horas. Ábrelos en el teléfono con el texto listo y márcalos como enviados.</T></p>
            <NoticeList items={d.notices} canSend={can(staff, "inbox.reply")} ret="/today" fdt={(x) => fdt(x)} tr={tr} />
          </Card>
        </div>
      )}
    </>
  );
}
