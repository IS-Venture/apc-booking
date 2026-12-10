import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, ilike, ne, or } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { appointments, artists, bridalInquiries, clients, conversations, paymentInstallments, payments, services } from "@/db/schema";
import { PageHeader, Flash, Card, Badge, Empty } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { saveClient, mergeClient } from "../actions";
import { money } from "@/lib/format";
import { chatsFor } from "@/lib/clients/chats";
import { ChatLinks } from "@/components/chat-links";
import { T, Opt } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";

export default async function ClientPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const staff = await requireStaff("clients");
  const { tr, te, fd, fdt } = await getStaffI18n();
  const d = await asStaff(staff.id, async (tx) => {
    const [c] = await tx.select().from(clients).where(eq(clients.id, id));
    if (!c) return null;
    const q = (sp.dup ?? "").trim();
    return {
      c,
      appts: await tx.select({ a: appointments, s: services.nameEs, artist: artists.name }).from(appointments)
        .leftJoin(services, eq(services.id, appointments.serviceId)).leftJoin(artists, eq(artists.id, appointments.artistId))
        .where(eq(appointments.clientId, id)).orderBy(desc(appointments.startsAt)).limit(100),
      inquiries: (await tx.select({ i: bridalInquiries, artist: artists.name }).from(bridalInquiries).leftJoin(artists, eq(artists.id, bridalInquiries.artistId))
        .where(eq(bridalInquiries.clientId, id)).orderBy(desc(bridalInquiries.createdAt))).map((r) => ({ ...r.i, artistName: r.artist })),
      convs: await tx.select().from(conversations).where(eq(conversations.clientId, id)).orderBy(desc(conversations.updatedAt)),
      chats: can(staff.role, "inbox") ? (await chatsFor(tx, [id]))[id] : undefined,
      inst: can(staff.role, "payments.view") ? await tx.select().from(paymentInstallments).where(eq(paymentInstallments.clientId, id)).orderBy(asc(paymentInstallments.dueDate)) : [],
      pays: can(staff.role, "payments.view") ? await tx.select().from(payments).where(eq(payments.clientId, id)).orderBy(desc(payments.receivedAt)) : [],
      dupCandidates: q ? await tx.select().from(clients).where(and(ne(clients.id, id), or(ilike(clients.fullName, `%${q}%`), ilike(clients.phoneE164, `%${q.replace(/\D/g, "") || "x"}%`), ilike(clients.instagramHandle, `%${q.replace(/^@/, "")}%`)))).limit(10) : [],
    };
  });
  if (!d) notFound();
  const { c } = d;
  const paid = d.pays.reduce((s, p) => s + p.amountCents, 0);
  const owed = d.inst.filter((i) => i.status !== "void").reduce((s, i) => s + i.amountCents - i.paidCents, 0);
  return (
    <>
      <PageHeader title={c.fullName} subtitle={`Desde ${fd(c.createdAt)}${c.source ? ` · origen: ${c.source}` : ""}`} actions={<><ChatLinks phone={c.phoneE164} instagram={c.instagramHandle} chats={d.chats} inbox={can(staff.role, "inbox")} /><Link className="btn" href="/clients"><T>← Clientes</T></Link></>} />
      <Flash sp={sp} />
      <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
        <div className="space-y-4">
          <Card title="Datos">
            <form action={saveClient} className="grid gap-2">
              <input type="hidden" name="id" value={c.id} />
              <label><span className="label"><T>Nombre</T></span><input name="fullName" defaultValue={c.fullName} className="input" /></label>
              <label><span className="label">WhatsApp</span><input name="phone" defaultValue={c.phoneE164 ?? ""} className="input" /></label>
              <label><span className="label">Instagram</span><input name="instagram" defaultValue={c.instagramHandle ? `@${c.instagramHandle}` : ""} className="input" /></label>
              <label><span className="label"><T>Correo</T></span><input name="email" type="email" defaultValue={c.email ?? ""} className="input" /></label>
              <label><span className="label"><T>Etiquetas (separadas por coma)</T></span><input name="tags" defaultValue={c.tags.join(", ")} className="input" /></label>
              <label><span className="label"><T>Idioma para correos y cotizaciones</T></span><select name="language" defaultValue={c.language} className="input"><Opt value="es">Español</Opt><Opt value="en">Inglés</Opt></select></label>
              <label><span className="label"><T>Notas (alergias, tipo de piel, preferencias)</T></span><textarea name="notes" rows={4} defaultValue={c.notes ?? ""} className="input" /></label>
              <SubmitButton className="btn-primary"><T>Guardar</T></SubmitButton>
            </form>
            <div className="mt-3 flex flex-wrap gap-2 text-sm">
              {can(staff.role, "calendar.edit") && <Link className="btn btn-sm" href={`/calendar/new?client=${c.id}`}><T>Nueva cita</T></Link>}
            </div>
          </Card>
          <Card title="Unir duplicado" className="scroll-mt-6" id="unir">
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
        <div className="space-y-4">
          {d.inquiries.length > 0 && (
            <Card title="Bodas">
              <ul className="divide-y divide-line">
                {d.inquiries.map((i) => (
                  <li key={i.id} className="flex items-center justify-between py-2 text-sm">
                    <Link className="link" href={`/brides/${i.id}`}>{fd(i.weddingDate)} · {i.artistName ?? tr("artista por asignar")}</Link>
                    <Badge tone="accent">{te("stage", i.stage)}</Badge>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card title={`Citas (${d.appts.length})`}>
            {d.appts.length ? (
              <div className="table-wrap"><table className="table"><tbody>
                {d.appts.map(({ a, s, artist }) => (
                  <tr key={a.id}>
                    <td><Link className="link" href={`/calendar/${a.id}`}>{fdt(a.startsAt)}</Link></td>
                    <td>{a.bridalBookingId ? <T>Boda</T> : s ?? "—"}</td><td>{artist}</td>
                    <td><Badge tone={a.status === "cancelled" || a.status === "no_show" ? "bad" : a.status === "held" ? "warn" : "ok"}>{te("appointmentStatus", a.status)}</Badge></td>
                    <td className="max-w-xs truncate text-muted">{a.notes}</td>
                  </tr>
                ))}
              </tbody></table></div>
            ) : <Empty><T>Sin citas.</T></Empty>}
          </Card>
          {can(staff.role, "payments.view") && (
            <Card title={`Pagos · recibido ${money(paid)} · pendiente ${money(owed)}`}>
              {d.pays.length ? (
                <div className="table-wrap"><table className="table"><tbody>
                  {d.pays.map((p) => (
                    <tr key={p.id}><td>{fd(p.receivedAt)}</td><td>{money(p.amountCents, p.currency)}</td><td>{te("method", p.method)}</td><td className="text-muted">{p.reference}</td>
                      <td>{p.receiptFile && <a className="link" href={`/api/receipts/${p.receiptFile}`} target="_blank"><T>comprobante</T></a>}</td></tr>
                  ))}
                </tbody></table></div>
              ) : <Empty><T>Sin pagos.</T></Empty>}
            </Card>
          )}
          {can(staff.role, "inbox") && (
            <Card title="Conversaciones">
              {d.convs.length ? (
                <ul className="divide-y divide-line">
                  {d.convs.map((v) => (
                    <li key={v.id} className="flex items-center justify-between py-2 text-sm">
                      <Link className="link" href={`/inbox/${v.id}`}>{v.channel === "whatsapp" ? "WhatsApp" : "Instagram"} · {v.lastMessagePreview}</Link>
                      <span className="text-muted">{v.lastInboundAt ? fdt(v.lastInboundAt) : ""}</span>
                    </li>
                  ))}
                </ul>
              ) : <Empty><T>Sin conversaciones.</T></Empty>}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
