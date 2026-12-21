import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { artists, services } from "@/db/schema";
import { PageHeader } from "@/components/ui";
import { BulkGrid } from "./grid";
import { todayLocal } from "@/lib/time";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { pick } from "@/lib/i18n";

export default async function BulkPage() {
  const staff = await requireStaff("calendar.edit");
  const { a, s } = await asStaff(staff.id, async (tx) => ({
    a: await tx.select({ id: artists.id, name: artists.name }).from(artists).where(eq(artists.active, true)).orderBy(asc(artists.sort)),
    s: await tx.select({ id: services.id, name: services.nameEs, nameEn: services.nameEn, durationMin: services.durationMin }).from(services).where(eq(services.active, true)).orderBy(asc(services.sort)),
  }));
  const { locale } = await getStaffI18n();
  return (
    <>
      <PageHeader title="Captura rápida de agendas" subtitle="Para pasar las agendas de papel. Escribe fila por fila o pega desde Excel/Sheets (columnas: fecha, hora, artista, servicio, duración, clienta, teléfono, notas)." actions={<Link href="/calendar" className="btn"><T>← Calendario</T></Link>} />
      <BulkGrid artists={a} services={s.map(({ nameEn, ...x }) => ({ ...x, name: pick(locale, x.name, nameEn), other: locale === "en" ? x.name : nameEn }))} today={todayLocal()} />
    </>
  );
}
