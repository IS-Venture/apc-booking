import Link from "next/link";
import { and, asc, eq, gte } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { artists, timeOff } from "@/db/schema";
import { PageHeader, Flash, Card, Badge, Empty } from "@/components/ui";
import { SubmitButton, CopyButton } from "@/components/client";
import { TimeOffForm } from "../../settings/time-off-form";
import { deleteTimeOff } from "../../settings/actions";

import { appUrl } from "@/lib/actions";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";

// An artist's own page: block time and subscribe to her calendar on the phone.
export default async function MyTimeOff({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff();
  const { fdt } = await getStaffI18n();
  const sp = await searchParams;
  if (!staff.artistId) {
    return (<><PageHeader title="Mis bloqueos" /><Empty><T>Tu usuario no está vinculado a una artista. Los bloqueos de cada artista se manejan en</T> <Link className="link" href="/settings/e/artists"><T>Ajustes → Artistas</T></Link>.</Empty></>);
  }
  const artistId = staff.artistId;
  const { a, off } = await asStaff(staff.id, async (tx) => ({
    a: (await tx.select().from(artists).where(eq(artists.id, artistId)))[0],
    off: await tx.select().from(timeOff).where(and(eq(timeOff.artistId, artistId), gte(timeOff.endsAt, new Date()))).orderBy(asc(timeOff.startsAt)),
  }));
  const feed = a ? appUrl(`/api/ical/${a.icalToken}.ics`) : "";
  return (
    <>
      <PageHeader title="Mis bloqueos" subtitle="Días libres, vacaciones o compromisos. Nadie podrá agendarte en esos horarios." actions={<Link href="/calendar" className="btn"><T>← Mi calendario</T></Link>} />
      <Flash sp={sp} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Agregar bloqueo">
          <TimeOffForm artistId={artistId} ret="/calendar/time-off" />
          <ul className="mt-4 divide-y divide-line">
            {off.map((o) => (
              <li key={o.id} className="flex items-center justify-between py-2 text-sm">
                <span><Badge>{o.kind}</Badge> {fdt(o.startsAt)} → {fdt(o.endsAt)} {o.reason && <span className="text-muted">· {o.reason}</span>}</span>
                <form action={deleteTimeOff}><input type="hidden" name="id" value={o.id} /><input type="hidden" name="_return" value="/calendar/time-off" /><SubmitButton className="btn-sm btn-ghost"><T>Quitar</T></SubmitButton></form>
              </li>
            ))}
            {!off.length && <li className="py-2 text-sm text-muted"><T>Sin bloqueos próximos.</T></li>}
          </ul>
        </Card>
        <Card title="Ver mis citas en el teléfono">
          <p className="mb-2 text-sm"><T>Copia este enlace y agrégalo como calendario suscrito (iPhone: Ajustes → Calendario → Cuentas → Añadir cuenta → Otra → Calendario suscrito; Google Calendar: Otros calendarios → Desde URL). Se actualiza solo.</T></p>
          <div className="flex gap-2"><input readOnly value={feed} className="input font-mono text-xs" /><CopyButton text={feed} /></div>
        </Card>
      </div>
    </>
  );
}
