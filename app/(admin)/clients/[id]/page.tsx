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
import { fmtDate, fmtDateTime, money } from "@/lib/format";
import { t } from "@/lib/i18n";
import { waLink, igLink } from "@/lib/messaging/rules";

export default async function ClientPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const staff = await requireStaff("clients");
  const d = await asStaff(staff.id, async (tx) => {
    const [c] = await tx.select().from(clients).where(eq(clients.id, id));
    if (!c) return null;
    const q = (sp.dup ?? "").trim();
    return {
      c,
      appts: await tx.select({ a: appointments, s: services.nameEs, artist: artists.name }).from(appointments)
        .leftJoin(services, eq(services.id, appointments.serviceId)).leftJoin(artists, eq(artists.id, appointments.artistId))
        .where(eq(appointments.clientId, id)).orderBy(desc(appointments.startsAt)).limit(100),
      inquiries: await tx.select().from(bridalInquiries).where(eq(bridalInquiries.clientId, id)).orderBy(desc(bridalInquiries.createdAt)),
      convs: await tx.select().from(conversations).where(eq(conversations.clientId, id)).orderBy(desc(conversations.updatedAt)),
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
      <PageHeader title={c.fullName} subtitle={`Desde ${fmtDate(c.createdAt)}${c.source ? ` · origen: ${c.source}` : ""}`} actions={<Link className="btn" href="/clients">← Clientes</Link>} />
      <Flash sp={sp} />
      <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
        <div className="space-y-4">
          <Card title="Datos">
            <form action={saveClient} className="grid gap-2">
              <input type="hidden" name="id" value={c.id} />
              <label><span className="label">Nombre</span><input name="fullName" defaultValue={c.fullName} className="input" /></label>
              <label><span className="label">WhatsApp</span><input name="phone" defaultValue={c.phoneE164 ?? ""} className="input" /></label>
              <label><span className="label">Instagram</span><input name="instagram" defaultValue={c.instagramHandle ? `@${c.instagramHandle}` : ""} className="input" /></label>
              <label><span className="label">Correo</span><input name="email" type="email" defaultValue={c.email ?? ""} className="input" /></label>
              <label><span className="label">Etiquetas (separadas por coma)</span><input name="tags" defaultValue={c.tags.join(", ")} className="input" /></label>
              <label><span className="label">Notas (alergias, tipo de piel, preferencias)</span><textarea name="notes" rows={4} defaultValue={c.notes ?? ""} className="input" /></label>
              <SubmitButton className="btn-primary">Guardar</SubmitButton>
            </form>
            <div className="mt-3 flex flex-wrap gap-2 text-sm">
              {c.phoneE164 && <a className="btn btn-sm" href={waLink(c.phoneE164)} target="_blank">WhatsApp</a>}
              {c.instagramHandle && <a className="btn btn-sm" href={igLink(c.instagramHandle)} target="_blank">Instagram</a>}
              {can(staff.role, "calendar.edit") && <Link className="btn btn-sm" href={`/calendar/new?client=${c.id}`}>Nueva cita</Link>}
            </div>
          </Card>
          <Card title="Unir duplicado">
            <p className="mb-2 text-xs text-muted">Si la misma persona tiene dos fichas (p. ej. una de Instagram y otra de WhatsApp), búscala y únela a esta. Todo su historial pasa aquí.</p>
            <form className="flex gap-2"><input name="dup" defaultValue={sp.dup} placeholder="Nombre, teléfono o @" className="input" /><button className="btn">Buscar</button></form>
            <ul className="mt-2 divide-y divide-line">
              {d.dupCandidates.map((x) => (
                <li key={x.id} className="flex items-center justify-between py-2 text-sm">
                  <span>{x.fullName} <span className="text-muted">{x.phoneE164 ?? ""} {x.instagramHandle ? `@${x.instagramHandle}` : ""}</span></span>
                  <form action={mergeClient}><input type="hidden" name="into" value={c.id} /><input type="hidden" name="from" value={x.id} /><SubmitButton className="btn-sm" confirm={`¿Unir a ${x.fullName} en esta ficha? No se puede deshacer.`}>Unir aquí</SubmitButton></form>
                </li>
              ))}
              {sp.dup && !d.dupCandidates.length && <li className="py-2 text-sm text-muted">Sin coincidencias.</li>}
            </ul>
          </Card>
        </div>
        <div className="space-y-4">
          {d.inquiries.length > 0 && (
            <Card title="Bodas">
              <ul className="divide-y divide-line">
                {d.inquiries.map((i) => (
                  <li key={i.id} className="flex items-center justify-between py-2 text-sm">
                    <Link className="link" href={`/brides/${i.id}`}>{fmtDate(i.weddingDate)} · {t("option", i.option)}</Link>
                    <Badge tone="accent">{t("stage", i.stage)}</Badge>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card title={`Citas (${d.appts.length})`}>
            {d.appts.length ? (
              <table className="table"><tbody>
                {d.appts.map(({ a, s, artist }) => (
                  <tr key={a.id}>
                    <td><Link className="link" href={`/calendar/${a.id}`}>{fmtDateTime(a.startsAt)}</Link></td>
                    <td>{a.bridalBookingId ? "Boda" : s ?? "—"}</td><td>{artist}</td>
                    <td><Badge tone={a.status === "cancelled" || a.status === "no_show" ? "bad" : a.status === "held" ? "warn" : "ok"}>{t("appointmentStatus", a.status)}</Badge></td>
                    <td className="max-w-xs truncate text-muted">{a.notes}</td>
                  </tr>
                ))}
              </tbody></table>
            ) : <Empty>Sin citas.</Empty>}
          </Card>
          {can(staff.role, "payments.view") && (
            <Card title={`Pagos · recibido ${money(paid)} · pendiente ${money(owed)}`}>
              {d.pays.length ? (
                <table className="table"><tbody>
                  {d.pays.map((p) => (
                    <tr key={p.id}><td>{fmtDate(p.receivedAt)}</td><td>{money(p.amountCents, p.currency)}</td><td>{t("method", p.method)}</td><td className="text-muted">{p.reference}</td>
                      <td>{p.receiptFile && <a className="link" href={`/api/receipts/${p.receiptFile}`} target="_blank">comprobante</a>}</td></tr>
                  ))}
                </tbody></table>
              ) : <Empty>Sin pagos.</Empty>}
            </Card>
          )}
          {can(staff.role, "inbox") && (
            <Card title="Conversaciones">
              {d.convs.length ? (
                <ul className="divide-y divide-line">
                  {d.convs.map((v) => (
                    <li key={v.id} className="flex items-center justify-between py-2 text-sm">
                      <Link className="link" href={`/inbox/${v.id}`}>{v.channel === "whatsapp" ? "WhatsApp" : "Instagram"} · {v.lastMessagePreview}</Link>
                      <span className="text-muted">{v.lastInboundAt ? fmtDateTime(v.lastInboundAt) : ""}</span>
                    </li>
                  ))}
                </ul>
              ) : <Empty>Sin conversaciones.</Empty>}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
