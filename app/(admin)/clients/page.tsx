import Link from "next/link";
import { desc, ilike, or, sql } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { clients } from "@/db/schema";
import { PageHeader, Flash, Empty, Badge } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { createClient } from "./actions";
import { can } from "@/lib/auth/permissions";
import { chatsFor } from "@/lib/clients/chats";
import { ChatLinks } from "@/components/chat-links";

import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";

export default async function ClientsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("clients");
  const { tr, fd } = await getStaffI18n();
  const sp = await searchParams;
  const q = (sp.q ?? "").trim();
  const digits = q.replace(/\D/g, "");
  const { list: rows, chats } = await asStaff(staff.id, async (tx) => {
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
    const list = await base.where(where).orderBy(desc(clients.updatedAt)).limit(200);
    return { list, chats: can(staff.role, "inbox") ? await chatsFor(tx, list.map((r) => r.c.id)) : {} };
  });
  return (
    <>
      <PageHeader title="Clientes" subtitle="Una ficha por persona. Se vinculan solas por WhatsApp, Instagram o correo." />
      <Flash sp={sp} />
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <form className="flex min-w-0 flex-[1_1_18rem] gap-2"><input name="q" defaultValue={q} placeholder={tr("Buscar por nombre, teléfono, @instagram o correo")} className="input" autoFocus /><button className="btn"><T>Buscar</T></button></form>
        <details className="card p-3 max-sm:w-full">
          <summary className="cursor-pointer text-sm font-medium"><T>+ Nueva clienta</T></summary>
          <form action={createClient} className="mt-2 grid gap-2 sm:w-80">
            <input name="fullName" placeholder={tr("Nombre")} required className="input" />
            <input name="phone" placeholder="WhatsApp" className="input" />
            <input name="instagram" placeholder="@instagram" className="input" />
            <input name="email" type="email" placeholder={tr("Correo")} className="input" />
            <SubmitButton className="btn-primary"><T>Crear</T></SubmitButton>
          </form>
        </details>
      </div>
      {rows.length ? (
        <>
        <ul className="card divide-y divide-line sm:hidden">
          {rows.map(({ c, appts, last, bridal }) => (
            <li key={c.id} className="relative flex items-start gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <Link className="font-medium after:absolute after:inset-0" href={`/clients/${c.id}`}>{c.fullName}</Link>
                {bridal && <span className="ml-1.5"><Badge tone="accent"><T>novia</T></Badge></span>}
                <div className="mt-0.5 truncate text-xs text-muted">{[c.phoneE164, c.instagramHandle && `@${c.instagramHandle}`, c.email].filter(Boolean).join(" · ") || "—"}</div>
                <div className="mt-0.5 text-xs text-muted">{tr("{n} citas", { n: appts })}{last ? ` · ${fd(new Date(last))}` : ""}</div>
              </div>
              <div className="relative z-10 shrink-0"><ChatLinks compact phone={c.phoneE164} instagram={c.instagramHandle} chats={chats[c.id]} inbox={can(staff.role, "inbox")} /></div>
            </li>
          ))}
        </ul>
        <div className="card overflow-x-auto max-sm:hidden">
          <table className="table">
            <thead><tr><th><T>Nombre</T></th><th><T>Chat</T></th><th>WhatsApp</th><th>Instagram</th><th><T>Correo</T></th><th><T>Citas</T></th><th><T>Última</T></th><th></th></tr></thead>
            <tbody>
              {rows.map(({ c, appts, last, bridal }) => (
                <tr key={c.id}>
                  <td><Link className="link font-medium" href={`/clients/${c.id}`}>{c.fullName}</Link></td>
                  <td><ChatLinks compact phone={c.phoneE164} instagram={c.instagramHandle} chats={chats[c.id]} inbox={can(staff.role, "inbox")} /></td>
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
        </>
      ) : <Empty>{q ? <T>Sin resultados.</T> : <T>Aún no hay clientas.</T>}</Empty>}
    </>
  );
}
