import Link from "next/link";
import { StaffThemeSwitch } from "@/components/staff-theme";
import { asc, eq, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { requireStaff } from "@/lib/auth/session";
import { can, ROLE_LABELS } from "@/lib/auth/permissions";
import { ENTITIES, ENTITY_KEYS, type EntityKey } from "@/lib/admin/entities";
import { getSettings } from "@/lib/settings";
import { PageHeader, Flash, Empty } from "@/components/ui";
import { CopyButton } from "@/components/client";
import { asStaff } from "@/lib/db";
import { artists, packages, services, staffUsers } from "@/db/schema";
import { appUrl } from "@/lib/actions";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { settingsTopics, searchRows, settingsHref, type SettingRow, type TopicId } from "./topics";
import { Icon, type IconName } from "@/components/icons";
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
  const current = q ? null : topics.find((t) => t.id === sp.topic) ?? null;
  const results = q ? searchRows(topics, q, tr) : [];

  const look = TOPIC_LOOK;
  const groups = [["mine", "studio", "team"], ["booking", "bridal", "payments"], ["messages", "logs"]]
    .map((ids) => topics.filter((t) => ids.includes(t.id)))
    .filter((g) => g.length);
  const teamDots = data.artists.filter((a) => a.active);
  const search = (
    <form role="search" action="/settings" className="relative mb-5">
      <label className="sr-only" htmlFor="settings-q"><T>Buscar un ajuste</T></label>
      <Icon name="search" size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
      <input id="settings-q" name="q" type="search" defaultValue={q} placeholder={tr("Buscar en Ajustes")} className="h-9 w-full rounded-[10px] border-0 bg-fill pr-3 pl-8 text-[14px] outline-none placeholder:text-muted focus:ring-2 focus:ring-primary/40" />
    </form>
  );
  const back = <Link href="/settings" className="mb-3 inline-flex items-center gap-1 text-[14px] text-primary hover:underline"><Icon name="left" size={14} /><T>Ajustes</T></Link>;

  return (
    <>
      <PageHeader title="Ajustes" subtitle={current ? <T>{current.title}</T> : q ? tr("Resultados para “{q}”", { q }) : undefined} />
      <Flash sp={sp} />
      {!topics.length ? <Empty>Sin acceso.</Empty> : (
        <div className="mx-auto max-w-3xl">
          {!current && search}
          {current ? (
            <section aria-labelledby="settings-topic">
              {back}
              <div className="mb-4 flex items-center gap-3">
                <TopicIcon id={current.id} big />
                <div className="min-w-0">
                  <h2 id="settings-topic" className="text-2xl leading-tight font-bold"><T>{current.title}</T></h2>
                  <p className="text-[13px] text-muted"><T>{current.description}</T></p>
                </div>
              </div>
              {current.rows.length
                ? <ul className="card overflow-hidden rounded-[14px]! p-0!">{current.rows.map((r) => <Row key={r.label + (r.href ?? r.copy)} row={r} tr={tr} ret={settingsHref(current.id)} />)}</ul>
                : <Empty>Sin acceso.</Empty>}
            </section>
          ) : q ? (
            <section aria-labelledby="settings-topic">
              <h2 id="settings-topic" className="sr-only">{tr("Resultados para “{q}”", { q })}</h2>
              <p className="mb-3 text-[13px]"><Link className="link" href="/settings"><T>Ver todos los temas</T></Link></p>
              {results.length
                ? <ul className="card overflow-hidden rounded-[14px]! p-0!">{results.map((r) => <Row key={r.topic + r.label + (r.href ?? r.copy)} row={{ ...r, hint: [tr(r.topic), r.hint && tr(r.hint)].filter(Boolean).join(" · ") }} tr={tr} ret={`/settings?q=${encodeURIComponent(q)}`} />)}</ul>
                : <Empty>Nada coincide. Prueba con otra palabra, como “precio” o “correo”.</Empty>}
            </section>
          ) : (
            <nav aria-label={tr("Temas de ajustes")} className="grid gap-5">
              <Link href="/account" className="card flex items-center gap-3.5 rounded-[14px]! px-4 py-3.5 hover:bg-fill/40">
                <span className="inline-flex size-14 shrink-0 items-center justify-center rounded-full bg-novia/15 text-lg font-semibold text-novia">{staff.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[17px] font-semibold">{staff.name}</span>
                  <span className="block truncate text-[13px] text-muted">{tr(ROLE_LABELS[role])} · {data.settings["studio.name"]}</span>
                </span>
                <Icon name="right" size={14} className="text-muted/60" />
              </Link>
              <div className="card -mt-2 flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-[14px]! px-4 py-2.5">
                <span aria-hidden className="inline-flex size-[30px] shrink-0 items-center justify-center rounded-[8px] bg-[linear-gradient(160deg,#636366,#1d1d1f)] text-white">
                  <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"><circle cx="10" cy="10" r="6.5" /><path d="M10 3.5a6.5 6.5 0 0 1 0 13z" fill="currentColor" /></svg>
                </span>
                <span className="min-w-0 flex-1"><span className="block text-[14px] font-medium"><T>Apariencia</T></span><span className="block text-xs text-muted"><T>Solo para ti</T></span></span>
                <StaffThemeSwitch value={staff.theme} />
              </div>
              {groups.map((g, i) => (
                <ul key={i} className="card overflow-hidden rounded-[14px]! p-0!">
                  {g.map((t) => (
                    <li key={t.id} className="border-b border-line last:border-0">
                      <Link href={`/settings?topic=${t.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-fill/40">
                        <TopicIcon id={t.id} />
                        <span className="min-w-0 flex-1">
                          <span className="block text-[14px]"><T>{t.title}</T></span>
                          <span className="block truncate text-xs text-muted">{tr(look[t.id].blurb)}</span>
                        </span>
                        {!["mine", "studio", "logs"].includes(t.id) && <span className="hidden shrink-0 text-[13px] text-muted sm:block">{t.summary}</span>}
                        <Icon name="right" size={14} className="shrink-0 text-muted/60" />
                      </Link>
                      {t.id === "team" && teamDots.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pr-4 pb-3 pl-[3.75rem] text-xs text-muted">
                          {teamDots.map((a) => <span key={a.id} title={a.name} className="size-3 rounded-full" style={{ background: a.color }} />)}
                          <span className="ml-1.5"><T>color de cada artista en el calendario</T></span>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              ))}
            </nav>
          )}
        </div>
      )}
    </>
  );
}

/** The coloured square and line under each topic on the Ajustes list (Apple Settings style). */
const TOPIC_LOOK: Record<TopicId, { icon: IconName; color: string; blurb: string }> = {
  mine: { icon: "calendar", color: "#ff3b30", blurb: "Tu tiempo libre y tu calendario en el teléfono" },
  studio: { icon: "home", color: "#5856d6", blurb: "Nombre, dirección, colores, logo y usuarios" },
  team: { icon: "people", color: "#ff9500", blurb: "Artistas, comisiones, horarios y colores" },
  booking: { icon: "clock", color: "#007aff", blurb: "Servicios, duraciones, precios, anticipos y cancelaciones" },
  bridal: { icon: "heart", color: "#af52de", blurb: "Paquetes, traslados, plan de pagos y formulario de novias" },
  payments: { icon: "card", color: "#34c759", blurb: "Stripe, métodos aceptados, recibos y recordatorios de saldo" },
  messages: { icon: "inbox", color: "#00c7be", blurb: "Avisos a clientas, plantillas en español e inglés, borradores e IA" },
  logs: { icon: "chart", color: "#8e8e93", blurb: "Historial de cambios, correos, Instagram, WhatsApp y calendarios" },
};

function TopicIcon({ id, big }: { id: TopicId; big?: boolean }) {
  const l = TOPIC_LOOK[id];
  return (
    <span className={big ? "inline-flex size-11 shrink-0 items-center justify-center rounded-[11px] text-white" : "inline-flex size-[30px] shrink-0 items-center justify-center rounded-[8px] text-white"} style={{ background: l.color }} aria-hidden>
      <Icon name={l.icon} size={big ? 22 : 16} stroke={2} />
    </span>
  );
}

function Row({ row: r, tr, ret }: { row: SettingRow; tr: (t: string) => string; ret: string }) {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-medium">{tr(r.label)}</span>
        {r.hint && <span className="block break-words text-xs text-muted">{r.copy ? r.hint : tr(r.hint)}</span>}
      </span>
      {r.swatches && (
        <span className="flex gap-1" aria-hidden="true">
          {r.swatches.map((c, i) => <span key={i} className="size-3.5 rounded-full border border-line" style={{ background: c }} />)}
        </span>
      )}
      {r.value && <span className="max-w-[45%] text-right text-[13px] text-muted">{r.value}</span>}
    </>
  );
  if (r.toggle)
    return (
      <li className="flex min-h-14 items-center gap-4 border-b border-line px-4 py-2 last:border-0">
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
      <li className="flex min-h-14 items-center gap-4 border-b border-line px-4 py-2 last:border-0">
        {body}
        <a className="btn btn-sm" href={r.copy} target="_blank"><T>Abrir</T></a>
        <CopyButton text={r.copy} className="btn-sm" />
      </li>
    );
  return (
    <li className="border-b border-line last:border-0">
      <Link href={r.href!} className="flex min-h-14 items-center gap-4 px-4 py-2 hover:bg-fill/40">
        {body}
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-muted/60"><path d="M6 3.5 10.5 8 6 12.5" /></svg>
      </Link>
    </li>
  );
}
