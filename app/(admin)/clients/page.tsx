import Link from "next/link";
import { and, desc, ilike, or, sql } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { clients } from "@/db/schema";
import { PageHeader, Flash, Empty, Badge, clsx } from "@/components/ui";
import { Icon } from "@/components/icons";
import { money } from "@/lib/format";
import { SubmitButton } from "@/components/client";
import { createClient } from "./actions";
import { can } from "@/lib/auth/permissions";
import { chatsFor } from "@/lib/clients/chats";
import { ChatLinks } from "@/components/chat-links";

import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";

const ini = (n: string) => { const p = n.replace(/[^\p{L} ]/gu, "").split(" ").filter(Boolean); return (p.length > 1 ? p[0][0] + p[1][0] : n.slice(0, 2)).toUpperCase(); };
/** a soft colour per person, so the avatars are told apart at a glance */
const TINTS = ["bg-[#ff9500]/15 text-[#b25000]", "bg-novia/12 text-novia", "bg-ok/15 text-ok", "bg-info/12 text-info", "bg-[#ff2d55]/12 text-[#d70040]", "bg-[#30b0c7]/15 text-[#0e7c8f]", "bg-[#af52de]/12 text-[#8944ab]", "bg-[#ffcc00]/25 text-[#8a6d00]"];
const tint = (id: string) => TINTS[parseInt(id.slice(0, 2), 16) % TINTS.length];

