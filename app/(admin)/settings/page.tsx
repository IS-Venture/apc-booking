import Link from "next/link";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { ENTITIES, ENTITY_KEYS } from "@/lib/admin/entities";
import { SETTING_GROUPS } from "@/lib/settings";
import { PageHeader, Card, Flash } from "@/components/ui";
import { asStaff } from "@/lib/db";
import { artists } from "@/db/schema";
import { asc } from "drizzle-orm";
import { appUrl } from "@/lib/actions";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";

export async function generateMetadata() {
  return { title: (await getStaffI18n()).tr("Ajustes") };
}

export default async function SettingsIndex({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff();
  const { tr } = await getStaffI18n();
  const sp = await searchParams;
  const visible = ENTITY_KEYS.filter((k) => can(staff.role, ENTITIES[k].perm));
  const groups = { equipo: "Equipo y servicios", precios: "Precios y reglas de novias", mensajes: "Mensajes e IA" } as const;
  const ruleGroups = SETTING_GROUPS.filter((g) => can(staff.role, "settings") || (can(staff.role, "pricing") && ["bridal", "quotes"].includes(g.prefix)));
  const artistList = can(staff.role, "settings") ? await asStaff(staff.id, (tx) => tx.select().from(artists).orderBy(asc(artists.sort))) : [];
  const isArtist = staff.role === "artist";
  return (
    <>
      <PageHeader title="Ajustes" subtitle="Todo lo que define cómo trabaja el estudio: precios, reglas, textos y equipo." />
      <Flash sp={sp} />
      <div className="grid gap-4 lg:grid-cols-2">
        {isArtist && (
          <Card title="Mi agenda">
            <p className="mb-3 text-sm"><T>Bloquea tu tiempo libre y suscríbete a tu calendario en el teléfono.</T></p>
            <Link className="btn" href="/calendar/time-off"><T>Bloquear tiempo / calendario en mi teléfono</T></Link>
          </Card>
        )}
        {ruleGroups.length > 0 && (
          <Card title="Reglas y políticas">
            <ul className="grid gap-1 sm:grid-cols-2">
              {ruleGroups.map((g) => (
                <li key={g.prefix}><Link className="link" href={`/settings/rules?group=${g.prefix}`}>{tr(g.title)}</Link></li>
              ))}
            </ul>
          </Card>
        )}
        {(Object.keys(groups) as (keyof typeof groups)[]).map((g) => {
          const ks = visible.filter((k) => ENTITIES[k].group === g);
          if (!ks.length) return null;
          return (
            <Card key={g} title={groups[g]}>
              <ul className="space-y-2">
                {ks.map((k) => (
                  <li key={k}>
                    <Link className="link font-medium" href={`/settings/e/${k}`}>{tr(ENTITIES[k].title)}</Link>
                    {"description" in ENTITIES[k] && <div className="text-xs text-muted">{tr(ENTITIES[k].description)}</div>}
                  </li>
                ))}
              </ul>
            </Card>
          );
        })}
        {artistList.length > 0 && (
          <Card title="Horarios y ausencias por artista">
            <ul className="grid gap-1 sm:grid-cols-2">
              {artistList.map((a) => (
                <li key={a.id} className="flex items-center gap-2">
                  <span className="size-2.5 rounded-full" style={{ background: a.color }} />
                  <Link className="link" href={`/settings/artists/${a.id}`}>{a.name}</Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {can(staff.role, "settings") && (
          <Card title="Registros y enlaces">
            <ul className="space-y-1">
              <li><Link className="link" href="/settings/emails"><T>Correos enviados</T></Link></li>
              <li><Link className="link" href="/settings/audit"><T>Bitácora de cambios (precios, cotizaciones, pagos)</T></Link></li>
              <li><T>Página de reservas:</T> <a className="link" href={appUrl("/reservar")} target="_blank">{appUrl("/reservar")}</a></li>
              <li><T>Formulario de novias:</T> <a className="link" href={appUrl("/novias")} target="_blank">{appUrl("/novias")}</a></li>
            </ul>
          </Card>
        )}
      </div>
    </>
  );
}
