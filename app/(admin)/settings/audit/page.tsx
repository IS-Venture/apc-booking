import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { auditLog, staffUsers } from "@/db/schema";
import { PageHeader } from "@/components/ui";
import { fmtDateTime } from "@/lib/format";

export default async function Audit() {
  const staff = await requireStaff("settings");
  const rows = await asStaff(staff.id, (tx) =>
    tx.select({ a: auditLog, who: staffUsers.name }).from(auditLog).leftJoin(staffUsers, eq(staffUsers.id, auditLog.staffUserId)).orderBy(desc(auditLog.createdAt)).limit(300));
  return (
    <>
      <PageHeader title="Bitácora de cambios" actions={<Link href="/settings" className="btn">← Ajustes</Link>} />
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>Fecha</th><th>Quién</th><th>Acción</th><th>Qué</th><th>Detalle</th></tr></thead>
          <tbody>
            {rows.map(({ a, who }) => (
              <tr key={a.id}>
                <td className="whitespace-nowrap">{fmtDateTime(a.createdAt)}</td>
                <td>{who ?? "Sistema"}</td>
                <td>{a.action}</td>
                <td>{a.entity}</td>
                <td><details><summary className="link cursor-pointer text-xs">Ver</summary><pre className="mt-1 max-w-xl overflow-x-auto text-[11px]">{JSON.stringify({ antes: a.before, despues: a.after }, null, 2)}</pre></details></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
