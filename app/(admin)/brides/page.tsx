import Link from "next/link";
import { and, asc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { artists, bridalInquiries, clients, destinations, type Stage } from "@/db/schema";
import { PageHeader, Flash, Badge, Tabs, Empty } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { createInquiryManual } from "./actions";

import { appUrl } from "@/lib/actions";
import { CopyButton } from "@/components/client";
import { T, Opt } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";

const ACTIVE: Stage[] = ["new_inquiry", "quote_drafted", "quote_sent", "accepted", "deposit_paid", "balance_due", "paid_in_full"];
const CLOSED: Stage[] = ["wedding_done", "lost", "date_taken"];

export default async function BridesPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("brides");
  const { tr, te, fd } = await getStaffI18n();
  const sp = await searchParams;
  const view = sp.view === "closed" ? "closed" : sp.view === "dates" ? "dates" : "board";
  const stages = view === "closed" ? CLOSED : ACTIVE;
  const artistFilter = sp.artist === "none" ? "none" : /^[0-9a-f-]{36}$/.test(sp.artist ?? "") ? sp.artist : "";
  const { rows, dests, artistList } = await asStaff(staff.id, async (tx) => ({
    artistList: await tx.select({ id: artists.id, name: artists.name }).from(artists).where(eq(artists.active, true)).orderBy(asc(artists.sort), asc(artists.name)),
    dests: await tx.select({ id: destinations.id, name: destinations.name }).from(destinations).where(eq(destinations.active, true)).orderBy(asc(destinations.sort)),
    rows: await tx.select({ i: bridalInquiries, name: clients.fullName, dest: destinations.name, artist: artists.name }).from(bridalInquiries)
      .innerJoin(clients, eq(clients.id, bridalInquiries.clientId)).leftJoin(destinations, eq(destinations.id, bridalInquiries.destinationId))
      .leftJoin(artists, eq(artists.id, bridalInquiries.artistId))
      .where(and(
        view === "dates" ? inArray(bridalInquiries.stage, [...ACTIVE]) : inArray(bridalInquiries.stage, stages),
        sp.from ? gte(bridalInquiries.weddingDate, sp.from) : undefined, sp.to ? lte(bridalInquiries.weddingDate, sp.to) : undefined,
        artistFilter === "none" ? isNull(bridalInquiries.artistId) : artistFilter ? eq(bridalInquiries.artistId, artistFilter) : undefined,
      ))
      .orderBy(asc(bridalInquiries.weddingDate)).limit(500),
  }));
  const byDate = new Map<string, typeof rows>();
  for (const r of rows) byDate.set(r.i.weddingDate, [...(byDate.get(r.i.weddingDate) ?? []), r]);
  const formUrl = appUrl("/novias");
  return (
    <>
      <PageHeader title="Novias" subtitle="De la solicitud a la boda. Cada tarjeta muestra la siguiente acción."
        actions={<><CopyButton text={formUrl} label="Copiar enlace del formulario" /><a href="/novias" target="_blank" className="btn"><T>Ver formulario</T></a></>} />
      <Flash sp={sp} />
      <Tabs active={view} items={[{ key: "board", href: "/brides", label: "Tablero" }, { key: "dates", href: "/brides?view=dates", label: "Por fecha (interés)" }, { key: "closed", href: "/brides?view=closed", label: "Cerradas" }]} />
      <div className="mb-4 flex flex-wrap items-end gap-2">
      <form className="flex flex-wrap items-end gap-2 text-sm">
        <input type="hidden" name="view" value={view} />
        <label><span className="label"><T>Desde</T></span><input type="date" name="from" defaultValue={sp.from} className="input" /></label>
        <label><span className="label"><T>Hasta</T></span><input type="date" name="to" defaultValue={sp.to} className="input" /></label>
        <label><span className="label"><T>Artista</T></span><select name="artist" defaultValue={artistFilter} className="input"><Opt value="">Todas</Opt><Opt value="none">Por asignar</Opt>{artistList.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <button className="btn"><T>Filtrar</T></button>
      </form>
        <details className="relative ml-auto">
          <summary className="btn cursor-pointer"><T>+ Solicitud manual</T></summary>
          <form action={createInquiryManual} className="card absolute right-0 z-10 mt-2 grid w-[min(20rem,calc(100vw-2rem))] gap-2 p-3 shadow-lg">
            <input name="fullName" placeholder={tr("Nombre de la novia")} required className="input" />
            <input name="phone" placeholder="WhatsApp" className="input" />
            <input name="instagram" placeholder="@instagram" className="input" />
            <input name="email" type="email" placeholder={tr("Correo")} className="input" />
            <input type="date" name="weddingDate" required className="input" />
            <select name="artistId" className="input" aria-label={tr("Artista")}><Opt value="">Cualquier artista (por asignar)</Opt>{artistList.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
            <select name="destinationId" className="input"><Opt value="">Destino…</Opt>{dests.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
            <input name="extraSocials" type="number" min={0} placeholder={tr("Socials adicionales")} className="input" />
            <SubmitButton className="btn-primary"><T>Crear</T></SubmitButton>
          </form>
        </details>
      </div>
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
        <div className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:scroll-px-6 sm:px-6 lg:mx-0 lg:snap-none lg:px-0">
          {stages.map((st) => {
            const list = rows.filter((r) => r.i.stage === st);
            return (
              <div key={st} className="w-[78vw] max-w-72 shrink-0 snap-start sm:w-64">
                <div className="mb-2 flex items-center justify-between text-sm font-semibold"><span>{te("stage", st)}</span><span className="text-muted">{list.length}</span></div>
                <div className="space-y-2">
                  {list.map(({ i, name, dest, artist }) => {
                    const sameDay = (byDate.get(i.weddingDate)?.length ?? 0) > 1;
                    const overdue = i.nextActionAt && +i.nextActionAt < Date.now();
                    return (
                      <Link key={i.id} href={`/brides/${i.id}`} className="card block p-3 text-sm hover:border-ink/30">
                        <div className="font-medium">{name}</div>
                        <div className="text-muted">{fd(i.weddingDate, "d MMM yyyy")} · {artist ?? <span className="text-warn"><T>artista por asignar</T></span>}</div>
                        <div className="text-xs text-muted">{dest ?? i.destinationOther ?? <T>Destino por definir</T>}{i.extraSocials ? ` · ${i.extraSocials} socials` : ""}</div>
                        {sameDay && <div className="mt-1"><Badge tone="warn"><T>otra novia ese día</T></Badge></div>}
                        {i.nextAction && <div className={`mt-1 text-xs ${overdue ? "text-bad" : "text-ink"}`}>→ <T>{i.nextAction}</T></div>}
                      </Link>
                    );
                  })}
                  {!list.length && <div className="rounded-md border border-dashed border-line p-3 text-center text-xs text-muted">—</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
