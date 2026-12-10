import { requireStaff, hasPassword } from "@/lib/auth/session";
import { PASSWORD_MIN } from "@/lib/auth/password";
import { ROLE_LABELS } from "@/lib/auth/permissions";
import { PageHeader, Flash, Card, Field } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { savePassword, deletePassword } from "./actions";

export async function generateMetadata() {
  return { title: (await getStaffI18n()).tr("Mi cuenta") };
}

export default async function Account({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireStaff();
  const { tr } = await getStaffI18n();
  const has = await hasPassword(staff.id);
  return (
    <>
      <PageHeader title="Mi cuenta" subtitle={`${staff.name} · ${staff.email} · ${tr(ROLE_LABELS[staff.role])}`} />
      <Flash sp={sp} />
      <div className="max-w-xl">
        <Card title="Contraseña">
          <p className="mb-3 text-sm text-muted">{has
            ? <T>Puedes entrar con tu correo y contraseña, o con un enlace al correo.</T>
            : <T>Aún no tienes contraseña: entras con un enlace al correo. Si eliges una, podrás entrar con correo y contraseña (el enlace sigue funcionando).</T>}</p>
          <form action={savePassword} className="space-y-3">
            {/* lets password managers save the pair */}
            <input type="email" name="username" value={staff.email} autoComplete="username" readOnly hidden />
            {has && (
              <Field label="Contraseña actual">
                <input name="current" type="password" required autoComplete="current-password" className="input" />
              </Field>
            )}
            <Field label="Contraseña nueva" hint={tr("Al menos {n} caracteres. Una frase de varias palabras es fácil de recordar y difícil de adivinar.", { n: PASSWORD_MIN })}>
              <input name="password" type="password" required minLength={PASSWORD_MIN} autoComplete="new-password" className="input" />
            </Field>
            <Field label="Repite la contraseña">
              <input name="password2" type="password" required minLength={PASSWORD_MIN} autoComplete="new-password" className="input" />
            </Field>
            <p className="text-xs text-muted"><T>Al guardar se cierra la sesión en tus otros dispositivos.</T></p>
            <SubmitButton className="btn-primary" pendingText="Guardando…">{has ? <T>Cambiar contraseña</T> : <T>Crear contraseña</T>}</SubmitButton>
          </form>
          {has && (
            <form action={deletePassword} className="mt-4 border-t border-line pt-3">
              <SubmitButton className="btn-sm btn-ghost" confirm="¿Quitar tu contraseña? Entrarás solo con el enlace al correo.">Quitar contraseña</SubmitButton>
            </form>
          )}
        </Card>
      </div>
    </>
  );
}
