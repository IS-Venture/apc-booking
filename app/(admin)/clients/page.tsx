import Link from "next/link";
import { desc, ilike, or, sql } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { clients } from "@/db/schema";
import { PageHeader, Flash, Empty, Badge } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { createClient } from "./actions";

import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";

export default async function ClientsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("clients");
  const { tr, fd } = await getStaffI18n();
  const sp = await searchParams;
  const q = (sp.q ?? "").trim();
  const digits = q.replace(/\D/g, "");
  const rows = await asStaff(staff.id, (tx) => {
    const base = tx.select({
      c: clients,
      appts: sql<number>`(select count(*) from appointments a where a.client_id = ${clients.id})::int`,
      last: sql<Date | null>`(select max(a.starts_at) from appointments a where a.client_id = ${clients.id})`,
      bridal: sql<boolean>`exists(select 1 from bridal_inquiries b where b.client_id = ${clients.id})`,
    }).from(clients);
    const where = q ? or(
      ilike(clients.fullName, `%${q}%`), ilike(clients.email, `%${q}%`), ilike(clients.instagramHandle, `%${q.replace(/^@/, "")}%`),
      digits.length >= 4 ? ilike(clients.phoneE164, `%${digits}%`) : undefined,
    ) : undefined;
    return base.where(where).orderBy(desc(clients.updatedAt)).limit(200);
  });
  return (
    <>
      <PageHeader title="Clientes" subtitle="Una ficha por persona. Se vinculan solas por WhatsApp, Instagram o correo." />
      <Flash sp={sp} />
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <form className="flex flex-1 gap-2"><input name="q" defaultValue={q} placeholder={tr("Buscar por nombre, teléfono, @instagram o correo")} className="input" autoFocus /><button className="btn"><T>Buscar</T></button></form>
        <details className="card p-3">
          <summary className="cursor-pointer text-sm font-medium"><T>+ Nueva clienta</T></summary>
          <form action={createClient} className="mt-2 grid w-80 gap-2">
            <input name="fullName" placeholder={tr("Nombre")} required className="input" />
            <input name="phone" placeholder="WhatsApp" className="input" />
            <input name="instagram" placeholder="@instagram" className="input" />
            <input name="email" type="email" placeholder={tr("Correo")} className="input" />
            <SubmitButton className="btn-primary"><T>Crear</T></SubmitButton>
          </form>
        </details>
      </div>
      {rows.length ? (
        <div className="card overflow-x-auto">
          <table className="table">
            <thead><tr><th><T>Nombre</T></th><th>WhatsApp</th><th>Instagram</th><th><T>Correo</T></th><th><T>Citas</T></th><th><T>Última</T></th><th></th></tr></thead>
            <tbody>
              {rows.map(({ c, appts, last, bridal }) => (
                <tr key={c.id}>
                  <td><Link className="link font-medium" href={`/clients/${c.id}`}>{c.fullName}</Link></td>
                  <td>{c.phoneE164}</td>
                  <td>{c.instagramHandle && `@${c.instagramHandle}`}</td>
                  <td>{c.email}</td>
                  <td>{appts}</td>
                  <td>{last ? fd(new Date(last)) : "—"}</td>
                  <td className="space-x-1">{bridal && <Badge tone="accent"><T>novia</T></Badge>}{c.tags.map((t) => <Badge key={t}>{t}</Badge>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <Empty>{q ? <T>Sin resultados.</T> : <T>Aún no hay clientas.</T>}</Empty>}
    </>
  );
}
