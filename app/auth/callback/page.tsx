import { redirect } from "next/navigation";
import { consumeLoginToken } from "@/lib/auth/session";
import { homeFor } from "@/lib/auth/permissions";
import { SubmitButton } from "@/components/client";

export const metadata = { title: "Entrar" };

async function confirm(fd: FormData) {
  "use server";
  const token = String(fd.get("token") ?? "");
  const staff = token ? await consumeLoginToken(token) : null;
  redirect(staff ? homeFor(staff.role) : "/login?error=El%20enlace%20venci%C3%B3%20o%20ya%20se%20us%C3%B3.%20Pide%20uno%20nuevo.");
}

// The link opens this page and the person presses a button, so email
// scanners that prefetch links do not use up the single-use token.
export default async function Callback({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <form action={confirm} className="card w-full max-w-sm space-y-4 p-6 text-center">
        <div className="serif text-3xl">APC Studio</div>
        <input type="hidden" name="token" value={token ?? ""} />
        <SubmitButton className="btn-primary w-full" pendingText="Entrando…">Entrar</SubmitButton>
      </form>
    </main>
  );
}
