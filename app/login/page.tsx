import Link from "next/link";
import { passwordLogin, requestLink, requestReset } from "./actions";
import { Flash, Tabs } from "@/components/ui";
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
  const mode = sp.mode === "link" || sp.mode === "reset" ? sp.mode : "password";
  const emailInput = <input name="email" type="email" required autoFocus autoComplete="username" className="input" placeholder={tr("tu@correo.com")} />;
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
              <p>{sp.sent === "reset"
                ? <T>Si el correo pertenece al equipo, te enviamos un enlace para elegir una contraseña nueva. Revisa tu bandeja (vence en 20 minutos).</T>
                : <T>Si el correo pertenece al equipo, te enviamos un enlace para entrar. Revisa tu bandeja (vence en 20 minutos).</T>}</p>
              {sp.dev_link && (
                <p className="rounded-md bg-sand p-3 text-xs">
                  <T>Modo desarrollo (sin Resend):</T> <a className="link break-all" href={sp.dev_link}><T>abrir enlace de acceso</T></a>
                </p>
              )}
              <a href="/login" className="link"><T>Volver a entrar</T></a>
            </div>
          ) : mode === "reset" ? (
            <form action={requestReset} className="space-y-4">
              <p className="text-sm"><T>Escribe tu correo y te enviamos un enlace para elegir una contraseña nueva.</T></p>
              <label className="block">
                <span className="label"><T>Correo</T></span>
                {emailInput}
              </label>
              <SubmitButton className="btn-primary w-full" pendingText="Enviando…"><T>Enviarme el enlace</T></SubmitButton>
              <Link href="/login" className="link block text-center text-sm"><T>Volver a entrar</T></Link>
            </form>
          ) : (
            <>
              <Tabs active={mode} items={[
                { key: "password", href: "/login", label: "Con contraseña" },
                { key: "link", href: "/login?mode=link", label: "Con enlace al correo" },
              ]} />
              {mode === "password" ? (
                <form action={passwordLogin} className="space-y-4">
                  <label className="block">
                    <span className="label"><T>Correo</T></span>
                    {emailInput}
                  </label>
                  <label className="block">
                    <span className="label"><T>Contraseña</T></span>
                    <input name="password" type="password" required autoComplete="current-password" className="input" />
                  </label>
                  <SubmitButton className="btn-primary w-full" pendingText="Entrando…"><T>Entrar</T></SubmitButton>
                  <Link href="/login?mode=reset" className="link block text-sm"><T>¿Olvidaste tu contraseña?</T></Link>
                  <p className="text-xs text-muted"><T>¿Aún no tienes contraseña? Entra con un enlace al correo y créala en Mi cuenta.</T></p>
                </form>
              ) : (
                <form action={requestLink} className="space-y-4">
                  <label className="block">
                    <span className="label"><T>Correo</T></span>
                    {emailInput}
                  </label>
                  <SubmitButton className="btn-primary w-full" pendingText="Enviando…"><T>Enviarme un enlace</T></SubmitButton>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </main>
    </StaffLangProvider>
  );
}
