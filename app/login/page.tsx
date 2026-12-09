import { requestLink } from "./actions";
import { Flash } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { T, StaffLangProvider } from "@/components/staff-lang";
import { LangSwitch } from "@/components/lang-switch";
import { getStaffI18n } from "@/lib/staff-locale";

export async function generateMetadata() {
  return { title: (await getStaffI18n()).tr("Entrar") };
}

export default async function Login({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { locale, tr } = await getStaffI18n();
  return (
    <StaffLangProvider locale={locale}>
    <main lang={locale} className="relative flex min-h-screen items-center justify-center p-6">
      <div className="absolute right-4 top-4"><LangSwitch locale={locale} label={tr("Idioma")} /></div>
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <div className="serif text-4xl">APC Studio</div>
          <div className="mt-1 text-sm text-muted"><T>Agenda · Novias · Pagos</T></div>
        </div>
        <div className="card p-6">
          <Flash sp={sp} />
          {sp.sent ? (
            <div className="space-y-3 text-sm">
              <p><T>Si el correo pertenece al equipo, te enviamos un enlace para entrar. Revisa tu bandeja (vence en 20 minutos).</T></p>
              {sp.dev_link && (
                <p className="rounded-md bg-sand p-3 text-xs">
                  <T>Modo desarrollo (sin Resend):</T> <a className="link break-all" href={sp.dev_link}><T>abrir enlace de acceso</T></a>
                </p>
              )}
              <a href="/login" className="link"><T>Usar otro correo</T></a>
            </div>
          ) : (
            <form action={requestLink} className="space-y-4">
              <label className="block">
                <span className="label"><T>Correo</T></span>
                <input name="email" type="email" required autoFocus className="input" placeholder={tr("tu@correo.com")} />
              </label>
              <SubmitButton className="btn-primary w-full" pendingText="Enviando…"><T>Enviarme un enlace</T></SubmitButton>
            </form>
          )}
        </div>
      </div>
    </main>
    </StaffLangProvider>
  );
}
