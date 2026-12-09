import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { loadByManageToken, canChange } from "@/lib/booking";
import { getSettings } from "@/lib/settings";
import { installmentsFor } from "@/lib/payments/service";
import { fmtDate, fmtDateTime, money } from "@/lib/format";
import { todayLocal, addDays, localDate } from "@/lib/time";
import { t } from "@/lib/i18n";
import { cancelAction, rescheduleAction } from "./actions";
import { Reschedule } from "./reschedule";
import { SubmitButton } from "@/components/client";

export const metadata: Metadata = { title: "Tu cita", robots: { index: false, follow: false } };

export default async function ManagePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string>> }) {
  const { token } = await params;
  const sp = await searchParams;
  if (!/^[a-f0-9]{32,}$/.test(token)) notFound();
  const row = await loadByManageToken(db, token);
  if (!row) notFound();
  const s = await getSettings(db);
  const { a } = row;
  const chk = canChange(a, s["booking.cancel_cutoff_hours"]);
  const inst = await installmentsFor(db, "appointment", a.id);
  const dep = inst.find((i) => i.kind === "deposit");
  return (
    <div className="card mx-auto max-w-lg space-y-4 p-6">
      <div className="text-center">
        <p className="text-sm uppercase tracking-widest text-muted">{t("appointmentStatus", a.status)}</p>
        <h1 className="text-3xl">{row.s?.nameEs ?? (a.bridalBookingId ? "Boda" : "Cita")}</h1>
        <p className="text-lg">{fmtDate(a.startsAt, "EEEE d 'de' MMMM")} · {fmtDateTime(a.startsAt, "HH:mm")}</p>
        <p className="text-muted">con {row.artist} · {a.location === "on_site" ? a.address ?? "a domicilio" : s["studio.address"]}</p>
      </div>
      {sp.new && <p className="rounded-md bg-ok/10 p-3 text-center text-sm text-ok">¡Listo! Tu cita está confirmada. Guarda este enlace para cambiarla o cancelarla.</p>}
      {sp.ok === "moved" && <p className="rounded-md bg-ok/10 p-3 text-center text-sm text-ok">Cambiamos tu cita. Te enviamos la confirmación por correo.</p>}
      {sp.ok === "cancelled" && <p className="rounded-md bg-sand p-3 text-center text-sm">Tu cita fue cancelada.</p>}
      {sp.error && <p role="alert" className="rounded-md bg-bad/10 p-3 text-center text-sm text-bad">{sp.error}</p>}
      {dep && <p className="text-center text-sm">Anticipo: {money(dep.paidCents)} de {money(dep.amountCents)} {dep.status === "paid" ? "✓" : <a className="link" href={`/pay/${dep.publicToken}`}>pagar</a>}</p>}
      {chk.ok ? (
        <>
          {a.serviceId && <Reschedule token={token} serviceId={a.serviceId} currentDate={localDate(a.startsAt)} minDate={todayLocal()} maxDate={addDays(todayLocal(), s["booking.max_days_ahead"])} action={rescheduleAction} />}
          <form action={cancelAction} className="text-center">
            <input type="hidden" name="token" value={token} />
            <SubmitButton className="btn-danger" confirm="¿Seguro que quieres cancelar tu cita?" pendingText="Cancelando…">Cancelar mi cita</SubmitButton>
          </form>
          <p className="text-center text-xs text-muted">{s["booking.cancellation_policy_es"]}</p>
        </>
      ) : a.status !== "cancelled" && <p className="text-center text-sm text-muted">{chk.reason}</p>}
    </div>
  );
}
