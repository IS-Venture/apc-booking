import Link from "next/link";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lte, sql } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { artists, bridalInquiries, bridalInquiryArtists, clients, destinations, quotes, type Stage } from "@/db/schema";
import { PageHeader, Flash, Badge, Empty, clsx } from "@/components/ui";
import { Icon } from "@/components/icons";
import { brideNameSql } from "@/lib/bridal/bride-name";
import { money } from "@/lib/format";
import { apptVars } from "@/lib/colors";
import { SubmitButton, AutoSubmitSelect } from "@/components/client";
import { createInquiryManual } from "./actions";

import { appUrl } from "@/lib/actions";
import { CopyButton } from "@/components/client";
import { T, Opt } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";

const ACTIVE: Stage[] = ["new_inquiry", "quote_drafted", "quote_sent", "accepted", "deposit_paid", "balance_due"];
/** the archive: fully paid weddings still to happen, then the finished ones */
const CLOSED: Stage[] = ["paid_in_full", "wedding_done", "lost", "date_taken"];
/** weddings still ahead of us (the "Por fecha" view) */
const UPCOMING: Stage[] = [...ACTIVE, "paid_in_full"];
const STAGE_DOT: Record<Stage, string> = {
  new_inquiry: "bg-bad", quote_drafted: "bg-[#ff9500]", quote_sent: "bg-info", accepted: "bg-novia", deposit_paid: "bg-ok",
  balance_due: "bg-bad", paid_in_full: "bg-ok", wedding_done: "bg-muted", lost: "bg-muted", date_taken: "bg-muted",
};
const ARCHIVE: { label: string; stages: Stage[] }[] = [
  { label: "Pagadas completas", stages: ["paid_in_full"] }, { label: "Bodas realizadas", stages: ["wedding_done"] }, { label: "Perdidas o fecha ocupada", stages: ["lost", "date_taken"] },
];

const ini = (n: string) => { const p = n.split(" ").filter(Boolean); return (p.length > 1 ? p[0][0] + p[1][0] : n.slice(0, 2)).toUpperCase(); };

