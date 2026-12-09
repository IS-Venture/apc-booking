import { requestLink } from "./actions";
import { Flash } from "@/components/ui";
import { SubmitButton } from "@/components/client";

export const metadata = { title: "Entrar" };

export default async function Login({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <div className="serif text-4xl">APC Studio</div>
          <div className="mt-1 text-sm text-muted">Agenda · Novias · Pagos</div>
        </div>
        <div className="card p-6">
          <Flash sp={sp} />
          {sp.sent ? (
            <div className="space-y-3 text-sm">
              <p>Si el correo pertenece al equipo, te enviamos un enlace para entrar. Revisa tu bandeja (vence en 20 minutos).</p>
              {sp.dev_link && (
                <p className="rounded-md bg-sand p-3 text-xs">
                  Modo desarrollo (sin Resend): <a className="link break-all" href={sp.dev_link}>abrir enlace de acceso</a>
                </p>
              )}
              <a href="/login" className="link">Usar otro correo</a>
            </div>
          ) : (
            <form action={requestLink} className="space-y-4">
              <label className="block">
                <span className="label">Correo</span>
                <input name="email" type="email" required autoFocus className="input" placeholder="tu@correo.com" />
              </label>
              <SubmitButton className="btn-primary w-full" pendingText="Enviando…">Enviarme un enlace</SubmitButton>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
