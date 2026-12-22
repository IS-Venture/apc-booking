import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, ilike, ne, or } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { appointments, artists, bridalInquiries, clients, conversations, paymentInstallments, payments, services } from "@/db/schema";
import { PageHeader, Flash, Card, Empty, clsx } from "@/components/ui";
import { Icon, type IconName } from "@/components/icons";
import { apptVars } from "@/lib/colors";
import { igLink, waLink } from "@/lib/messaging/rules";
import { SubmitButton } from "@/components/client";
import { saveClient, mergeClient } from "../actions";
import { money } from "@/lib/format";
import { T, Opt } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { getSettings, howFoundLabel } from "@/lib/settings";
import { installmentLabel } from "@/lib/payments/labels";
import { serviceNameIn } from "@/lib/calendar";

export default async function ClientPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const staff = await requireStaff("clients");
  const { tr, te, fd, fdt, locale } = await getStaffI18n();
  const d = await asStaff(staff.id, async (tx) => {
    const [c] = await tx.select().from(clients).where(eq(clients.id, id));
    if (!c) return null;
    const q = (sp.dup ?? "").trim();
    return {
      c, settings: await getSettings(tx),
      appts: await tx.select({ a: appointments, s: serviceNameIn(locale), artist: artists.name, color: artists.color }).from(appointments)
        .leftJoin(services, eq(services.id, appointments.serviceId)).leftJoin(artists, eq(artists.id, appointments.artistId))
        .where(eq(appointments.clientId, id)).orderBy(desc(appointments.startsAt)).limit(100),
      inquiries: (await tx.select({ i: bridalInquiries, artist: artists.name }).from(bridalInquiries).leftJoin(artists, eq(artists.id, bridalInquiries.artistId))
        .where(eq(bridalInquiries.clientId, id)).orderBy(desc(bridalInquiries.createdAt))).map((r) => ({ ...r.i, artistName: r.artist })),
      convs: await tx.select().from(conversations).where(eq(conversations.clientId, id)).orderBy(desc(conversations.updatedAt)),
      inst: can(staff, "payments.view") ? await tx.select().from(paymentInstallments).where(eq(paymentInstallments.clientId, id)).orderBy(asc(paymentInstallments.dueDate)) : [],
      pays: can(staff, "payments.view") ? await tx.select().from(payments).where(eq(payments.clientId, id)).orderBy(desc(payments.receivedAt)) : [],
      dupCandidates: q ? await tx.select().from(clients).where(and(ne(clients.id, id), or(ilike(clients.fullName, `%${q}%`), ilike(clients.phoneE164, `%${q.replace(/\D/g, "") || "x"}%`), ilike(clients.instagramHandle, `%${q.replace(/^@/, "")}%`)))).limit(10) : [],
    };
  });
  if (!d) notFound();
  const { c } = d;
  const paid = d.pays.reduce((s, p) => s + p.amountCents, 0);
  const openInst = d.inst.filter((i) => i.status !== "void" && i.status !== "paid" && i.ownerType !== "quote");
  const owed = openInst.reduce((s, i) => s + i.amountCents - i.paidCents, 0);
  const late = openInst.some((i) => i.status === "overdue");
  const counted = d.appts.filter(({ a }) => !a.bridalBookingId);
  const noShows = counted.filter(({ a }) => a.status === "no_show").length;
  const cancelled = counted.filter(({ a }) => a.status === "cancelled").length;
  // her usual artist: the one she sees most
  const byArtist = new Map<string, { name: string; color: string; n: number }>();
  for (const { a, artist, color } of counted) if (artist && a.status !== "cancelled") byArtist.set(artist, { name: artist, color: color ?? "#8e8e93", n: (byArtist.get(artist)?.n ?? 0) + 1 });
  const usual = [...byArtist.values()].sort((x, y) => y.n - x.n)[0];
  const ini = (n: string) => { const p = n.replace(/[^\p{L} ]/gu, "").split(" ").filter(Boolean); return (p.length > 1 ? p[0][0] + p[1][0] : n.slice(0, 2)).toUpperCase(); };
  const conv = d.convs[0];
  const collectAt = openInst.find((i) => i.ownerType === "appointment");
  const actions: { href: string; label: string; icon: IconName; external?: boolean }[] = [
    ...(conv && can(staff, "inbox") ? [{ href: `/inbox/${conv.id}`, label: "Chat", icon: "inbox" as const }] : []),
    ...(c.phoneE164 ? [{ href: waLink(c.phoneE164), label: "WhatsApp", icon: "send" as const, external: true }] : []),
    ...(c.instagramHandle ? [{ href: igLink(c.instagramHandle), label: "Instagram", icon: "send" as const, external: true }] : []),
    ...(can(staff, "calendar.edit") ? [{ href: `/calendar/new?client=${c.id}`, label: "Nueva cita", icon: "calendar" as const }] : []),
    ...(c.email ? [{ href: `mailto:${c.email}`, label: "Correo", icon: "person" as const, external: true }] : []),
    ...(collectAt && can(staff, "payments.record") ? [{ href: `/calendar/${collectAt.ownerId}?cobrar=1#cobrar`, label: "Cobrar", icon: "dollar" as const }] : []),
  ];
  const row = "flex items-center gap-3 border-b border-line px-4 py-2.5 text-[13px] last:border-0";
  const field = "flex items-center gap-4 border-b border-line px-4 py-1.5 text-[13px] last:border-0";
  const fkey = "w-24 shrink-0 text-muted";
  const finput = "min-w-0 flex-1 bg-transparent py-1 outline-none focus:text-ink";
  const chip = "rounded-[6px] px-1.5 py-0.5 text-[11px] font-semibold";
  const statusPill = (st: string) => clsx(chip, st === "completed" ? "bg-ok/12 text-ok" : st === "cancelled" || st === "no_show" ? "bg-fill text-ink/60" : st === "held" ? "bg-warn/12 text-warn" : "bg-info/12 text-info");
  return (
    <>
      <PageHeader title={c.fullName} subtitle="Clientes"
        actions={<>
          <Link className="btn btn-sm size-8 p-0!" href="/clients" aria-label={tr("← Clientes")} title={tr("← Clientes")}><Icon name="left" size={15} /></Link>
          <a className="btn" href="#datos"><T>Editar</T></a>
        </>} />
      <Flash sp={sp} />
      <div className="card mb-5 px-4 pt-6 pb-5 text-center">
        <span className="inline-flex size-20 items-center justify-center rounded-full bg-[#ff9500]/20 text-[28px] font-semibold text-[#b25000] dark:text-[#ffb340]">{ini(c.fullName)}</span>
        <h2 className="mt-2 text-[26px] font-bold tracking-tight">{c.fullName}</h2>
        <div className="mt-1.5 flex flex-wrap justify-center gap-1.5">
          {c.phoneE164 && <span className={clsx(chip, "bg-ok/12 text-ok")}>WhatsApp</span>}
          {c.instagramHandle && <span className={clsx(chip, "bg-[#E1306C]/12 text-[#c1124f] dark:text-[#ff6b9d]")}>Instagram</span>}
          {d.inquiries.length > 0 && <span className={clsx(chip, "bg-novia/12 text-novia")}><T>novia</T></span>}
          <span className={clsx(chip, "bg-fill text-ink/75")}>{tr("clienta desde {date}", { date: fd(c.createdAt, "MMM yyyy") })}</span>
          {c.source && <span className={clsx(chip, "bg-fill text-ink/75")}>{tr("origen: {source}", { source: howFoundLabel(d.settings, c.source, locale) })}</span>}
          {c.tags.map((t) => <span key={t} className={clsx(chip, "bg-fill text-ink/75")}>{tr(t)}</span>)}
        </div>
        {actions.length > 0 && (
          <div className="mt-4 flex flex-wrap justify-center gap-5">
            {actions.map((x) => {
              const body = <><span className="inline-flex size-10 items-center justify-center rounded-full bg-primary text-white group-hover:brightness-95"><Icon name={x.icon} size={17} /></span><T>{x.label}</T></>;
              const cls = "group flex w-16 flex-col items-center gap-1 text-[11px] text-accent";
              // in-app pages through Link, so Nueva cita opens as a pop-up; WhatsApp, Instagram and email links stay plain
              return x.href.startsWith("/")
                ? <Link key={x.label} href={x.href} className={cls}>{body}</Link>
                : <a key={x.label} href={x.href} target={x.external ? "_blank" : undefined} rel={x.external ? "noopener" : undefined} className={cls}>{body}</a>;
            })}
          </div>
        )}
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card rounded-[18px]! px-4 py-3.5"><div className="text-xs text-muted"><T>Citas</T></div><div className="text-[26px] leading-tight font-bold tabular-nums">{counted.length}</div><div className="text-xs text-muted">{tr("{n} faltas", { n: noShows })} · {tr("{n} canceladas", { n: cancelled })}</div></div>
        {can(staff, "payments.view") && <>
          <div className="card rounded-[18px]! px-4 py-3.5"><div className="text-xs text-muted"><T>Total pagado</T></div><div className="text-[26px] leading-tight font-bold tabular-nums">{money(paid)}</div><div className="text-xs text-muted">{d.pays.length ? tr("desde {year}", { year: fd(d.pays[d.pays.length - 1].receivedAt, "yyyy") }) : <T>Sin pagos.</T>}</div></div>
          <div className={clsx("card rounded-[18px]! px-4 py-3.5", owed > 0 && "bg-bad/10!")}><div className={clsx("text-xs", owed > 0 ? "font-semibold text-bad" : "text-muted")}><T>Saldo pendiente</T></div><div className={clsx("text-[26px] leading-tight font-bold tabular-nums", owed > 0 && "text-bad")}>{money(owed)}</div><div className={clsx("text-xs", owed > 0 ? "text-bad" : "text-muted")}>{owed > 0 ? (late ? <T>vencido</T> : tr("{n} pagos abiertos", { n: openInst.length })) : <T>al día</T>}</div></div>
        </>}
        <div className="card rounded-[18px]! px-4 py-3.5"><div className="text-xs text-muted"><T>Su artista</T></div>
          {usual ? <><div className="mt-1 flex items-center gap-2"><span className="avatar-s inline-flex size-7 items-center justify-center rounded-full text-[10px] font-semibold" style={apptVars(usual.color)}>{ini(usual.name)}</span><span className="text-[15px] font-semibold">{usual.name}</span></div><div className="mt-1 text-xs text-muted">{tr("{n} de {total} citas", { n: usual.n, total: counted.length })}</div></> : <div className="mt-1 text-sm text-muted">—</div>}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_420px]">
        <div className="min-w-0 space-y-6">
          {d.inquiries.length > 0 && (
            <Card title="Bodas" className="[&>div:last-child]:p-0!">
              {d.inquiries.map((i) => (
                <Link key={i.id} className={clsx(row, "hover:bg-fill/40")} href={`/brides/${i.id}`}>
                  <span className="w-24 shrink-0 font-semibold">{fd(i.weddingDate, "d MMM yyyy")}</span>
                  <span className="min-w-0 flex-1">{i.artistName ?? tr("artista por asignar")}</span>
                  <span className={clsx(chip, "bg-novia/12 text-novia")}>{te("stage", i.stage)}</span>
                  <span className="text-muted/60"><Icon name="right" size={14} /></span>
                </Link>
              ))}
            </Card>
          )}
          <Card title={tr("Citas ({n})", { n: d.appts.length })} className="[&>div:last-child]:p-0!" actions={can(staff, "calendar.edit") && <Link className="text-accent" href={`/calendar/new?client=${c.id}`}><T>Nueva cita</T></Link>}>
            {d.appts.length ? d.appts.map(({ a, s, artist, color }) => (
              <Link key={a.id} className={clsx(row, "hover:bg-fill/40")} href={`/calendar/${a.id}`}>
                <span className="w-16 shrink-0 font-semibold">{fd(a.startsAt, "d MMM")}<span className="block text-[11px] font-normal text-muted">{fd(a.startsAt, "yyyy")}</span></span>
                {artist && <span className="appt-c shrink-0 rounded-[6px] px-1.5 py-0.5 text-[11px] font-semibold shadow-none!" style={apptVars(color ?? "#8e8e93")}>{artist}</span>}
                <span className="min-w-0 flex-1 truncate">{a.bridalBookingId ? <T>Boda</T> : s ?? "—"} · {fdt(a.startsAt, "HH:mm")}{a.notes ? <span className="text-muted"> · {a.notes}</span> : null}</span>
                <span className={statusPill(a.status)}>{te("appointmentStatus", a.status)}</span>
                <span className="text-muted/60"><Icon name="right" size={14} /></span>
              </Link>
            )) : <div className="p-4"><Empty><T>Sin citas.</T></Empty></div>}
          </Card>
          {can(staff, "payments.view") && (
            <Card title="Pagos" className="[&>div:last-child]:p-0!">
              {d.pays.length ? d.pays.map((p) => (
                <div key={p.id} className={row}>
                  <span className="w-16 shrink-0 text-muted">{fd(p.receivedAt, "d MMM")}</span>
                  <span className="min-w-0 flex-1 truncate">{te("method", p.method)}{p.reference ? <span className="text-muted"> · {p.reference}</span> : null}</span>
                  <span className="font-semibold tabular-nums">{money(p.amountCents, p.currency)}</span>
                  {p.receiptFile ? <a className="w-24 text-right text-accent" href={`/api/receipts/${p.receiptFile}`} target="_blank"><T>Comprobante</T></a> : <span className="w-24" />}
                </div>
              )) : <div className="p-4"><Empty><T>Sin pagos.</T></Empty></div>}
              {openInst.map((i) => (
                <div key={i.id} className={clsx(row, "bg-bad/[0.04]")}>
                  <span className="w-16 shrink-0 text-muted">{fd(i.dueDate, "d MMM")}</span>
                  <span className="min-w-0 flex-1 truncate">{installmentLabel(i, locale)} <span className={clsx(chip, i.status === "overdue" ? "bg-bad/12 text-bad" : "bg-fill text-ink/75")}>{te("installmentStatus", i.status)}</span></span>
                  <span className="font-semibold text-bad tabular-nums">{money(i.amountCents - i.paidCents, i.currency)}</span>
                  <span className="w-24" />
                </div>
              ))}
            </Card>
          )}
          {can(staff, "inbox") && (
            <Card title="Conversaciones" className="[&>div:last-child]:p-0!">
              {d.convs.length ? d.convs.map((v) => (
                <Link key={v.id} className={clsx(row, "hover:bg-fill/40")} href={`/inbox/${v.id}`}>
                  <span className={clsx(chip, "shrink-0", v.channel === "whatsapp" ? "bg-ok/12 text-ok" : "bg-[#E1306C]/12 text-[#c1124f] dark:text-[#ff6b9d]")}>{v.channel === "whatsapp" ? "WhatsApp" : "Instagram"}</span>
                  <span className="min-w-0 flex-1 truncate">{v.lastMessagePreview ? `“${v.lastMessagePreview}”` : "—"}</span>
                  <span className="shrink-0 text-xs text-muted">{v.lastInboundAt ? fdt(v.lastInboundAt, "d MMM HH:mm") : ""}</span>
                  <span className="text-muted/60"><Icon name="right" size={14} /></span>
                </Link>
              )) : <div className="p-4"><Empty><T>Sin conversaciones.</T></Empty></div>}
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <Card title="Datos" id="datos" className="[&>div:last-child]:p-0!" actions={<button form="client-form" className="text-accent hover:underline"><T>Guardar</T></button>}>
            <form action={saveClient} id="client-form">
              <input type="hidden" name="id" value={c.id} />
              <label className={field}><span className={fkey}><T>Nombre</T></span><input name="fullName" defaultValue={c.fullName} className={finput} /></label>
              <label className={field}><span className={fkey}><T>Teléfono</T></span><input name="phone" defaultValue={c.phoneE164 ?? ""} placeholder="WhatsApp" className={finput} /></label>
              <label className={field}><span className={fkey}><T>Correo</T></span><input name="email" type="email" defaultValue={c.email ?? ""} className={finput} /></label>
              <label className={field}><span className={fkey}>Instagram</span><input name="instagram" defaultValue={c.instagramHandle ? `@${c.instagramHandle}` : ""} placeholder="@" className={finput} /></label>
              <label className={field}><span className={fkey}><T>Idioma</T></span><select name="language" defaultValue={c.language} className={clsx(finput, "cursor-pointer")}><Opt value="es">Español</Opt><Opt value="en">Inglés</Opt></select></label>
              <label className={field}><span className={fkey}><T>Etiquetas</T></span><input name="tags" defaultValue={c.tags.join(", ")} placeholder={tr("separadas por coma")} className={finput} /></label>
              <label className={clsx(field, "items-start")}><span className={clsx(fkey, "pt-1")}><T>Notas</T></span><textarea name="notes" rows={3} defaultValue={c.notes ?? ""} placeholder={tr("Notas (alergias, tipo de piel, preferencias)")} className={clsx(finput, "resize-y")} /></label>
              <div className="px-4 py-2.5"><SubmitButton className="btn-primary btn-sm"><T>Guardar</T></SubmitButton></div>
            </form>
          </Card>
          <p className="-mt-4 px-1 text-xs text-muted"><T>El idioma decide en qué idioma le llegan correos y cotizaciones.</T></p>

          <Card title="Unir duplicado" className="scroll-mt-20" id="unir">
            <p className="mb-2 text-xs text-muted"><T>Si la misma persona tiene dos fichas (p. ej. una de Instagram y otra de WhatsApp), búscala y únela a esta. Todo su historial pasa aquí.</T></p>
            <form className="flex gap-2"><input name="dup" defaultValue={sp.dup} placeholder={tr("Nombre, teléfono o @")} className="input" /><button className="btn"><T>Buscar</T></button></form>
            <ul className="mt-2 divide-y divide-line">
              {d.dupCandidates.map((x) => (
                <li key={x.id} className="flex items-center justify-between py-2 text-sm">
                  <span>{x.fullName} <span className="text-muted">{x.phoneE164 ?? ""} {x.instagramHandle ? `@${x.instagramHandle}` : ""}</span></span>
                  <form action={mergeClient}><input type="hidden" name="into" value={c.id} /><input type="hidden" name="from" value={x.id} /><SubmitButton className="btn-sm" confirm={tr("¿Unir a {name} en esta ficha? No se puede deshacer.", { name: x.fullName })}><T>Unir aquí</T></SubmitButton></form>
                </li>
              ))}
              {sp.dup && !d.dupCandidates.length && <li className="py-2 text-sm text-muted"><T>Sin coincidencias.</T></li>}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