export default async function BridesPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("brides");
  const { tr, te, fd } = await getStaffI18n();
  const sp = await searchParams;
  const view = sp.view === "closed" ? "closed" : sp.view === "dates" ? "dates" : "board";
  const stages = view === "closed" ? CLOSED : ACTIVE;
  const artistFilter = sp.artist === "none" ? "none" : /^[0-9a-f-]{36}$/.test(sp.artist ?? "") ? sp.artist : "";
  const search = sp.q?.trim().slice(0, 80) ?? "";
  const { rows, dests, artistList, team, totals, counts } = await asStaff(staff.id, async (tx) => {
    const rows = await tx.select({ i: bridalInquiries, name: brideNameSql, dest: destinations.name, artist: artists.name, artistColor: artists.color }).from(bridalInquiries)
      .innerJoin(clients, eq(clients.id, bridalInquiries.clientId)).leftJoin(destinations, eq(destinations.id, bridalInquiries.destinationId))
      .leftJoin(artists, eq(artists.id, bridalInquiries.artistId))
      .where(and(
        view === "dates" ? inArray(bridalInquiries.stage, UPCOMING) : inArray(bridalInquiries.stage, stages),
        sp.from ? gte(bridalInquiries.weddingDate, sp.from) : undefined, sp.to ? lte(bridalInquiries.weddingDate, sp.to) : undefined,
        artistFilter === "none" ? isNull(bridalInquiries.artistId) : artistFilter ? eq(bridalInquiries.artistId, artistFilter) : undefined,
        search ? ilike(brideNameSql, `%${search.replace(/[\\%_]/g, (m) => `\\${m}`)}%`) : undefined,
      ))
      .orderBy(asc(bridalInquiries.weddingDate)).limit(500);
    const ids = rows.map((r) => r.i.id);
    return {
      rows,
      artistList: await tx.select({ id: artists.id, name: artists.name }).from(artists).where(eq(artists.active, true)).orderBy(asc(artists.sort), asc(artists.name)),
      dests: await tx.select({ id: destinations.id, name: destinations.name }).from(destinations).where(eq(destinations.active, true)).orderBy(asc(destinations.sort)),
      // the other artists on each wedding (socials and hair), for the avatars on the cards
      team: ids.length ? await tx.selectDistinct({ inquiryId: bridalInquiryArtists.inquiryId, name: artists.name, color: artists.color }).from(bridalInquiryArtists)
        .innerJoin(artists, eq(artists.id, bridalInquiryArtists.artistId)).where(inArray(bridalInquiryArtists.inquiryId, ids)) : [],
      // the latest live quote of each, for its total
      totals: ids.length ? await tx.selectDistinctOn([quotes.inquiryId], { inquiryId: quotes.inquiryId, total: quotes.totalCents }).from(quotes)
        .where(and(inArray(quotes.inquiryId, ids), inArray(quotes.status, ["draft", "sent", "accepted"]))).orderBy(quotes.inquiryId, desc(quotes.version)) : [],
      counts: await tx.select({ stage: bridalInquiries.stage, n: sql<number>`count(*)::int` }).from(bridalInquiries).groupBy(bridalInquiries.stage),
    };
  });
  const byDate = new Map<string, typeof rows>();
  for (const r of rows) byDate.set(r.i.weddingDate, [...(byDate.get(r.i.weddingDate) ?? []), r]);
  const teamOf = new Map<string, { name: string; color: string }[]>();
  for (const t of team) teamOf.set(t.inquiryId, [...(teamOf.get(t.inquiryId) ?? []), t]);
  const totalOf = new Map(totals.map((t) => [t.inquiryId, t.total]));
  const countOf = Object.fromEntries(counts.map((c) => [c.stage, c.n])) as Record<string, number>;
  const formUrl = appUrl("/novias");
  const today = fd(new Date(), "yyyy-MM-dd");
  const dayDiff = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000);
  const dueToday = (i: (typeof rows)[number]["i"]) => !!i.nextAction && !!i.nextActionAt && fd(i.nextActionAt, "yyyy-MM-dd") <= today;
  const future = rows.filter((r) => r.i.weddingDate >= today).length;
  const asking = rows.filter((r) => dueToday(r.i)).length;
  const q = (patch: Record<string, string | undefined>) => {
    const all: Record<string, string | undefined> = { view: sp.view, from: sp.from, to: sp.to, artist: sp.artist, q: sp.q, ...patch };
    const qs = new URLSearchParams(Object.entries(all).filter((e): e is [string, string] => !!e[1])).toString();
    return "/brides" + (qs ? `?${qs}` : "");
  };
  return (
    <>
      <PageHeader title="Novias"
        subtitle={view === "closed" ? tr("Archivo: pagadas completas, bodas realizadas y perdidas") : `${tr("{n} bodas futuras", { n: future })} · ${tr("{n} piden algo hoy", { n: asking })}`}
        actions={<>
          <div className="seg">
            <Link href={q({ view: undefined })} aria-current={view === "board" ? "page" : undefined}><T>Tablero</T></Link>
            <Link href={q({ view: "dates" })} aria-current={view === "dates" ? "page" : undefined}><T>Por fecha</T></Link>
          </div>
          <form action="/brides" className="flex flex-wrap items-center gap-2">
            {sp.view && <input type="hidden" name="view" value={sp.view} />}
            <label className="relative">
              <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted"><Icon name="search" size={14} /></span>
              <input type="search" name="q" defaultValue={search} placeholder={tr("Buscar novia")} aria-label={tr("Buscar novia")} className="h-8 w-44 rounded-lg border-0 bg-fill pr-3 pl-8 text-[13px] outline-none placeholder:text-muted focus:ring-2 focus:ring-primary/40" />
            </label>
            <AutoSubmitSelect name="artist" defaultValue={artistFilter} className="input h-8! w-auto! py-0! sm:text-[13px]!" aria-label={tr("Artista")}>
              <Opt value="">Todas las artistas</Opt><Opt value="none">Por asignar</Opt>{artistList.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </AutoSubmitSelect>
            <details className="relative">
              <summary className={clsx("btn btn-sm cursor-pointer list-none", (sp.from || sp.to) && "appt-chip-on")}><T>Fechas</T></summary>
              <div className="card absolute right-0 z-30 mt-2 grid w-64 gap-2 p-3 shadow-lg">
                <label><span className="label"><T>Desde</T></span><input type="date" name="from" defaultValue={sp.from} className="input" /></label>
                <label><span className="label"><T>Hasta</T></span><input type="date" name="to" defaultValue={sp.to} className="input" /></label>
                <button className="btn btn-primary"><T>Filtrar</T></button>
              </div>
            </details>
          </form>
          <CopyButton text={formUrl} label="Copiar enlace del formulario" />
          <details className="relative">
            <summary className="btn btn-primary cursor-pointer list-none"><Icon name="plus" size={14} stroke={2.4} /><T>Solicitud</T></summary>
            <form action={createInquiryManual} className="card absolute right-0 z-30 mt-2 grid w-[min(20rem,calc(100vw-2rem))] gap-2 p-3 shadow-lg">
              <div className="text-[13px] font-semibold"><T>+ Solicitud manual</T></div>
              <input name="fullName" placeholder={tr("Nombre de la novia")} required className="input" />
              <input name="phone" placeholder="WhatsApp" className="input" />
              <input name="instagram" placeholder="@instagram" className="input" />
              <input name="email" type="email" placeholder={tr("Correo")} className="input" />
              <input type="date" name="weddingDate" required className="input" />
              <select name="artistId" className="input" aria-label={tr("Artista")}><Opt value="">Cualquier artista (por asignar)</Opt>{artistList.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
              <select name="destinationId" className="input"><Opt value="">Destino…</Opt>{dests.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
              <input name="extraSocials" type="number" min={0} placeholder={tr("Sociales adicionales")} className="input" />
              <SubmitButton className="btn-primary"><T>Crear</T></SubmitButton>
              <a href="/novias" target="_blank" className="link text-center text-xs"><T>Ver formulario</T></a>
            </form>
          </details>
        </>} />
      <Flash sp={sp} />
      {view === "dates" ? (
        byDate.size ? (
          <div className="card divide-y divide-line">
            {[...byDate.entries()].map(([date, list]) => (
              <div key={date} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="w-full font-medium sm:w-48">{fd(date, "EEE d MMM yyyy")}</div>
                <Badge tone={list.length > 1 ? "warn" : "neutral"}>{list.length} {list.length === 1 ? <T>interesada</T> : <T>interesadas</T>}</Badge>
                <div className="flex flex-1 flex-wrap gap-2">
                  {list.map(({ i, name, artist }) => <Link key={i.id} href={`/brides/${i.id}`} className="badge border-line hover:bg-sand">{name} · {artist ?? tr("por asignar")} · {te("stage", i.stage)}</Link>)}
                </div>
                <Link className="link text-xs" href={`/calendar?date=${date}&bridal=1`}><T>calendario</T></Link>
              </div>
            ))}
          </div>
        ) : <Empty><T>Sin solicitudes en ese rango.</T></Empty>
      ) : (
        <div className="-mx-4 flex snap-x snap-mandatory scroll-px-4 items-start gap-3 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:scroll-px-6 sm:px-6 lg:mx-0 lg:snap-none lg:px-0">
          {stages.map((st) => {
            const list = rows.filter((r) => r.i.stage === st);
            const urgent = list.filter((r) => dueToday(r.i)).length;
            return (
              <section key={st} aria-label={te("stage", st)} className="w-[78vw] max-w-72 shrink-0 snap-start rounded-[14px] bg-fill/60 p-1.5 sm:w-[176px]">
                <div className="flex items-start gap-2 px-1.5 pt-1 pb-2 text-[13px] font-semibold">
                  <span className={clsx("mt-1.5 size-2 shrink-0 rounded-full", STAGE_DOT[st])} />
                  <span className="min-w-0 flex-1 leading-snug">{te("stage", st)}</span>
                  {urgent ? <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-bad px-1 text-[11px] text-white">{urgent}</span>
                    : <span className="text-[12px] font-normal text-muted tabular-nums">{list.length}</span>}
                </div>
                <div className="space-y-1.5">
                  {list.map(({ i, name, dest, artist, artistColor }) => {
                    const sameDay = (byDate.get(i.weddingDate)?.length ?? 0) > 1;
                    const due = dueToday(i);
                    const total = totalOf.get(i.id);
                    const avatars = [...(artist ? [{ name: artist, color: artistColor ?? "#8e8e93" }] : []), ...(teamOf.get(i.id) ?? []).filter((t) => t.name !== artist)].slice(0, 2);
                    const when = i.nextActionAt ? fd(i.nextActionAt, "yyyy-MM-dd") : null;
                    const ago = when ? dayDiff(today, when) : 0;
                    const whenText = !when ? "" : ago === 0 ? tr("hoy") : ago > 0 ? tr("hace {n} días", { n: ago }) : fd(i.nextActionAt, "d MMM");
                    return (
                      <Link key={i.id} href={`/brides/${i.id}`} data-testid="bride-card"
                        className={clsx("block rounded-xl bg-surface p-2.5 text-[13px] shadow-[0_1px_2px_rgb(0_0_0/0.06)] hover:shadow-md", due ? "ring-2 ring-bad" : sameDay ? "ring-2 ring-[#ffcc00]" : "ring-1 ring-line/60")}>
                        <div className="font-semibold">{name}</div>
                        <div className="text-muted">{fd(i.weddingDate, "d MMM yyyy")} · {dest ?? i.destinationOther ?? <T>destino por definir</T>}</div>
                        <div className="text-muted">
                          {!artist ? <span className="text-warn"><T>artista por asignar</T></span> : i.extraSocials ? tr("{n} sociales", { n: i.extraSocials }) : <T>Solo novia</T>}
                          {total ? ` · ${money(total)}` : ""}
                        </div>
                        <div className="mt-2 flex items-end gap-1.5">
                          <span className={clsx("min-w-0 rounded-[6px] px-1.5 py-0.5 text-[11px] leading-tight font-semibold",
                            sameDay && !due ? "bg-[#ffcc00]/25 text-[#8a6d00] dark:text-[#ffd60a]" : due ? "bg-bad/12 text-bad" : i.nextAction ? "bg-fill text-ink/75" : "bg-ok/12 text-ok")}>
                            {sameDay && !due ? <T>Otra novia ese día</T> : i.nextAction ? <><T>{i.nextAction}</T>{whenText ? ` · ${whenText}` : ""}</> : <T>Al día</T>}
                          </span>
                          <span className="ml-auto flex shrink-0 -space-x-1.5">
                            {avatars.map((x) => <span key={x.name} title={x.name} className="avatar-s inline-flex size-[22px] items-center justify-center rounded-full text-[9px] font-semibold" style={apptVars(x.color)}>{ini(x.name)}</span>)}
                          </span>
                        </div>
                      </Link>
                    );
                  })}
                  {!list.length && <div className="rounded-xl border border-dashed border-line p-3 text-center text-xs text-muted">—</div>}
                </div>
              </section>
            );
          })}
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2 text-[13px]">
        {view === "closed" ? <Link href={q({ view: undefined })} className="btn btn-sm"><T>← Tablero</T></Link> : <>
          <span className="text-muted"><T>Archivo:</T></span>
          {ARCHIVE.map((x) => <Link key={x.label} href={q({ view: "closed" })} className="btn btn-sm"><T>{x.label}</T> · {x.stages.reduce((n, st) => n + (countOf[st] ?? 0), 0)}</Link>)}
        </>}
        {view !== "dates" && <span className="ml-auto text-xs text-muted"><T>Borde rojo = acción hoy o atrasada · borde amarillo = otra novia ese día</T></span>}
      </div>
    </>
  );
}
