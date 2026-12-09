import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, gte } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { artistCommissions, artists, timeOff, workingHours } from "@/db/schema";
import { PageHeader, Flash, Card, Badge, Field } from "@/components/ui";
import { SubmitButton, CopyButton } from "@/components/client";
import { saveHours, deleteTimeOff } from "../../actions";
import { saveCommission } from "../../../payouts/actions";
import { can } from "@/lib/auth/permissions";
import { percentText } from "@/lib/payouts";
import { TimeOffForm } from "../../time-off-form";

import { appUrl } from "@/lib/actions";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { settingsHref } from "../../topics";

const DAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const ORDER = [1, 2, 3, 4, 5, 6, 0];

export default async function ArtistSettings({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const staff = await requireStaff("settings");
  const { tr, fdt } = await getStaffI18n();
  const data = await asStaff(staff.id, async (tx) => {
    const [a] = await tx.select().from(artists).where(eq(artists.id, id));
    if (!a) return null;
    const hours = await tx.select().from(workingHours).where(eq(workingHours.artistId, id)).orderBy(asc(workingHours.startTime));
    const off = await tx.select().from(timeOff).where(and(eq(timeOff.artistId, id), gte(timeOff.endsAt, new Date()))).orderBy(asc(timeOff.startsAt));
    // commissions are owner only (RLS); other roles never load them
    const [rate] = can(staff.role, "payouts") ? await tx.select().from(artistCommissions).where(eq(artistCommissions.artistId, id)) : [];
    return { a, hours, off, rate };
  });
  if (!data) notFound();
  const { a, hours, off, rate } = data;
  const feed = appUrl(`/api/ical/${a.icalToken}.ics`);
  const ret = `/settings/artists/${id}`;
  return (
    <>
      <PageHeader title={a.name} subtitle="Horario semanal, ausencias y calendario del teléfono" actions={<Link href={settingsHref("team")} className="btn"><T>← Ajustes</T></Link>} />
      <Flash sp={sp} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Horario semanal">
          <form action={saveHours} className="space-y-2">
            <input type="hidden" name="artistId" value={id} />
            <p className="text-xs text-muted"><T>Hasta dos turnos por día. Deja vacío el día que no trabaja.</T></p>
            {ORDER.map((wd) => {
              const day = hours.filter((h) => h.weekday === wd);
              return (
                <div key={wd} className="grid grid-cols-[90px_1fr_1fr] items-center gap-2">
                  <span className="text-sm">{tr(DAYS[wd])}</span>
                  {[0, 1].map((slot) => (
                    <div key={slot} className="flex items-center gap-1">
                      <input type="time" name={`d${wd}_${slot}_start`} defaultValue={day[slot]?.startTime.slice(0, 5)} className="input px-1.5" aria-label={tr("{day} turno {n} inicio", { day: tr(DAYS[wd]), n: slot + 1 })} />
                      <span className="text-muted">–</span>
                      <input type="time" name={`d${wd}_${slot}_end`} defaultValue={day[slot]?.endTime.slice(0, 5)} className="input px-1.5" aria-label={tr("{day} turno {n} fin", { day: tr(DAYS[wd]), n: slot + 1 })} />
                    </div>
                  ))}
                </div>
              );
            })}
            <SubmitButton className="btn-primary"><T>Guardar horario</T></SubmitButton>
          </form>
        </Card>
        <div className="space-y-4">
          <Card title="Ausencias y bloqueos">
            <TimeOffForm artistId={id} ret={ret} />
            <ul className="mt-4 divide-y divide-line">
              {off.map((o) => (
                <li key={o.id} className="flex items-center justify-between py-2 text-sm">
                  <span><Badge>{o.kind}</Badge> {fdt(o.startsAt)} → {fdt(o.endsAt)} {o.reason && <span className="text-muted">· {o.reason}</span>}</span>
                  <form action={deleteTimeOff}><input type="hidden" name="id" value={o.id} /><input type="hidden" name="_return" value={ret} /><SubmitButton className="btn-sm btn-ghost"><T>Quitar</T></SubmitButton></form>
                </li>
              ))}
              {!off.length && <li className="py-2 text-sm text-muted"><T>Sin ausencias próximas.</T></li>}
            </ul>
          </Card>
          {can(staff.role, "payouts") && (
            <Card title="Comisión" id="comision" actions={<Link href="/payouts" className="link text-xs"><T>Pagos a artistas →</T></Link>}>
              <form action={saveCommission} className="space-y-3">
                <input type="hidden" name="artistId" value={id} />
                <input type="hidden" name="_return" value={`${ret}#comision`} />
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Comisión por cita (%)" hint="Porcentaje del precio de cada cita que hace.">
                    <input name="percent" inputMode="decimal" defaultValue={rate ? percentText(rate.percentBp) : ""} placeholder="40" className="input" />
                  </Field>
                  <Field label="Pago fijo por boda" hint="Las bodas se cobran completas, sin precio por cita: se paga este monto por cada boda.">
                    <input name="weddingFee" inputMode="decimal" defaultValue={rate?.weddingFeeCents ? String(rate.weddingFeeCents / 100) : ""} placeholder="0" className="input" />
                  </Field>
                </div>
                <p className="text-xs text-muted"><T>Solo la dueña ve y cambia las comisiones. Un cambio cuenta para las semanas que aún no se marcan como pagadas.</T></p>
                <SubmitButton className="btn-primary">Guardar comisión</SubmitButton>
              </form>
            </Card>
          )}
          <Card title="Calendario en el teléfono (iCal)">
            <p className="mb-2 text-sm"><T>Enlace secreto de solo lectura. En iPhone: Ajustes → Calendario → Cuentas → Añadir calendario suscrito. En Google Calendar: Otros calendarios → Desde URL.</T></p>
            <div className="flex gap-2"><input readOnly value={feed} className="input font-mono text-xs" /><CopyButton text={feed} /></div>
          </Card>
        </div>
      </div>
    </>
  );
}

