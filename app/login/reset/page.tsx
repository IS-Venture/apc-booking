import Link from "next/link";
import { resetPassword } from "../actions";
import { Flash } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { T, StaffLangProvider } from "@/components/staff-lang";
import { resetTokenValid } from "@/lib/auth/session";
import { PASSWORD_MIN } from "@/lib/auth/password";
import { getStaffI18n } from "@/lib/staff-locale";

export async function generateMetadata() {
  return { title: (await getStaffI18n()).tr("Contraseña nueva") };
}

// The emailed link opens this form; the token is used up only when the form is sent,
// so email scanners that prefetch links do not spend it.
export default async function ResetPassword({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const token = sp.token ?? "";
  const { locale, tr } = await getStaffI18n();
  const valid = await resetTokenValid(token);
  return (
    <StaffLangProvider locale={locale}>
    <main lang={locale} className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center serif text-4xl">APC Studio</div>
        <div className="card space-y-4 p-6">
          <Flash sp={sp} />
          {valid ? (
            <form action={resetPassword} className="space-y-4">
              <input type="hidden" name="token" value={token} />
              <label className="block">
                <span className="label"><T>Contraseña nueva</T></span>
                <input name="password" type="password" required minLength={PASSWORD_MIN} autoComplete="new-password" autoFocus className="input" />
                <span className="mt-1 block text-xs text-muted">{tr("Al menos {n} caracteres. Una frase de varias palabras es fácil de recordar y difícil de adivinar.", { n: PASSWORD_MIN })}</span>
              </label>
              <label className="block">
                <span className="label"><T>Repite la contraseña</T></span>
                <input name="password2" type="password" required minLength={PASSWORD_MIN} autoComplete="new-password" className="input" />
              </label>
              <SubmitButton className="btn-primary w-full" pendingText="Guardando…"><T>Guardar y entrar</T></SubmitButton>
              <p className="text-xs text-muted"><T>Al guardar se cierra la sesión en tus otros dispositivos.</T></p>
            </form>
          ) : (
            <div className="space-y-3 text-sm">
              <p><T>El enlace venció o ya se usó. Pide uno nuevo.</T></p>
              <Link href="/login?mode=reset" className="link"><T>Pedir otro enlace</T></Link>
            </div>
          )}
        </div>
      </div>
    </main>
    </StaffLangProvider>
  );
}
