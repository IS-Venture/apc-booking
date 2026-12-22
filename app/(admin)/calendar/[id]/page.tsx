import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, gt, lt, ne, sql } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { appointments, artists, clients, services, timeOff, workingHours } from "@/db/schema";
import { PageHeader, Flash, Card, clsx } from "@/components/ui";
import { Icon } from "@/components/icons";
import { apptVars } from "@/lib/colors";
import { SubmitButton, CopyButton } from "@/components/client";
import { ApptFields } from "../appt-form";
import { updateAppt, requestDeposit } from "../actions";
import { StatusActions, CollectBalanceButton } from "./status-dialog";
import { appointmentTimeline, type TimelineEvent } from "@/lib/calendar";
import type { PaymentSnapshot } from "@/db/schema";
import { PaymentEditButton } from "./payment-edit";
import { scheduleWarnings } from "@/lib/availability/schedule-warnings";
import { appointmentBalance, paymentBadge } from "@/lib/payments/balance";
import { installmentsFor, payUrl } from "@/lib/payments/service";
import { money, centsToInput } from "@/lib/format";
import { localDate, localTime } from "@/lib/time";
import { appUrl } from "@/lib/actions";
import { chatsFor } from "@/lib/clients/chats";
import { ChatLinks } from "@/components/chat-links";
import { RecordPaymentForm } from "../../payments/record-form";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { pick } from "@/lib/i18n";
import { installmentLabel } from "@/lib/payments/labels";

