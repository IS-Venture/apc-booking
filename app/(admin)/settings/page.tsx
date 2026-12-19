import Link from "next/link";
import { asc, eq, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { ENTITIES, ENTITY_KEYS, type EntityKey } from "@/lib/admin/entities";
import { getSettings } from "@/lib/settings";
import { PageHeader, Flash, Empty } from "@/components/ui";
import { CopyButton } from "@/components/client";
import { asStaff } from "@/lib/db";
import { artists, packages, services, staffUsers } from "@/db/schema";
import { appUrl } from "@/lib/actions";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { settingsTopics, searchRows, settingsHref, type SettingRow } from "./topics";
import { toggleSetting } from "./actions";

export async function generateMetadata() {
  return { title: (await getStaffI18n()).tr("Ajustes") };
}

export default async function SettingsIndex({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff();
  const { tr, te, locale } = await getStaffI18n();
  const sp = await searchParams;
  const role = staff.role;

  const data = await asStaff(staff.id, async (tx) => {
    const counts: Partial<Record<EntityKey, number>> = {};
    for (const k of ENTITY_KEYS.filter((k) => can(staff, ENTITIES[k].perm))) {
      const t = ENTITIES[k].table as unknown as PgTable;
      counts[k] = (await tx.select({ n: sql<number>`count(*)::int` }).from(t))[0].n;
    }
    const settingsOk = can(staff, "settings");
    const pricingOk = settingsOk || can(staff, "pricing");
    return {
      counts,
      settings: await getSettings(tx),
      artists: settingsOk ? await tx.select({ id: artists.id, name: artists.name, color: artists.color, active: artists.active }).from(artists).orderBy(asc(artists.sort), asc(artists.name)) : [],
      services: settingsOk ? await tx.select({ active: services.active, bookableOnline: services.bookableOnline }).from(services) : [],
      packages: pricingOk ? await tx.select({ option: packages.option, basePriceCents: packages.basePriceCents, active: packages.active }).from(packages).orderBy(asc(packages.basePriceCents)) : [],
      staffActive: can(staff, "users") ? (await tx.select({ n: sql<number>`count(*)::int` }).from(staffUsers).where(eq(staffUsers.active, true)))[0].n : 0,
    };
  });

  const topics = settingsTopics({ ...data, role, permissions: staff.permissions, locale, tr, optionLabel: (o) => te("option", o), appUrl });
  const q = (sp.q ?? "").trim();
  const current = q ? null : topics.find((t) => t.id === sp.topic) ?? topics[0];
  const results = q ? searchRows(topics, q, tr) : [];

  return (
    <>
      <PageHeader
        title="Ajustes"
        actions={
          <form role="search" action="/settings" className="flex w-full gap-2 sm:w-80">
            <label className="sr-only" htmlFor="settings-q"><T>Buscar un ajuste</T></label>
            <input id="settings-q" name="q" type="search" defaultValue={q} placeholder={tr("Buscar un ajuste…")} className="input" />
            <button className="btn"><T>Buscar</T></button>
          </form>
        }
      />
      <Flash sp={sp} />
      {!topics.length ? <Empty>Sin acceso.</Empty> : (
        <div className="grid gap-6 md:grid-cols-[17rem_minmax(0,1fr)] md:items-start">
          <nav aria-label={tr("Temas de ajustes")} className="flex gap-1 max-md:-mx-4 max-md:overflow-x-auto max-md:px-4 md:flex-col">
            {topics.map((t) => {
              const on = current?.id === t.id;
              return (
                <Link key={t.id} href={`/settings?topic=${t.id}`} aria-current={on ? "page" : undefined}
                  className={`shrink-0 rounded-lg border px-3.5 py-3 ${on ? "border-line bg-surface shadow-sm" : "border-transparent hover:bg-surface/60"}`}>
                  <span className="block whitespace-nowrap font-medium md:whitespace-normal"><T>{t.title}</T></span>
                  <span className="block text-xs text-muted max-md:hidden">{t.summary}</span>
                </Link>
              );
            })}
          </nav>

          <section className="card px-5 pt-5 pb-2 md:px-6" aria-labelledby="settings-topic">
            {current ? (
              <>
                <h2 id="settings-topic" className="text-2xl font-semibold leading-tight sm:text-3xl"><T>{current.title}</T></h2>
                <p className="mt-1 mb-4 text-sm text-muted"><T>{current.description}</T></p>
                <ul>{current.rows.map((r) => <Row key={r.label + (r.href ?? r.copy)} row={r} tr={tr} ret={settingsHref(current.id)} />)}</ul>
              </>
            ) : (
              <>
                <h2 id="settings-topic" className="text-2xl font-semibold leading-tight sm:text-3xl">{tr("Resultados para “{q}”", { q })}</h2>
                <p className="mt-1 mb-4 text-sm"><Link className="link" href="/settings"><T>Ver todos los temas</T></Link></p>
                {results.length
                  ? <ul>{results.map((r) => <Row key={r.topic + r.label + (r.href ?? r.copy)} row={{ ...r, hint: [tr(r.topic), r.hint && tr(r.hint)].filter(Boolean).join(" · ") }} tr={tr} ret={`/settings?q=${encodeURIComponent(q)}`} />)}</ul>
                  : <div className="mb-4"><Empty>Nada coincide. Prueba con otra palabra, como “precio” o “correo”.</Empty></div>}
              </>
            )}
          </section>
        </div>
      )}
    </>
  );
}

function Row({ row: r, tr, ret }: { row: SettingRow; tr: (t: string) => string; ret: string }) {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{tr(r.label)}</span>
        {r.hint && <span className="block break-words text-xs text-muted">{r.copy ? r.hint : tr(r.hint)}</span>}
      </span>
      {r.swatches && (
        <span className="flex gap-1" aria-hidden="true">
          {r.swatches.map((c, i) => <span key={i} className="size-3.5 rounded-full border border-line" style={{ background: c }} />)}
        </span>
      )}
      {r.value && <span className="max-w-[45%] text-right text-sm">{r.value}</span>}
    </>
  );
  if (r.toggle)
    return (
      <li className="flex min-h-14 items-center gap-4 border-t border-sand py-2">
        <Link href={r.href!} className="min-w-0 flex-1 hover:underline">{body}</Link>
        <form action={toggleSetting}>
          <input type="hidden" name="key" value={r.toggle.key} />
          <input type="hidden" name="value" value={r.toggle.on ? "off" : "on"} />
          <input type="hidden" name="ret" value={ret} />
          <button type="submit" role="switch" aria-checked={r.toggle.on} aria-label={tr(r.label)} className="flex items-center gap-2 rounded-full py-1 text-sm">
            <span className={`relative h-6 w-11 rounded-full transition-colors ${r.toggle.on ? "bg-ok" : "bg-line"}`}>
              <span className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-all ${r.toggle.on ? "left-[1.375rem]" : "left-0.5"}`} />
            </span>
            <span className="w-16 text-left">{r.toggle.on ? <T>Activado</T> : <T>Apagado</T>}</span>
          </button>
        </form>
      </li>
    );
  if (r.copy)
    return (
      <li className="flex min-h-14 items-center gap-4 border-t border-sand py-2">
        {body}
        <a className="btn btn-sm" href={r.copy} target="_blank"><T>Abrir</T></a>
        <CopyButton text={r.copy} className="btn-sm" />
      </li>
    );
  return (
    <li className="border-t border-sand">
      <Link href={r.href!} className="flex min-h-14 items-center gap-4 py-2 hover:bg-paper/60">
        {body}
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-accent"><path d="M6 3.5 10.5 8 6 12.5" /></svg>
      </Link>
    </li>
  );
}
