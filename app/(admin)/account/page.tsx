import { eq } from "drizzle-orm";
import { requireStaff, hasPassword } from "@/lib/auth/session";
import { PASSWORD_MIN } from "@/lib/auth/password";
import { ROLE_LABELS } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { artists } from "@/db/schema";
import { apptVars } from "@/lib/colors";
import { PageHeader, Flash } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { T, StaffLangSwitch } from "@/components/staff-lang";
import { StaffThemeSwitch } from "@/components/staff-theme";
import { getStaffI18n } from "@/lib/staff-locale";
import { savePassword, deletePassword, signOutHere } from "./actions";

export async function generateMetadata() {
  return { title: (await getStaffI18n()).tr("Mi cuenta") };
}

export default async function Account({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireStaff();
  const { tr } = await getStaffI18n();
  const has = await hasPassword(staff.id);
  const artistId = staff.artistId;
  const artist = artistId ? (await asStaff(staff.id, (tx) => tx.select({ color: artists.color }).from(artists).where(eq(artists.id, artistId))))[0] : undefined;
  const ini = staff.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const group = "card overflow-hidden rounded-[14px]! p-0!";
  const head = "mb-1.5 px-1 text-[13px] font-semibold";
  const pwRow = "grid items-center gap-x-4 gap-y-1 border-b border-line px-4 py-2 last:border-0 sm:grid-cols-[10rem_minmax(0,1fr)]";
  return (
    <>
      <PageHeader title="Mi cuenta" />
      <Flash sp={sp} />
      <div className="mx-auto max-w-xl">
        <div className="mb-6 flex flex-col items-center text-center">
          <span className={artist ? "avatar-s inline-flex size-20 items-center justify-center rounded-full text-2xl font-semibold" : "inline-flex size-20 items-center justify-center rounded-full bg-novia/15 text-2xl font-semibold text-novia"} style={artist ? apptVars(artist.color) : undefined}>{ini}</span>
          <h2 className="mt-3 text-2xl font-bold">{staff.name}</h2>
          <p className="text-[13px] text-muted">{staff.email} · {tr(ROLE_LABELS[staff.role])}</p>
          {artist && <p className="mt-1 flex items-center gap-1.5 text-xs text-muted"><T>Tu color en el calendario:</T><span className="inline-block size-3 rounded-full" style={{ background: artist.color }} /></p>}
        </div>

        <h3 className={head}><T>Preferencias</T></h3>
        <div className={group}>
          <div className="flex items-center gap-4 border-b border-line px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-[14px]"><T>Idioma de la app</T></div>
              <div className="text-xs text-muted"><T>Solo cambia lo que ves tú. Las clientas reciben los mensajes en su propio idioma.</T></div>
            </div>
            <StaffLangSwitch />
          </div>
          <div id="apariencia" className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-[14px]"><T>Apariencia</T></div>
              <div className="text-xs text-muted"><T>Claro, oscuro o como tu dispositivo. Solo cambia lo que ves tú.</T></div>
            </div>
            <StaffThemeSwitch value={staff.theme} />
          </div>
          <div className="flex items-center gap-4 px-4 py-2.5">
            <div className="flex-1 text-[14px]"><T>Correo para entrar</T></div>
            <div className="truncate text-[13px] text-muted">{staff.email}</div>
          </div>
        </div>

        <h3 className={`${head} mt-6`}><T>Contraseña</T></h3>
        <form action={savePassword}>
          {/* lets password managers save the pair */}
          <input type="email" name="username" value={staff.email} autoComplete="username" readOnly hidden />
          <div className={group}>
            {has && (
              <label className={pwRow}>
                <span className="text-[13px] text-muted"><T>Contraseña actual</T></span>
                <input name="current" type="password" required autoComplete="current-password" className="input" />
              </label>
            )}
            <label className={pwRow}>
              <span className="text-[13px] text-muted"><T>Contraseña nueva</T></span>
              <input name="password" type="password" required minLength={PASSWORD_MIN} autoComplete="new-password" className="input" />
            </label>
            <label className={pwRow}>
              <span className="text-[13px] text-muted"><T>Repite la contraseña</T></span>
              <input name="password2" type="password" required minLength={PASSWORD_MIN} autoComplete="new-password" className="input" />
            </label>
          </div>
          <p className="mt-1.5 px-1 text-xs text-muted">
            {has
              ? <T>Puedes entrar con tu correo y contraseña, o con un enlace al correo.</T>
              : <T>Aún no tienes contraseña: entras con un enlace al correo. Si eliges una, podrás entrar con correo y contraseña (el enlace sigue funcionando).</T>}
            {" "}{tr("Al menos {n} caracteres. Una frase de varias palabras es fácil de recordar y difícil de adivinar.", { n: PASSWORD_MIN })}
            {" "}<T>Al guardar se cierra la sesión en tus otros dispositivos.</T>
          </p>
          <div className="mt-2 flex justify-end">
            <SubmitButton className="btn-primary" pendingText="Guardando…">{has ? <T>Cambiar contraseña</T> : <T>Crear contraseña</T>}</SubmitButton>
          </div>
        </form>
        {has && (
          <form action={deletePassword} className="mt-1 flex justify-end">
            <SubmitButton className="btn-sm btn-ghost" confirm="¿Quitar tu contraseña? Entrarás solo con el enlace al correo.">Quitar contraseña</SubmitButton>
          </form>
        )}

        <form action={signOutHere} className="mt-6">
          <button className="card w-full rounded-[14px]! px-4 py-3 text-center text-[14px] text-bad hover:bg-fill/40"><T>Cerrar sesión</T></button>
        </form>
      </div>
    </>
  );
}