export default async function ApptPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const staff = await requireStaff();
  const { tr, te, fd, fdt, dur, locale } = await getStaffI18n();
  const data = await asStaff(staff.id, async (tx) => {
    const [row] = await tx.select({ a: appointments, c: clients, s: services, artist: artists }).from(appointments)
      .leftJoin(clients, eq(clients.id, appointments.clientId)).leftJoin(services, eq(services.id, appointments.serviceId)).leftJoin(artists, eq(artists.id, appointments.artistId))
      .where(eq(appointments.id, id));
    if (!row) return null;
    return {
      row,
      inst: await installmentsFor(tx, "appointment", id),
      together: row.a.bookingGroupId ? await tx.select({ id: appointments.id, startsAt: appointments.startsAt, status: appointments.status, nameEs: services.nameEs, nameEn: services.nameEn, artist: artists.name }).from(appointments)
        .leftJoin(services, eq(services.id, appointments.serviceId)).leftJoin(artists, eq(artists.id, appointments.artistId))
        .where(and(eq(appointments.bookingGroupId, row.a.bookingGroupId), ne(appointments.id, id))).orderBy(asc(appointments.startsAt)) : [],
      chats: row.a.clientId && can(staff, "inbox") ? (await chatsFor(tx, [row.a.clientId]))[row.a.clientId] : undefined,
      artists: await tx.select().from(artists).orderBy(asc(artists.sort)),
      services: await tx.select().from(services).orderBy(asc(services.sort)),
      history: await appointmentTimeline(tx, row.a, { payments: can(staff, "payments.view") }),
      visits: row.a.clientId ? (await tx.select({ n: sql<number>`count(*)::int` }).from(appointments).where(eq(appointments.clientId, row.a.clientId)))[0].n : 0,
      hours: await tx.select().from(workingHours).where(eq(workingHours.artistId, row.a.artistId)),
      off: await tx.select().from(timeOff).where(and(eq(timeOff.artistId, row.a.artistId), lt(timeOff.startsAt, row.a.endsAt), gt(timeOff.endsAt, row.a.startsAt))),
    };
  });
  if (!data) notFound();
  const { row, inst } = data;
  const { a, c } = row;
  const canEdit = can(staff, "calendar.edit");
  const canCollect = can(staff, "payments.record");
  const { paidCents, dueCents } = appointmentBalance(a.priceCents, inst);
  const badge = paymentBadge({ status: a.status, priceCents: a.priceCents, bridal: !!a.bridalBookingId }, inst);
  // completing asks how the rest was paid, unless it is a wedding appointment or nothing is owed
  const askPayment = canCollect && !a.bridalBookingId && (a.priceCents === null || dueCents > 0);
  const manage = appUrl(`/manage/${a.manageToken}`);
  // staff may book outside the artist's hours; the page keeps saying so while it is still ahead
  const warnings = ["held", "confirmed"].includes(a.status) ? scheduleWarnings({
    date: localDate(a.startsAt), start: a.startsAt, end: a.endsAt, hours: data.hours,
    timeOff: data.off.map((o) => ({ start: o.startsAt, end: o.endsAt, label: o.reason || tr({ time_off: "Libre", training: "Capacitación", travel: "Viaje", block: "Bloqueo" }[o.kind] || o.kind) })),
  }) : [];
  const who = row.artist?.name ?? "";
  const service = (row.s ? pick(locale, row.s.nameEs, row.s.nameEn) : null) ?? tr(a.bridalBookingId ? "Boda" : "Cita");
  const minutes = Math.round((+a.endsAt - +a.startsAt) / 60000);
  const open = inst.filter((i) => i.status !== "paid" && i.status !== "void");
  const live = ["held", "confirmed"].includes(a.status);
  const startsIn = Math.round((+a.startsAt - +new Date()) / 60000);
  // nothing paid on an appointment coming up today: collect at the door or send the link
  const unpaidSoon = live && a.priceCents !== null && a.priceCents > 0 && paidCents === 0 && startsIn > -60 && startsIn < 24 * 60 && !a.bridalBookingId;
  const row2 = "flex items-baseline gap-4 border-b border-line px-4 py-2.5 text-[13px] last:border-0";
  const key = "w-28 shrink-0 text-muted";
  const ini = (n: string) => { const p = n.split(" ").filter(Boolean); return (p.length > 1 ? p[0][0] + p[1][0] : n.slice(0, 2)).toUpperCase(); };
  // the tile shows the time big and AM/PM small under it (English), so it never wraps
  const [tileTime, tilePeriod] = fdt(a.startsAt, "HH:mm").split(" ");
  const canFix = can(staff, "payments.record");
  const ret = `/calendar/${a.id}`;
  const dot: Record<TimelineEvent["type"], string> = { created: "bg-muted", rescheduled: "bg-info", requested: "bg-warn", payment: "bg-ok", payment_edited: "bg-accent", payment_deleted: "bg-bad" };
  const instName = (i: { kind: string; labelEs: string | null; ownerType: string } | null) => (i ? installmentLabel(i, locale) : tr("Pago"));
  const when = (d: Date) => fdt(d, "d MMM, HH:mm");
  const byWho = (who: string | null) => who ?? tr("Equipo");
  /** What a correction changed, field by field. */
  const diff = (b: PaymentSnapshot, x: PaymentSnapshot) => [
    b.amountCents !== x.amountCents && `${money(b.amountCents)} → ${money(x.amountCents)}`,
    b.method !== x.method && `${te("method", b.method)} → ${te("method", x.method)}`,
    localDate(new Date(b.receivedAt)) !== localDate(new Date(x.receivedAt)) && `${fd(new Date(b.receivedAt), "d MMM")} → ${fd(new Date(x.receivedAt), "d MMM")}`,
    (b.reference ?? "") !== (x.reference ?? "") && `${tr("Referencia")}: ${b.reference || "—"} → ${x.reference || "—"}`,
    (b.notes ?? "") !== (x.notes ?? "") && `${tr("Notas")}: ${b.notes || "—"} → ${x.notes || "—"}`,
  ].filter(Boolean).join(" · ");
  return (
    <>
      <PageHeader
        title={a.bridalBookingId ? "Boda" : "Cita"}
        subtitle={fd(a.startsAt, "EEEE d 'de' MMMM 'de' yyyy")}
        actions={<>
          <Link href={`/calendar?date=${localDate(a.startsAt)}`} className="btn btn-sm size-8 p-0!" aria-label={tr("← Calendario")} title={tr("← Calendario")}><Icon name="left" size={15} /></Link>
          {canEdit && live && <StatusActions id={a.id} status={a.status} only={["no_show", "cancelled"]} dueCents={a.priceCents === null ? null : dueCents} paidCents={paidCents} askPayment={askPayment} />}
        </>}
      />
      <Flash sp={sp} />
      <div className="card mb-5 flex flex-wrap items-center gap-4 overflow-hidden p-4 pl-5" style={{ boxShadow: `inset 4px 0 0 ${row.artist?.color ?? "#8e8e93"}` }}>
        <div data-testid="appt-tile" className="appt-c flex h-14 min-w-14 shrink-0 flex-col items-center justify-center rounded-xl px-1.5 leading-none shadow-none!" style={apptVars(row.artist?.color ?? "#8e8e93")}>
          <span className="text-[10px] font-semibold whitespace-nowrap uppercase">{fd(a.startsAt, "EEE d")}</span>
          <span className="mt-1 text-[17px] font-bold whitespace-nowrap tabular-nums">{tileTime}</span>
          {tilePeriod && <span className="mt-0.5 text-[9px] font-semibold uppercase">{tilePeriod}</span>}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-[20px] leading-tight font-bold tracking-tight">{c?.fullName ?? tr("sin cliente")} · {service}</h2>
          <div className="mt-0.5 text-[13px] text-muted">{fdt(a.startsAt, "HH:mm")} – {fdt(a.endsAt, "HH:mm")} · <T>con</T> {row.artist?.name} · {te("location", a.location)}{a.priceCents !== null ? ` · ${money(a.priceCents)}` : ""}</div>
        </div>
        {canEdit ? <StatusActions variant="seg" id={a.id} status={a.status} dueCents={a.priceCents === null ? null : dueCents} paidCents={paidCents} askPayment={askPayment} />
          : <span className="rounded-md bg-fill px-2 py-1 text-xs font-semibold">{te("appointmentStatus", a.status)}</span>}
      </div>
      {a.status === "held" && a.holdExpiresAt && <p className="-mt-3 mb-5 px-1 text-xs text-muted"><T>Apartada hasta</T> {fdt(a.holdExpiresAt)} <T>esperando el anticipo.</T></p>}

      {badge === "due" && can(staff, "payments.view") && (
        <div className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl bg-bad/10 px-4 py-3" role="alert">
          <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-bad text-white"><Icon name="dollar" size={14} stroke={2.4} /></span>
          <div className="min-w-0 flex-1 text-[13px] font-semibold">{tr("Servicio completado; falta cobrar {amount}.", { amount: money(dueCents) })}</div>
          {canCollect && <CollectBalanceButton id={a.id} dueCents={dueCents} paidCents={paidCents} />}
        </div>
      )}
      {unpaidSoon && badge !== "due" && can(staff, "payments.view") && (
        <div className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl bg-bad/10 px-4 py-3" role="status">
          <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-bad text-white"><Icon name="dollar" size={14} stroke={2.4} /></span>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-semibold">{startsIn > 0 ? tr("Empieza en {time} y no ha pagado nada: cobra {amount} al llegar.", { time: dur(startsIn), amount: money(a.priceCents) }) : tr("No ha pagado nada: cobra {amount}.", { amount: money(a.priceCents) })}</div>
            <div className="text-xs text-bad"><T>Cobra en el estudio o mándale el enlace de pago.</T></div>
          </div>
          {canCollect && open.length > 0 && <a href={`/calendar/${a.id}?cobrar=1#cobrar`} className="btn btn-sm bg-bad! text-white!"><T>Registrar pago</T></a>}
          {open[0] && <CopyButton text={payUrl(open[0].publicToken)} label="Copiar enlace de pago" className="btn-sm" />}
        </div>
      )}
      {warnings.length > 0 && (
        <div role="status" data-testid="schedule-warning" className="mb-5 rounded-2xl bg-warn/10 px-4 py-3 text-[13px]">
          {warnings.map((w, i) => <div key={i}>⚠ {w.kind === "day_off" ? tr("{name} no trabaja ese día.", { name: who }) : w.kind === "outside_hours" ? tr("Queda fuera del horario de {name}.", { name: who }) : tr("{name} tiene un bloqueo: {label}.", { name: who, label: w.label })}</div>)}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0 space-y-6">
          <Card title="Detalle" className="[&>div:last-child]:p-0!">
            <div className={row2}><span className={key}><T>Servicio</T></span><span>{service} · {tr("{n} min", { n: minutes })}</span></div>
            <div className={row2}><span className={key}><T>Artista</T></span><span className="appt-c rounded-[6px] px-1.5 py-0.5 text-xs font-semibold shadow-none!" style={apptVars(row.artist?.color ?? "#8e8e93")}>{row.artist?.name}</span></div>
            <div className={row2}><span className={key}><T>Lugar</T></span><span>{te("location", a.location)}{a.address ? ` · ${a.address}` : ""}</span></div>
            <div className={row2}><span className={key}><T>Precio</T></span><span>{money(a.priceCents)}</span></div>
            {data.together.length > 0 && (
              <div className={row2}><span className={key}><T>Reservado junto con</T></span>
                <span className="min-w-0 space-y-1">
                  {data.together.map((x) => (
                    <Link key={x.id} href={`/calendar/${x.id}`} className="link block">{pick(locale, x.nameEs, x.nameEn)} · {x.artist} · {localDate(x.startsAt) === localDate(a.startsAt) ? fdt(x.startsAt, "HH:mm") : fdt(x.startsAt, "d MMM, HH:mm")}{x.status === "cancelled" ? ` · ${te("appointmentStatus", x.status)}` : ""}</Link>
                  ))}
                  <span className="block text-xs text-muted"><T>Son citas aparte: si mueves o cancelas esta, las otras no cambian.</T></span>
                </span>
              </div>
            )}
            <div className={row2}><span className={key}><T>Notas</T></span><span className="min-w-0 whitespace-pre-wrap">{a.notes ? tr(a.notes) : "—"}</span></div>
          </Card>

          {canEdit && (
            <Card title="Editar o reprogramar">
              <form action={updateAppt} className="space-y-3">
                <input type="hidden" name="id" value={a.id} />
                <input type="hidden" name="clientId" value={a.clientId ?? ""} />
                <ApptFields showClient={false} artists={data.artists.filter((x) => x.active || x.id === a.artistId)} services={data.services.map((x) => ({ id: x.id, name: pick(locale, x.nameEs, x.nameEn), durationMin: x.durationMin }))}
                  values={{ artistId: a.artistId, serviceId: a.serviceId ?? "", date: localDate(a.startsAt), time: localTime(a.startsAt), durationMin: minutes, location: a.location, address: a.address ?? "", notes: a.notes ?? "", price: centsToInput(a.priceCents) }} />
                <label className="block"><span className="label"><T>Motivo del cambio de fecha (opcional)</T></span>
                  <input name="changeReason" maxLength={500} className="input" placeholder={tr("Se guarda en el historial si cambias la fecha, la hora o la artista")} />
                </label>
                {a.clientId && (
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" name="notifyClient" value="1" className="mt-0.5 accent-primary" />
                    <span><T>Avisar a la clienta del cambio</T><span className="block text-xs text-muted"><T>Sólo si cambia la fecha, la hora o la artista.</T></span></span>
                  </label>
                )}
                <div className="flex justify-end"><SubmitButton className="btn-primary"><T>Guardar cambios</T></SubmitButton></div>
              </form>
            </Card>
          )}

          <Card title="Historial" className="[&>div:last-child]:p-0!">
            <ol data-testid="appt-history">
              {data.history.map((h, n) => (
                <li key={n} className="flex items-start gap-3 border-b border-line px-4 py-2.5 text-[13px] last:border-0">
                  <span className={clsx("mt-1.5 size-2 shrink-0 rounded-full", h.type === "rescheduled" && h.change.source === "client" ? "bg-[#ff9500]" : dot[h.type])} />
                  <div className="min-w-0 flex-1">
                    {h.type === "created" && <>
                      <div><span className="font-semibold"><T>Cita creada</T></span> · {when(h.at)} · {h.source === "online" ? tr("La clienta, en línea") : byWho(h.who)}</div>
                    </>}
                    {h.type === "rescheduled" && <>
                      <div><span className="font-semibold"><T>Reprogramada</T></span> · {when(h.at)} · {h.change.source === "client" ? tr("La clienta, desde su enlace") : byWho(h.change.who)}</div>
                      <div className="text-xs text-muted">{fdt(h.change.oldStartsAt, "EEE d MMM HH:mm")} → {fdt(h.change.newStartsAt, "EEE d MMM HH:mm")}{h.change.oldArtistId !== h.change.newArtistId ? ` · ${tr("Artista: {from} → {to}", { from: h.change.oldArtist ?? "—", to: h.change.newArtist ?? "—" })}` : ""}{h.change.reason ? ` · “${h.change.reason}”` : ""} · {te("appointmentChangeSource", h.change.source)}</div>
                    </>}
                    {h.type === "requested" && <>
                      <div><span className="font-semibold">{tr("{label} pedido", { label: instName(h.installment) })}</span> · {money(h.installment.amountCents, h.installment.currency)} · {when(h.at)}</div>
                      <div className="text-xs text-muted">{tr("Vence {date}", { date: fd(h.installment.dueDate, "d MMM") })} · {te("installmentStatus", h.installment.status)}</div>
                    </>}
                    {h.type === "payment" && <>
                      <div><span className="font-semibold">{tr("Pago recibido: {amount}", { amount: money(h.amountCents, h.currency) })}</span> · {instName(h.installment)}{h.edited && <span className="ml-1.5 rounded-[5px] bg-accent/12 px-1.5 py-px text-[11px] font-semibold text-accent"><T>corregido</T></span>}</div>
                      <div className="text-xs text-muted">{te("method", h.method)} · {h.stripe ? fdt(h.receivedAt, "d MMM, HH:mm") : fd(h.receivedAt, "d MMM")} · {h.stripe ? "Stripe" : tr("registró {name}", { name: byWho(h.who) })}{h.reference ? ` · ${tr("Ref.")} ${h.reference}` : ""}{h.notes ? ` · “${h.notes}”` : ""}</div>
                    </>}
                    {h.type === "payment_edited" && h.after && <>
                      <div><span className="font-semibold"><T>Pago corregido</T></span> · {when(h.at)} · {byWho(h.who)}</div>
                      <div className="text-xs text-muted">{instName(h.installment)} · {diff(h.before, h.after)}{h.reason ? ` · “${h.reason}”` : ""}</div>
                    </>}
                    {h.type === "payment_deleted" && <>
                      <div><span className="font-semibold text-bad">{tr("Pago borrado: {amount}", { amount: money(h.before.amountCents, h.before.currency) })}</span> · {when(h.at)} · {byWho(h.who)}</div>
                      <div className="text-xs text-muted">{instName(h.installment)} · {te("method", h.before.method)} · {fd(new Date(h.before.receivedAt), "d MMM")}{h.reason ? ` · “${h.reason}”` : ""}</div>
                    </>}
                  </div>
                  {h.type === "payment" && !h.stripe && canFix && (
                    <PaymentEditButton ret={ret} payment={{ id: h.id, amountCents: h.amountCents, method: h.method, receivedOn: localDate(h.receivedAt), reference: h.reference, notes: h.notes, label: instName(h.installment) }} />
                  )}
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="Clienta" className="[&>div:last-child]:p-0!">
            {c ? (
              <>
                {can(staff, "clients") ? (
                  <Link href={`/clients/${c.id}`} className={clsx(row2, "items-center hover:bg-fill/40")}>
                    <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-[#ff9500]/15 text-xs font-semibold text-[#b25000] dark:text-[#ffb340]">{ini(c.fullName)}</span>
                    <span className="min-w-0 flex-1"><span className="block font-semibold">{c.fullName}</span><span className="block text-xs text-muted">{data.visits === 1 ? tr("1 cita") : tr("{n} citas", { n: data.visits })} · {tr("clienta desde {year}", { year: fd(c.createdAt, "yyyy") })}</span></span>
                    <span className="text-muted/60"><Icon name="right" size={14} /></span>
                  </Link>
                ) : <div className={row2}><span className="font-semibold">{c.fullName}</span></div>}
                <div className={row2}><span className="w-20 shrink-0 text-muted"><T>Teléfono</T></span><span>{c.phoneE164 ?? "—"}</span></div>
                <div className={row2}><span className="w-20 shrink-0 text-muted">Instagram</span><span>{c.instagramHandle ? `@${c.instagramHandle}` : "—"}</span></div>
                {c.email && <div className={row2}><span className="w-20 shrink-0 text-muted"><T>Correo</T></span><span className="min-w-0 truncate">{c.email}</span></div>}
                {c.notes && <div className={row2}><span className="w-20 shrink-0 text-muted"><T>Notas</T></span><span className="min-w-0 whitespace-pre-wrap">{c.notes}</span></div>}
              </>
            ) : <p className="px-4 py-3 text-sm text-muted"><T>Sin clienta vinculada.</T></p>}
          </Card>
          {c && <div className="-mt-4 flex flex-wrap gap-2"><ChatLinks phone={c.phoneE164} instagram={c.instagramHandle} chats={data.chats} inbox={can(staff, "inbox")} /></div>}

          {can(staff, "payments.view") && (
            <Card title="Pagos" id="cobrar" className={sp.cobrar ? "[&>div:last-child]:ring-2 [&>div:last-child]:ring-primary" : undefined}>
              <div className="flex items-baseline justify-between text-[13px]"><span className="text-muted"><T>Pagado</T></span>
                <span className="font-semibold tabular-nums">{a.priceCents !== null && !a.bridalBookingId ? tr("{paid} de {total}", { paid: money(paidCents), total: money(a.priceCents) }) : money(a.priceCents)}</span></div>
              {a.priceCents ? <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-fill"><div className="h-full rounded-full bg-ok" style={{ width: `${Math.min(100, Math.round((paidCents / a.priceCents) * 100))}%` }} /></div> : null}
              {inst.filter((i) => i.status !== "void" || i.paidCents > 0).length > 0 && (
                <ul className="mt-3 divide-y divide-line border-t border-line">
                  {inst.filter((i) => i.status !== "void" || i.paidCents > 0).map((i) => (
                    <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[13px]">
                      <span className="min-w-0 flex-1">{installmentLabel(i, locale)} <span className="text-muted">· {money(i.paidCents)} <T>de</T> {money(i.amountCents)}</span></span>
                      <span className={clsx("rounded-[5px] px-1.5 py-px text-[11px] font-semibold", i.status === "paid" ? "bg-ok/12 text-ok" : i.status === "overdue" ? "bg-bad/12 text-bad" : "bg-warn/12 text-warn")}>{te("installmentStatus", i.status)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {canEdit && a.status !== "completed" && !inst.some((i) => i.kind === "deposit") && (
                <form action={requestDeposit} className="mt-3 flex gap-2">
                  <input type="hidden" name="id" value={a.id} />
                  <input name="amount" placeholder={tr("Monto (opcional)")} className="input" />
                  <SubmitButton><T>Pedir anticipo</T></SubmitButton>
                </form>
              )}
              {can(staff, "payments.record") && inst.length > 0 && (
                <div className="mt-4"><RecordPaymentForm installments={open.map((i) => ({ id: i.id, label: `${installmentLabel(i, locale)} (${money(i.amountCents - i.paidCents)})` }))} ret={`/calendar/${a.id}`} open={!!sp.cobrar} /></div>
              )}
            </Card>
          )}

          <Card title="Enlaces para la clienta" className="[&>div:last-child]:p-0!">
            <div className={clsx(row2, "items-center")}><span className="text-accent"><Icon name="calendar" size={14} /></span><span className="min-w-0 flex-1"><T>Cambiar o cancelar su cita</T></span><CopyButton text={manage} label="Copiar enlace" className="btn-sm" /></div>
            {open.map((i) => (
              <div key={i.id} className={clsx(row2, "items-center")}><span className="text-accent"><Icon name="dollar" size={14} /></span><span className="min-w-0 flex-1">{installmentLabel(i, locale)} · {money(i.amountCents - i.paidCents)}</span><CopyButton text={payUrl(i.publicToken)} label="Copiar enlace" className="btn-sm" /></div>
            ))}
          </Card>
        </div>
      </div>
    </>
  );
}
