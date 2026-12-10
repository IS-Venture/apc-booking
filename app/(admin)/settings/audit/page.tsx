import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { auditLog, staffUsers } from "@/db/schema";
import { PageHeader, Empty } from "@/components/ui";

import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { settingsHref } from "../topics";

export default async function Audit() {
  const staff = await requireStaff("settings");
  const { fdt } = await getStaffI18n();
  const rows = await asStaff(staff.id, (tx) =>
    tx.select({ a: auditLog, who: staffUsers.name }).from(auditLog).leftJoin(staffUsers, eq(staffUsers.id, auditLog.staffUserId)).orderBy(desc(auditLog.createdAt)).limit(300));
  return (
    <>
      <PageHeader title="Bitácora de cambios" actions={<Link href={settingsHref("logs")} className="btn"><T>← Ajustes</T></Link>} />
      {rows.length === 0 ? <Empty>Aún no hay cambios registrados.</Empty> : (
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th><T>Fecha</T></th><th><T>Quién</T></th><th><T>Acción</T></th><th><T>Qué</T></th><th><T>Detalle</T></th></tr></thead>
          <tbody>
            {rows.map(({ a, who }) => (
              <tr key={a.id}>
                <td className="whitespace-nowrap">{fdt(a.createdAt)}</td>
                <td>{who ?? <T>Sistema</T>}</td>
                <td>{a.action}</td>
                <td>{a.entity}</td>
                <td><details><summary className="link cursor-pointer text-xs"><T>Ver</T></summary><pre className="mt-1 max-w-xl overflow-x-auto text-[11px]">{JSON.stringify({ antes: a.before, despues: a.after }, null, 2)}</pre></details></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}
    </>
  );
}
