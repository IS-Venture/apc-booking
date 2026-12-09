import Link from "next/link";
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { bridalInquiries, clients, destinations, type Stage } from "@/db/schema";
import { PageHeader, Flash, Badge, Tabs, Empty } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { createInquiryManual } from "./actions";
import { fmtDate } from "@/lib/format";
import { t } from "@/lib/i18n";
import { appUrl } from "@/lib/actions";
import { CopyButton } from "@/components/client";

const ACTIVE: Stage[] = ["new_inquiry", "quote_drafted", "quote_sent", "accepted", "deposit_paid", "balance_due", "paid_in_full"];
const CLOSED: Stage[] = ["wedding_done", "lost", "date_taken"];

export default async function BridesPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("brides");
  const sp = await searchParams;
  const view = sp.view === "closed" ? "closed" : sp.view === "dates" ? "dates" : "board";
  const stages = view === "closed" ? CLOSED : ACTIVE;
  const { rows, dests } = await asStaff(staff.id, async (tx) => ({
    dests: await tx.select({ id: destinations.id, name: destinations.name }).from(destinations).where(eq(destinations.active, true)).orderBy(asc(destinations.sort)),
    rows: await tx.select({ i: bridalInquiries, name: clients.fullName, dest: destinations.name }).from(bridalInquiries)
      .innerJoin(clients, eq(clients.id, bridalInquiries.clientId)).leftJoin(destinations, eq(destinations.id, bridalInquiries.destinationId))
      .where(and(
        view === "dates" ? inArray(bridalInquiries.stage, [...ACTIVE]) : inArray(bridalInquiries.stage, stages),
        sp.from ? gte(bridalInquiries.weddingDate, sp.from) : undefined, sp.to ? lte(bridalInquiries.weddingDate, sp.to) : undefined,
        sp.option ? eq(bridalInquiries.option, sp.option as "team") : undefined,
      ))
      .orderBy(asc(bridalInquiries.weddingDate)).limit(500),
  }));
  const byDate = new Map<string, typeof rows>();
  for (const r of rows) byDate.set(r.i.weddingDate, [...(byDate.get(r.i.weddingDate) ?? []), r]);
  const formUrl = appUrl("/novias");
  return (
    <>
      <PageHeader title="Novias" subtitle="De la solicitud a la boda. Cada tarjeta muestra la siguiente acción."
        actions={<><CopyButton text={formUrl} label="Copiar enlace del formulario" /><a href="/novias" target="_blank" className="btn">Ver formulario</a></>} />
      <Flash sp={sp} />
      <Tabs active={view} items={[{ key: "board", href: "/brides", label: "Tablero" }, { key: "dates", href: "/brides?view=dates", label: "Por fecha (interés)" }, { key: "closed", href: "/brides?view=closed", label: "Cerradas" }]} />
      <div className="mb-4 flex flex-wrap items-end gap-2">
      <form className="flex flex-wrap items-end gap-2 text-sm">
        <input type="hidden" name="view" value={view} />
        <label><span className="label">Desde</span><input type="date" name="from" defaultValue={sp.from} className="input" /></label>
        <label><span className="label">Hasta</span><input type="date" name="to" defaultValue={sp.to} className="input" /></label>
        <label><span className="label">Paquete</span><select name="option" defaultValue={sp.option ?? ""} className="input"><option value="">Todos</option><option value="ana_paula">Ana Paula</option><option value="team">Equipo</option></select></label>
        <button className="btn">Filtrar</button>
      </form>
        <details className="relative ml-auto">
          <summary className="btn cursor-pointer">+ Solicitud manual</summary>
          <form action={createInquiryManual} className="card absolute right-0 z-10 mt-2 grid w-80 gap-2 p-3">
            <input name="fullName" placeholder="Nombre de la novia" required className="input" />
            <input name="phone" placeholder="WhatsApp" className="input" />
            <input name="instagram" placeholder="@instagram" className="input" />
            <input name="email" type="email" placeholder="Correo" className="input" />
            <input type="date" name="weddingDate" required className="input" />
            <select name="option" className="input"><option value="team">Equipo APC</option><option value="ana_paula">Ana Paula</option></select>
            <select name="destinationId" className="input"><option value="">Destino…</option>{dests.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
            <input name="extraSocials" type="number" min={0} placeholder="Socials extra" className="input" />
            <SubmitButton className="btn-primary">Crear</SubmitButton>
          </form>
        </details>
      </div>
      {view === "dates" ? (
        byDate.size ? (
          <div className="card divide-y divide-line">
            {[...byDate.entries()].map(([date, list]) => (
              <div key={date} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="w-48 font-medium">{fmtDate(date, "EEE d MMM yyyy")}</div>
                <Badge tone={list.length > 1 ? "warn" : "neutral"}>{list.length} {list.length === 1 ? "interesada" : "interesadas"}</Badge>
                <div className="flex flex-1 flex-wrap gap-2">
                  {list.map(({ i, name }) => <Link key={i.id} href={`/brides/${i.id}`} className="badge border-line hover:bg-sand">{name} · {t("option", i.option)} · {t("stage", i.stage)}</Link>)}
                </div>
                <Link className="link text-xs" href={`/calendar?date=${date}&bridal=1`}>calendario</Link>
              </div>
            ))}
          </div>
        ) : <Empty>Sin solicitudes en ese rango.</Empty>
      ) : (
        <div className="flex gap-3 overflow-x-auto pb-4">
          {stages.map((st) => {
            const list = rows.filter((r) => r.i.stage === st);
            return (
              <div key={st} className="w-64 shrink-0">
                <div className="mb-2 flex items-center justify-between text-sm font-semibold"><span>{t("stage", st)}</span><span className="text-muted">{list.length}</span></div>
                <div className="space-y-2">
                  {list.map(({ i, name, dest }) => {
                    const sameDay = (byDate.get(i.weddingDate)?.length ?? 0) > 1;
                    const overdue = i.nextActionAt && +i.nextActionAt < Date.now();
                    return (
                      <Link key={i.id} href={`/brides/${i.id}`} className="card block p-3 text-sm hover:border-ink/30">
                        <div className="font-medium">{name}</div>
                        <div className="text-muted">{fmtDate(i.weddingDate, "d MMM yyyy")} · {t("option", i.option)}</div>
                        <div className="text-xs text-muted">{dest ?? i.destinationOther ?? "Destino por definir"}{i.extraSocials ? ` · ${i.extraSocials} socials` : ""}</div>
                        {sameDay && <div className="mt-1"><Badge tone="warn">otra novia ese día</Badge></div>}
                        {i.nextAction && <div className={`mt-1 text-xs ${overdue ? "text-bad" : "text-ink"}`}>→ {i.nextAction}</div>}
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
