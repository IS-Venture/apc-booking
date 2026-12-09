import Link from "next/link";
import { desc, ilike, or, sql } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { clients } from "@/db/schema";
import { PageHeader, Flash, Empty, Badge } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { createClient } from "./actions";
import { fmtDate } from "@/lib/format";

export default async function ClientsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("clients");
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
        <form className="flex flex-1 gap-2"><input name="q" defaultValue={q} placeholder="Buscar por nombre, teléfono, @instagram o correo" className="input" autoFocus /><button className="btn">Buscar</button></form>
        <details className="card p-3">
          <summary className="cursor-pointer text-sm font-medium">+ Nueva clienta</summary>
          <form action={createClient} className="mt-2 grid w-80 gap-2">
            <input name="fullName" placeholder="Nombre" required className="input" />
            <input name="phone" placeholder="WhatsApp" className="input" />
            <input name="instagram" placeholder="@instagram" className="input" />
            <input name="email" type="email" placeholder="Correo" className="input" />
            <SubmitButton className="btn-primary">Crear</SubmitButton>
          </form>
        </details>
      </div>
      {rows.length ? (
        <div className="card overflow-x-auto">
          <table className="table">
            <thead><tr><th>Nombre</th><th>WhatsApp</th><th>Instagram</th><th>Correo</th><th>Citas</th><th>Última</th><th></th></tr></thead>
            <tbody>
              {rows.map(({ c, appts, last, bridal }) => (
                <tr key={c.id}>
                  <td><Link className="link font-medium" href={`/clients/${c.id}`}>{c.fullName}</Link></td>
                  <td>{c.phoneE164}</td>
                  <td>{c.instagramHandle && `@${c.instagramHandle}`}</td>
                  <td>{c.email}</td>
                  <td>{appts}</td>
                  <td>{last ? fmtDate(new Date(last)) : "—"}</td>
                  <td className="space-x-1">{bridal && <Badge tone="accent">novia</Badge>}{c.tags.map((t) => <Badge key={t}>{t}</Badge>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <Empty>{q ? "Sin resultados." : "Aún no hay clientas."}</Empty>}
    </>
  );
}