export default async function ClientsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("clients");
  const { tr, fd } = await getStaffI18n();
  const sp = await searchParams;
  const q = (sp.q ?? "").trim();
  const show = sp.show === "brides" ? "brides" : sp.show === "owing" ? "owing" : "all";
  const digits = q.replace(/\D/g, "");
  const isBride = sql<boolean>`exists(select 1 from bridal_inquiries b where b.client_id = "clients"."id")`;
  // what she still owes on appointments and weddings (quote plans are not owed yet)
  const owed = sql<number>`(select coalesce(sum(i.amount_cents - i.paid_cents), 0) from payment_installments i where i.client_id = "clients"."id" and i.owner_type <> 'quote' and i.status in ('open', 'partially_paid', 'overdue'))::int`;
  const late = sql<boolean>`exists(select 1 from payment_installments i where i.client_id = "clients"."id" and i.owner_type <> 'quote' and i.status = 'overdue')`;
  const { list: rows, chats, counts } = await asStaff(staff.id, async (tx) => {
    const search = q ? or(
      ilike(clients.fullName, `%${q}%`), ilike(clients.email, `%${q}%`), ilike(clients.instagramHandle, `%${q.replace(/^@/, "")}%`),
      digits.length >= 4 ? ilike(clients.phoneE164, `%${digits}%`) : undefined,
    ) : undefined;
    const last = sql<Date | null>`(select max(a.starts_at) from appointments a where a.client_id = "clients"."id")`;
    const list = await tx.select({
      c: clients,
      appts: sql<number>`(select count(*) from appointments a where a.client_id = "clients"."id")::int`,
      last, bridal: isBride, owed, late,
    }).from(clients)
      .where(and(search, show === "brides" ? isBride : show === "owing" ? sql`${owed} > 0` : undefined))
      .orderBy(sql`${last} desc nulls last`, desc(clients.updatedAt)).limit(200);
    const [n] = await tx.select({
      all: sql<number>`count(*)::int`, brides: sql<number>`count(*) filter (where ${isBride})::int`, owing: sql<number>`count(*) filter (where ${owed} > 0)::int`,
    }).from(clients).where(search);
    return { list, counts: n, chats: can(staff, "inbox") ? await chatsFor(tx, list.map((r) => r.c.id)) : {} };
  });
  const href = (x: string) => { const qs = new URLSearchParams(Object.entries({ q, show: x === "all" ? "" : x }).filter(([, v]) => v)).toString(); return "/clients" + (qs ? `?${qs}` : ""); };
  const today = fd(new Date(), "yyyy-MM-dd");
  const lastText = (d: Date | null) => (!d ? "—" : fd(new Date(d), "yyyy-MM-dd") === today ? tr("hoy") : fd(new Date(d), "d MMM yyyy"));
  const owedPill = (cents: number, overdue: boolean) => cents > 0
    ? <span className={clsx("rounded-[6px] px-1.5 py-0.5 text-[11px] font-semibold tabular-nums", overdue ? "bg-bad/12 text-bad" : "bg-fill text-ink/75")}>{money(cents)}</span>
    : <span className="text-muted">—</span>;
  return (
    <>
      <PageHeader title="Clientes" subtitle={tr("{n} clientas", { n: counts.all })}
        actions={<>
          <form className="relative">
            {show !== "all" && <input type="hidden" name="show" value={show} />}
            <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted"><Icon name="search" size={14} /></span>
            <input type="search" name="q" defaultValue={q} placeholder={tr("Nombre, teléfono, @instagram o correo")} aria-label={tr("Buscar por nombre, teléfono, @instagram o correo")} autoFocus
              className="h-8 w-[min(18rem,70vw)] rounded-lg border-0 bg-fill pr-3 pl-8 text-[13px] outline-none placeholder:text-muted focus:ring-2 focus:ring-primary/40" />
          </form>
          <details className="relative">
            <summary className="btn btn-primary cursor-pointer list-none"><Icon name="plus" size={14} stroke={2.4} /><T>Nueva clienta</T></summary>
            <form action={createClient} className="card absolute right-0 z-30 mt-2 grid w-[min(20rem,calc(100vw-2rem))] gap-2 p-3 shadow-lg">
              <div className="text-[13px] font-semibold"><T>+ Nueva clienta</T></div>
              <input name="fullName" placeholder={tr("Nombre")} required className="input" />
              <input name="phone" placeholder="WhatsApp" className="input" />
              <input name="instagram" placeholder="@instagram" className="input" />
              <input name="email" type="email" placeholder={tr("Correo")} className="input" />
              <SubmitButton className="btn-primary"><T>Crear</T></SubmitButton>
            </form>
          </details>
        </>} />
      <Flash sp={sp} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <nav className="seg" aria-label={tr("Mostrar")}>
          <Link href={href("all")} aria-current={show === "all" ? "page" : undefined}><T>Todas</T> · {counts.all}</Link>
          <Link href={href("brides")} aria-current={show === "brides" ? "page" : undefined}><T>Novias</T> · {counts.brides}</Link>
          <Link href={href("owing")} aria-current={show === "owing" ? "page" : undefined}><T>Con saldo pendiente</T> · {counts.owing}</Link>
        </nav>
        <span className="ml-auto text-xs text-muted max-sm:hidden"><T>Una ficha por persona. Se vinculan solas por WhatsApp, Instagram o correo.</T></span>
      </div>
      {rows.length ? (
        <>
        <ul className="card divide-y divide-line overflow-hidden sm:hidden">
          {rows.map(({ c, appts, last, bridal, owed: o, late: l }) => (
            <li key={c.id} className="relative flex items-center gap-3 px-4 py-3">
              <span className={clsx("inline-flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold", tint(c.id))}>{ini(c.fullName)}</span>
              <div className="min-w-0 flex-1">
                <Link className="font-semibold after:absolute after:inset-0" href={`/clients/${c.id}`}>{c.fullName}</Link>
                {bridal && <span className="ml-1.5 rounded-[5px] bg-novia/12 px-1.5 py-px text-[11px] font-semibold text-novia"><T>novia</T></span>}
                <div className="mt-0.5 truncate text-xs text-muted">{[c.phoneE164, c.instagramHandle && `@${c.instagramHandle}`].filter(Boolean).join(" · ") || c.email || "—"}</div>
                <div className="mt-0.5 text-xs text-muted">{tr("{n} citas", { n: appts })}{last ? ` · ${lastText(last)}` : ""}</div>
              </div>
              <div className="relative z-10 flex shrink-0 flex-col items-end gap-1.5">{owedPill(o, l)}<ChatLinks compact phone={c.phoneE164} instagram={c.instagramHandle} chats={chats[c.id]} inbox={can(staff, "inbox")} /></div>
            </li>
          ))}
        </ul>
        <div className="card overflow-x-auto max-sm:hidden">
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-line text-left text-xs text-muted">
              <th className="px-3 py-2 font-normal"><T>Nombre</T></th><th className="px-3 py-2 font-normal"><T>Chat</T></th><th className="px-3 py-2 font-normal"><T>Correo</T></th>
              <th className="px-3 py-2 text-right font-normal"><T>Citas</T></th><th className="px-3 py-2 font-normal"><T>Última</T></th><th className="px-3 py-2 text-right font-normal"><T>Saldo</T></th>
            </tr></thead>
            <tbody>
              {rows.map(({ c, appts, last, bridal, owed: o, late: l }) => (
                <tr key={c.id} className="relative border-b border-line last:border-0 even:bg-fill/25 hover:bg-fill/50">
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2.5">
                      <span className={clsx("inline-flex size-7 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold", tint(c.id))}>{ini(c.fullName)}</span>
                      <Link className="font-semibold after:absolute after:inset-0" href={`/clients/${c.id}`}>{c.fullName}</Link>
                      {bridal && <span className="rounded-[5px] bg-novia/12 px-1.5 py-px text-[11px] font-semibold text-novia"><T>novia</T></span>}
                      {c.tags.map((t) => <Badge key={t}><T>{t}</T></Badge>)}
                    </div>
                  </td>
                  <td className="relative z-10 px-3 py-2"><ChatLinks compact phone={c.phoneE164} instagram={c.instagramHandle} chats={chats[c.id]} inbox={can(staff, "inbox")} /></td>
                  <td className="px-3 py-2 text-muted">{c.email ?? "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{appts}</td>
                  <td className="px-3 py-2">{lastText(last)}</td>
                  <td className="px-3 py-2 text-right">{owedPill(o, l)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 px-1 text-xs text-muted">{tr("Mostrando {n} de {total} · ordenadas por la última cita", { n: rows.length, total: show === "brides" ? counts.brides : show === "owing" ? counts.owing : counts.all })}</p>
        </>
      ) : <Empty>{q ? <T>Sin resultados.</T> : <T>Aún no hay clientas.</T>}</Empty>}
    </>
  );
}
