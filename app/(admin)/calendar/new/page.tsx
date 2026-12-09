import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { artists, clients, services } from "@/db/schema";
import { PageHeader, Flash } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { ApptFields } from "../appt-form";
import { createAppt } from "../actions";
import { todayLocal } from "@/lib/time";

export default async function NewAppt({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("calendar.edit");
  const sp = await searchParams;
  const { a, s, client } = await asStaff(staff.id, async (tx) => ({
    a: await tx.select().from(artists).where(eq(artists.active, true)).orderBy(asc(artists.sort)),
    s: await tx.select().from(services).where(eq(services.active, true)).orderBy(asc(services.sort)),
    client: sp.client && /^[0-9a-f-]{36}$/.test(sp.client) ? (await tx.select().from(clients).where(eq(clients.id, sp.client)))[0] : undefined,
  }));
  return (
    <>
      <PageHeader title="Nueva cita" subtitle="Citas por teléfono, sin cita o de WhatsApp. Si la clienta ya existe (mismo WhatsApp o Instagram) se vincula sola." actions={<Link href="/calendar" className="btn">← Calendario</Link>} />
      <Flash sp={sp} />
      <form action={createAppt} className="card space-y-4 p-5">
        {client && <p className="text-sm">Clienta: <strong>{client.fullName}</strong><input type="hidden" name="clientId" value={client.id} /></p>}
        <ApptFields showClient={!client} artists={a} services={s.map((x) => ({ id: x.id, name: x.nameEs, durationMin: x.durationMin }))} values={{ artistId: sp.artist, date: sp.date ?? todayLocal(), time: sp.time ?? "10:00" }} />
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-sm"><span className="label mb-0">Origen</span>
            <select name="source" className="input w-auto"><option value="staff">Staff</option><option value="phone">Teléfono</option><option value="walk_in">Sin cita</option></select>
          </label>
          <label className="flex items-center gap-2 text-sm"><span className="label mb-0">Estado</span>
            <select name="status" className="input w-auto"><option value="confirmed">Confirmada</option><option value="held">Apartada</option></select>
          </label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="requestDeposit" className="accent-ink" /> Enviar enlace de anticipo</label>
        </div>
        <SubmitButton className="btn-primary">Crear cita</SubmitButton>
      </form>
    </>
  );
}
