import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, gt, lt } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { appointments, artists, clients, services, timeOff, workingHours } from "@/db/schema";
import { PageHeader, Flash, Card, Badge, Dl } from "@/components/ui";
import { SubmitButton, CopyButton } from "@/components/client";
import { ApptFields } from "../appt-form";
import { updateAppt, requestDeposit } from "../actions";
import { StatusActions, CollectBalanceButton } from "./status-dialog";
import { appointmentHistory } from "@/lib/calendar";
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
  const { tr, te, fdt, locale } = await getStaffI18n();
  const data = await asStaff(staff.id, async (tx) => {
    const [row] = await tx.select({ a: appointments, c: clients, s: services, artist: artists }).from(appointments)
      .leftJoin(clients, eq(clients.id, appointments.clientId)).leftJoin(services, eq(services.id, appointments.serviceId)).leftJoin(artists, eq(artists.id, appointments.artistId))
      .where(eq(appointments.id, id));
    if (!row) return null;
    return {
      row,
      inst: await installmentsFor(tx, "appointment", id),
      chats: row.a.clientId && can(staff, "inbox") ? (await chatsFor(tx, [row.a.clientId]))[row.a.clientId] : undefined,
      artists: await tx.select().from(artists).orderBy(asc(artists.sort)),
      services: await tx.select().from(services).orderBy(asc(services.sort)),
      history: await appointmentHistory(tx, id),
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
  const statusTone = { held: "warn", confirmed: "ok", completed: "neutral", no_show: "bad", cancelled: "bad" } as const;
  const manage = appUrl(`/manage/${a.manageToken}`);
  // staff may book outside the artist's hours; the page keeps saying so while it is still ahead
  const warnings = ["held", "confirmed"].includes(a.status) ? scheduleWarnings({
    date: localDate(a.startsAt), start: a.startsAt, end: a.endsAt, hours: data.hours,
    timeOff: data.off.map((o) => ({ start: o.startsAt, end: o.endsAt, label: o.reason || tr({ time_off: "Libre", training: "Capacitación", travel: "Viaje", block: "Bloqueo" }[o.kind] || o.kind) })),
  }) : [];
  const who = row.artist?.name ?? "";
  return (
    <>
      <PageHeader
        title={`${(row.s ? pick(locale, row.s.nameEs, row.s.nameEn) : null) ?? tr(a.bridalBookingId ? "Boda" : "Cita")} · ${c?.fullName ?? tr("sin cliente")}`}
        subtitle={<span className="flex items-center gap-2">{fdt(a.startsAt, "EEEE d MMM yyyy, HH:mm")} – {fdt(a.endsAt, "HH:mm")} <T>con</T> {row.artist?.name} <Badge tone={statusTone[a.status]}>{te("appointmentStatus", a.status)}</Badge>{badge === "due" && <Badge tone="bad">{te("paymentBadge", "due")}</Badge>}</span>}
        actions={<>{c && <ChatLinks phone={c.phoneE164} instagram={c.instagramHandle} chats={data.chats} inbox={can(staff, "inbox")} />}<Link href={`/calendar?date=${localDate(a.startsAt)}`} className="btn"><T>← Calendario</T></Link></>}
      />
      <Flash sp={sp} />
      {warnings.length > 0 && (
        <div role="status" data-testid="schedule-warning" className="mb-4 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
          {warnings.map((w, i) => <div key={i}>⚠ {w.kind === "day_off" ? tr("{name} no trabaja ese día.", { name: who }) : w.kind === "outside_hours" ? tr("Queda fuera del horario de {name}.", { name: who }) : tr("{name} tiene un bloqueo: {label}.", { name: who, label: w.label })}</div>)}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <div className="space-y-4">
          {canEdit ? (
            <Card title="Editar">
              <form action={updateAppt} className="space-y-3">
                <input type="hidden" name="id" value={a.id} />
                <input type="hidden" name="clientId" value={a.clientId ?? ""} />
                <ApptFields showClient={false} artists={data.artists.filter((x) => x.active || x.id === a.artistId)} services={data.services.map((x) => ({ id: x.id, name: x.nameEs, durationMin: x.durationMin }))}
                  values={{ artistId: a.artistId, serviceId: a.serviceId ?? "", date: localDate(a.startsAt), time: localTime(a.startsAt), durationMin: Math.round((+a.endsAt - +a.startsAt) / 60000), location: a.location, address: a.address ?? "", notes: a.notes ?? "", price: centsToInput(a.priceCents) }} />
                <label className="block"><span className="label"><T>Motivo del cambio de fecha (opcional)</T></span>
                  <input name="changeReason" maxLength={500} className="input" placeholder={tr("Se guarda en el historial si cambias la fecha, la hora o la artista")} />
                </label>
                {a.clientId && (
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" name="notifyClient" value="1" className="mt-0.5 accent-primary" />
                    <span><T>Avisar a la clienta del cambio</T><span className="block text-xs text-muted"><T>Sólo si cambia la fecha, la hora o la artista.</T></span></span>
                  </label>
                )}
                <SubmitButton className="btn-primary"><T>Guardar</T></SubmitButton>
              </form>
            </Card>
          ) : (
            <Card title="Detalle"><Dl items={[["Notas", a.notes], ["Lugar", te("location", a.location)], ["Dirección", a.address]]} /></Card>
          )}
          {canEdit && (
            <Card title="Estado">
              <StatusActions id={a.id} status={a.status} dueCents={a.priceCents === null ? null : dueCents} paidCents={paidCents} askPayment={askPayment} />
              {a.status === "held" && a.holdExpiresAt && <p className="mt-2 text-xs text-muted"><T>Apartada hasta</T> {fdt(a.holdExpiresAt)} <T>esperando el anticipo.</T></p>}
            </Card>
          )}
          <Card title="Historial de cambios">
            {data.history.length === 0 ? <p className="text-sm text-muted"><T>Esta cita no se ha reprogramado.</T></p> : (
              <ol className="space-y-3" data-testid="appt-history">
                {data.history.map((h) => (
                  <li key={h.id} className="border-l-2 border-line pl-3 text-sm">
                    <div>{fdt(h.oldStartsAt, "EEE d MMM yyyy, HH:mm")} → <span className="font-medium">{fdt(h.newStartsAt, "EEE d MMM yyyy, HH:mm")}</span></div>
                    {h.oldArtistId !== h.newArtistId && <div>{tr("Artista: {from} → {to}", { from: h.oldArtist ?? "—", to: h.newArtist ?? "—" })}</div>}
                    {h.reason && <div className="text-ink/80">{tr("Motivo: {reason}", { reason: h.reason })}</div>}
                    <div className="text-xs text-muted">
                      {fdt(h.createdAt, "d MMM yyyy, HH:mm")} · {h.source === "client" ? tr("La clienta, desde su enlace") : (h.who ?? tr("Equipo"))} · {te("appointmentChangeSource", h.source)}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
        <div className="space-y-4">
          <Card title="Clienta" actions={c && can(staff, "clients") && <Link className="link text-xs" href={`/clients/${c.id}`}><T>Ficha</T></Link>}>
            {c ? <Dl items={[["Nombre", c.fullName], ["WhatsApp", c.phoneE164], ["Instagram", c.instagramHandle && `@${c.instagramHandle}`], ["Correo", c.email]]} /> : <p className="text-sm text-muted"><T>Sin clienta vinculada.</T></p>}
            <div className="mt-3 flex gap-2"><CopyButton text={manage} label="Copiar enlace para cambiar/cancelar" className="btn-sm" /></div>
          </Card>
          {can(staff, "payments.view") && (
            <Card title="Pagos" id="cobrar" className={sp.cobrar ? "ring-2 ring-primary" : undefined}>
              <Dl items={[["Precio", money(a.priceCents)], ...(a.priceCents !== null && !a.bridalBookingId ? [["Pagado", money(paidCents)] as [string, string]] : [])]} />
              {badge === "due" && (
                <div className="mt-3 flex items-center justify-between gap-2 rounded-md border border-bad/30 bg-bad/5 px-3 py-2 text-sm text-bad">
                  <span>{tr("Servicio completado; falta cobrar {amount}.", { amount: money(dueCents) })}</span>
                  {canCollect && <CollectBalanceButton id={a.id} dueCents={dueCents} paidCents={paidCents} />}
                </div>
              )}
              <ul className="mt-3 space-y-2">
                {inst.filter((i) => i.status !== "void" || i.paidCents > 0).map((i) => (
                  <li key={i.id} className="rounded-md border border-line p-2 text-sm">
                    <div className="flex justify-between"><span>{installmentLabel(i, locale)}</span><Badge tone={i.status === "paid" ? "ok" : i.status === "overdue" ? "bad" : "warn"}>{te("installmentStatus", i.status)}</Badge></div>
                    <div className="text-muted">{money(i.paidCents)} <T>de</T> {money(i.amountCents)}</div>
                    {i.status !== "paid" && <div className="mt-1"><CopyButton text={payUrl(i.publicToken)} label="Copiar enlace de pago" className="btn-sm" /></div>}
                  </li>
                ))}
              </ul>
              {canEdit && a.status !== "completed" && !inst.some((i) => i.kind === "deposit") && (
                <form action={requestDeposit} className="mt-3 flex gap-2">
                  <input type="hidden" name="id" value={a.id} />
                  <input name="amount" placeholder={tr("Monto (opcional)")} className="input" />
                  <SubmitButton><T>Pedir anticipo</T></SubmitButton>
                </form>
              )}
              {can(staff, "payments.record") && inst.length > 0 && (
                <div className="mt-4"><RecordPaymentForm installments={inst.filter((i) => i.status !== "paid" && i.status !== "void").map((i) => ({ id: i.id, label: `${installmentLabel(i, locale)} (${money(i.amountCents - i.paidCents)})` }))} ret={`/calendar/${a.id}`} open={!!sp.cobrar} /></div>
              )}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
