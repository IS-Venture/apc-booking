import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, gte } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { artistBridal, artistCommissions, artists, packages, servicePrices, services, timeOff, workingHours } from "@/db/schema";
import { PageHeader, Flash, Card, Badge, Field } from "@/components/ui";
import { SubmitButton, CopyButton } from "@/components/client";
import { saveHours, deleteTimeOff, saveArtistPrices, saveArtistPhotoAction, saveArtistBridal, reassignArtistAppointments, deactivateArtistAction, reactivateArtistAction } from "../../actions";
import { upcomingForArtist } from "@/lib/admin/artist-offboarding";
import { tierFor } from "@/lib/pricing/quote";
import { servicePrice } from "@/lib/pricing/service-price";
import { artistPhotoUrl } from "@/lib/booking";
import { money } from "@/lib/format";
import { pick } from "@/lib/i18n";
import { saveCommission } from "../../../payouts/actions";
import { can } from "@/lib/auth/permissions";
import { percentText } from "@/lib/payouts";
import { TimeOffForm } from "../../time-off-form";

import { appUrl } from "@/lib/actions";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { settingsHref } from "../../topics";
import { getSettings } from "@/lib/settings";

const DAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const ORDER = [1, 2, 3, 4, 5, 6, 0];

export default async function ArtistSettings({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const staff = await requireStaff("settings");
  const { tr, fdt, locale } = await getStaffI18n();
  const data = await asStaff(staff.id, async (tx) => {
    const [a] = await tx.select().from(artists).where(eq(artists.id, id));
    if (!a) return null;
    const hours = await tx.select().from(workingHours).where(eq(workingHours.artistId, id)).orderBy(asc(workingHours.startTime));
    const off = await tx.select().from(timeOff).where(and(eq(timeOff.artistId, id), gte(timeOff.endsAt, new Date()))).orderBy(asc(timeOff.startsAt));
    // commissions are owner only (RLS); other roles never load them
    const [rate] = can(staff, "payouts") ? await tx.select().from(artistCommissions).where(eq(artistCommissions.artistId, id)) : [];
    const svcs = (await tx.select().from(services).where(eq(services.active, true)).orderBy(asc(services.sort), asc(services.nameEs))).filter((x) => a.skills.includes(x.skillRequired));
    const prices = await tx.select().from(servicePrices);
    const [bridal] = await tx.select().from(artistBridal).where(eq(artistBridal.artistId, id));
    const [pkg] = await tx.select().from(packages).where(and(eq(packages.option, tierFor(a.level)), eq(packages.active, true))).limit(1);
    const markup = (await getSettings(tx))["bridal.extra_social_markup_pct"];
    const upcoming = await upcomingForArtist(tx, id);
    const others = (await tx.select({ id: artists.id, name: artists.name, active: artists.active }).from(artists).orderBy(asc(artists.sort), asc(artists.name))).filter((x) => x.active && x.id !== id);
    return { a, hours, off, rate, svcs, prices, bridal, pkg, markup, upcoming, others };
  });
  if (!data) notFound();
  const { a, hours, off, rate, svcs, prices, bridal, pkg, markup, upcoming, others } = data;
  // empty price for a place = her home-city price, else the package's price for that place, else the package's
  const local = bridal?.priceCents ?? null;
  const fallback = (place: number | null | undefined) => local ?? place ?? pkg?.basePriceCents ?? null;
  const priceField = (name: "studioPriceCents" | "priceCents" | "travelPriceCents", label: string, empty: number | null) => (
    <Field label={label} hint={empty != null && pkg ? tr("Vacío = {amount}", { amount: money(empty, pkg.currency) }) : undefined}>
      <input name={name} inputMode="decimal" defaultValue={bridal?.[name] != null ? String(bridal[name]! / 100) : ""} placeholder={empty != null ? String(empty / 100) : ""} className="input" />
    </Field>
  );
  const photo = artistPhotoUrl(a);
  const feed = appUrl(`/api/ical/${a.icalToken}.ics`);
  const ret = `/settings/artists/${id}`;
  return (
    <>
      <PageHeader title={a.active ? a.name : tr("{name} (inactiva)", { name: a.name })} subtitle="Horario, precios, foto, ausencias y calendario del teléfono" actions={<Link href={settingsHref("team")} className="btn"><T>← Ajustes</T></Link>} />
      {sp.s !== "baja" && <Flash sp={sp} />}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
        <Card title="Horario semanal">
          <form action={saveHours} className="space-y-2">
            <input type="hidden" name="artistId" value={id} />
            <p className="text-xs text-muted"><T>Hasta dos turnos por día. Deja vacío el día que no trabaja.</T></p>
            {ORDER.map((wd) => {
              const day = hours.filter((h) => h.weekday === wd);
              return (
                <div key={wd} className="grid grid-cols-1 items-center gap-2 border-b border-line/60 pb-3 last:border-0 sm:grid-cols-[90px_1fr_1fr] sm:border-0 sm:pb-0">
                  <span className="text-sm max-sm:font-medium">{tr(DAYS[wd])}</span>
                  <div className="grid grid-cols-1 gap-1.5 sm:contents">
                  {[0, 1].map((slot) => (
                    <div key={slot} className="flex min-w-0 items-center gap-1">
                      <input type="time" name={`d${wd}_${slot}_start`} defaultValue={day[slot]?.startTime.slice(0, 5)} className="input min-w-0 px-1.5" aria-label={tr("{day} turno {n} inicio", { day: tr(DAYS[wd]), n: slot + 1 })} />
                      <span className="text-muted">–</span>
                      <input type="time" name={`d${wd}_${slot}_end`} defaultValue={day[slot]?.endTime.slice(0, 5)} className="input min-w-0 px-1.5" aria-label={tr("{day} turno {n} fin", { day: tr(DAYS[wd]), n: slot + 1 })} />
                    </div>
                  ))}
                  </div>
                </div>
              );
            })}
            <SubmitButton className="btn-primary"><T>Guardar horario</T></SubmitButton>
          </form>
        </Card>
        <Card title="Precios" id="precios">
          <form action={saveArtistPrices} className="space-y-2">
            <input type="hidden" name="artistId" value={id} />
            <p className="text-xs text-muted"><T>Lo que cobra esta artista por cada servicio. Las clientas lo ven al elegirla en la página de reservas, y el anticipo se calcula con este precio. Vacío = precio general.</T></p>
            {svcs.map((x) => {
              const own = prices.find((p) => p.serviceId === x.id && p.artistId === id);
              const general = servicePrice(x, { id: "", level: a.level }, prices);
              return (
                <div key={x.id} className="grid grid-cols-[1fr_7.5rem] items-center gap-2 sm:grid-cols-[1fr_140px]">
                  <span className="text-sm">{pick(locale, x.nameEs, x.nameEn)}<span className="block text-xs text-muted">{tr("General: {amount}", { amount: money(general, x.currency) })}</span></span>
                  <input name={`price_${x.id}`} inputMode="decimal" defaultValue={own ? String(own.priceCents / 100) : ""} placeholder={String(general / 100)} className="input" aria-label={tr("Precio de {service}", { service: pick(locale, x.nameEs, x.nameEn) })} />
                </div>
              );
            })}
            {!svcs.length && <p className="text-sm text-muted"><T>No hay servicios activos para lo que hace esta artista.</T></p>}
            {svcs.length > 0 && <SubmitButton className="btn-primary">Guardar precios</SubmitButton>}
          </form>
        </Card>
        </div>
        <div className="min-w-0 space-y-4">
          {a.skills.includes("makeup") && (
            <Card title="Novias" id="novias">
              <form action={saveArtistBridal} className="space-y-3">
                <input type="hidden" name="artistId" value={id} />
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="offered" defaultChecked={bridal?.offered ?? false} className="size-4 accent-primary" /> <T>Se ofrece a las novias (con su foto y precio en el formulario)</T></label>
                <div className="grid gap-3 sm:grid-cols-3">
                  {priceField("studioPriceCents", "Novia en el estudio", fallback(pkg?.studioPriceCents))}
                  {priceField("priceCents", "Novia en Guadalajara (fuera del estudio)", pkg?.basePriceCents ?? null)}
                  {priceField("travelPriceCents", "Novia en otra ciudad (más traslado)", fallback(pkg?.travelPriceCents))}
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Sociales incluidos (fuera del estudio)" hint={pkg ? tr("Vacío = {n}. En el estudio no incluye sociales.", { n: pkg.includedSocials }) : undefined}>
                    <input name="includedSocials" type="number" min={0} step={1} defaultValue={bridal?.includedSocials ?? ""} placeholder={pkg ? String(pkg.includedSocials) : ""} className="input" />
                  </Field>
                  <Field label="Su precio por social en bodas" hint={tr("Cuando hace sociales adicionales en la boda de otra novia; la cotización suma {pct} %. Normalmente su precio de maquillaje social en el estudio.", { pct: markup }) + (pkg ? ` ${tr("Vacío = {amount}", { amount: money(pkg.extraSocialPriceCents, pkg.currency) })}` : "")}>
                    <input name="socialPriceCents" inputMode="decimal" defaultValue={bridal?.socialPriceCents != null ? String(bridal.socialPriceCents / 100) : ""} placeholder={pkg ? String(pkg.extraSocialPriceCents / 100) : ""} className="input" />
                  </Field>
                </div>
                <Field label="Qué incluye" hint={tr("Debajo de su paquete en la cotización, en letra más clara, y en su tarjeta del formulario. Vacío = el texto del paquete.")}>
                  <textarea name="includesEs" rows={2} defaultValue={bridal?.includesEs ?? ""} placeholder={pkg?.includesEs ?? ""} className="input" />
                </Field>
                <Field label="Qué incluye (inglés)" hint={tr("Para novias en inglés. Vacío = se usa el texto en español.")}>
                  <textarea name="includesEn" rows={2} defaultValue={bridal?.includesEn ?? ""} placeholder={pkg?.includesEn ?? ""} className="input" />
                </Field>
                <p className="text-xs text-muted"><T>Vacío = el precio del paquete de su nivel (Ajustes → Paquetes de novia). Los sociales que pasen de lo incluido los hacen artistas adicionales que la novia elige en el formulario (o asignas en su página).</T></p>
                <SubmitButton className="btn-primary">Guardar</SubmitButton>
              </form>
            </Card>
          )}
          <Card title="Ausencias y bloqueos">
            <TimeOffForm artistId={id} ret={ret} />
            <ul className="mt-4 divide-y divide-line">
              {off.map((o) => (
                <li key={o.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span className="min-w-0"><Badge>{o.kind}</Badge> {fdt(o.startsAt)} → {fdt(o.endsAt)} {o.reason && <span className="text-muted">· {o.reason}</span>}</span>
                  <form action={deleteTimeOff}><input type="hidden" name="id" value={o.id} /><input type="hidden" name="_return" value={ret} /><SubmitButton className="btn-sm btn-ghost"><T>Quitar</T></SubmitButton></form>
                </li>
              ))}
              {!off.length && <li className="py-2 text-sm text-muted"><T>Sin ausencias próximas.</T></li>}
            </ul>
          </Card>
          <Card title="Foto" id="foto">
            <div className="flex items-center gap-4">
              {photo
                // eslint-disable-next-line @next/next/no-img-element -- our own route, already small
                ? <img src={photo} alt="" className="h-20 w-20 rounded-full object-cover" />
                : <span className="flex h-20 w-20 items-center justify-center rounded-full text-xl text-white" style={{ background: a.color }}>{a.name.slice(0, 1)}</span>}
              <div className="min-w-0 flex-1 space-y-2">
                <p className="text-xs text-muted"><T>Se muestra a las clientas al elegir artista en la página de reservas. JPG, PNG o WebP, hasta 4 MB; mejor cuadrada.</T></p>
                <form action={saveArtistPhotoAction} className="flex flex-wrap items-center gap-2">
                  <input type="hidden" name="artistId" value={id} />
                  <input type="file" name="photo" accept="image/jpeg,image/png,image/webp" required className="max-w-full min-w-0 text-sm file:mr-2 file:rounded-md file:border file:border-line file:bg-surface file:px-2.5 file:py-1 file:text-sm file:font-medium" aria-label={tr("Foto")} />
                  <SubmitButton className="btn-sm btn-primary">Subir foto</SubmitButton>
                </form>
                {photo && (
                  <form action={saveArtistPhotoAction}>
                    <input type="hidden" name="artistId" value={id} /><input type="hidden" name="remove" value="1" />
                    <SubmitButton className="btn-sm btn-ghost" confirm="¿Quitar la foto?">Quitar foto</SubmitButton>
                  </form>
                )}
              </div>
            </div>
          </Card>
          {can(staff, "payouts") && (
            <Card title="Comisión" id="comision" actions={<Link href="/payouts" className="link text-xs"><T>Pagos a artistas →</T></Link>}>
              <form action={saveCommission} className="space-y-3">
                <input type="hidden" name="artistId" value={id} />
                <input type="hidden" name="_return" value={`${ret}#comision`} />
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Comisión (%)" hint="Porcentaje del precio de cada cita que hace y, en cada boda, de sus líneas en la cotización (su paquete, sus sociales o su peinado), sin traslado ni extras.">
                    <input name="percent" inputMode="decimal" defaultValue={rate ? percentText(rate.percentBp) : ""} placeholder="40" className="input" />
                  </Field>
                </div>
                <p className="text-xs text-muted"><T>Solo la dueña ve y cambia las comisiones. Un cambio cuenta para las semanas que aún no se marcan como pagadas.</T></p>
                <SubmitButton className="btn-primary">Guardar comisión</SubmitButton>
              </form>
            </Card>
          )}
          <Card title="Calendario en el teléfono (iCal)">
            {a.active ? (
              <>
                <p className="mb-2 text-sm"><T>Enlace secreto de solo lectura. En iPhone: Ajustes → Calendario → Cuentas → Añadir calendario suscrito. En Google Calendar: Otros calendarios → Desde URL.</T></p>
                <div className="flex gap-2"><input readOnly value={feed} className="input font-mono text-xs" /><CopyButton text={feed} /></div>
              </>
            ) : <p className="text-sm text-muted"><T>Desactivado mientras la artista está inactiva.</T></p>}
          </Card>
          <Card title={a.active ? "Dar de baja" : "Artista inactiva"} id="baja">
            {/* messages of the actions below show here, next to the list they are about */}
            {sp.s === "baja" && <Flash sp={sp} />}
            {!a.active ? (
              <form action={reactivateArtistAction} className="space-y-3">
                <input type="hidden" name="artistId" value={id} />
                <p className="text-sm"><T>No se ofrece en la página de reservas ni a las novias, y no se le pueden dar citas nuevas. Su historial, comisiones y pagos se conservan.</T></p>
                <SubmitButton className="btn">Activar de nuevo</SubmitButton>
              </form>
            ) : (
              <div className="space-y-4">
                <p className="text-sm"><T>Cuando una artista deja el estudio: primero pasa sus citas próximas a otra artista (o cancélalas), luego desactívala. Su historial, comisiones y pagos se conservan.</T></p>
                {upcoming.length > 0 ? (
                  <>
                    <div>
                      <div className="mb-1 text-sm font-medium">{tr("Citas próximas: {n}", { n: upcoming.length })}</div>
                      <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-md border border-line text-sm" data-testid="upcoming-list">
                        {upcoming.map((u) => (
                          <li key={u.id} className="flex flex-wrap items-center gap-x-2 px-2 py-1.5">
                            <Link className="link" href={`/calendar/${u.id}`}>{fdt(u.startsAt, "EEE d MMM yyyy, HH:mm")}</Link>
                            <span className="min-w-0 truncate">{u.clientName ?? tr(u.bridal ? "Boda" : "Sin cliente")}</span>
                            <span className="text-muted">· {(u.serviceName ? pick(locale, u.serviceName, u.serviceNameEn) : null) ?? tr(u.bridal ? "Novia" : "Bloque")}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <form action={reassignArtistAppointments} className="space-y-3">
                      <input type="hidden" name="artistId" value={id} />
                      <Field label="Pasar todas a">
                        <select name="toArtistId" required defaultValue="" className="input">
                          <option value="" disabled>{tr("Elige una artista")}</option>
                          {others.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                        </select>
                      </Field>
                      <Field label="Motivo (opcional)" hint={tr("Queda en el historial de cada cita.")}>
                        <input name="reason" maxLength={500} className="input" placeholder={tr("Ej. dejó el estudio")} />
                      </Field>
                      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="notify" className="size-4 accent-primary" /> <T>Avisar a las clientas del cambio de artista (no a las novias)</T></label>
                      <p className="text-xs text-muted"><T>Misma fecha, hora y precio. Las que chocan con la agenda o las ausencias de la otra artista se quedan en la lista para que elijas otra o las cambies una por una.</T></p>
                      <SubmitButton className="btn-primary" pendingText="Moviendo…" confirm="¿Pasar sus citas próximas a la artista elegida?">Mover citas</SubmitButton>
                    </form>
                  </>
                ) : <p className="text-sm text-muted"><T>No tiene citas próximas.</T></p>}
                <form action={deactivateArtistAction} className="space-y-2 border-t border-line pt-3">
                  <input type="hidden" name="artistId" value={id} />
                  <p className="text-xs text-muted"><T>Al desactivarla deja de ofrecerse en reservas y a las novias, su usuario de artista ya no puede entrar y su calendario del teléfono deja de actualizarse.</T></p>
                  <SubmitButton className="btn-danger" disabled={upcoming.length > 0} confirm="¿Desactivar a esta artista?">Desactivar artista</SubmitButton>
                </form>
              </div>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}

