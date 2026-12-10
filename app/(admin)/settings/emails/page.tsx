import Link from "next/link";
import { desc } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { emailLog } from "@/db/schema";
import { PageHeader, Badge, Empty } from "@/components/ui";

import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { settingsHref } from "../topics";

export default async function Emails() {
  const staff = await requireStaff("settings");
  const { fdt } = await getStaffI18n();
  const rows = await asStaff(staff.id, (tx) => tx.select().from(emailLog).orderBy(desc(emailLog.createdAt)).limit(200));
  return (
    <>
      <PageHeader title="Correos enviados" subtitle={process.env.RESEND_API_KEY ? "Enviados por Resend" : "Resend no está configurado: los correos sólo se registran aquí."} actions={<Link href={settingsHref("logs")} className="btn"><T>← Ajustes</T></Link>} />
      {rows.length === 0 ? <Empty>Aún no hay correos registrados.</Empty> : (
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th><T>Fecha</T></th><th><T>Para</T></th><th><T>Asunto</T></th><th><T>Estado</T></th><th><T>Texto</T></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap">{fdt(r.createdAt)}</td>
                <td>{r.toEmail}</td>
                <td>{r.subject}</td>
                <td><Badge tone={r.status === "sent" ? "ok" : r.status === "failed" ? "bad" : "neutral"}>{r.status}</Badge>{r.error && <div className="text-xs text-bad">{r.error}</div>}</td>
                <td><details><summary className="link cursor-pointer text-xs"><T>Ver</T></summary><pre className="mt-1 max-w-xl whitespace-pre-wrap text-xs">{r.bodyText}</pre></details></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}
    </>
  );
}
