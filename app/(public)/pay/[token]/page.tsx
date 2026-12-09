import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { paymentInstallments } from "@/db/schema";
import { installmentContext, stripeConfigured } from "@/lib/payments/stripe";
import { startCheckout, simulatePayment } from "./actions";
import { getSettings } from "@/lib/settings";
import { fmtDate, fmtDateTime, money } from "@/lib/format";

export const metadata: Metadata = { title: "Pago", robots: { index: false, follow: false } };

export default async function PayPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string>> }) {
  const { token } = await params;
  const sp = await searchParams;
  if (!/^[a-f0-9]{32,}$/.test(token)) notFound();
  const [i] = await db.select().from(paymentInstallments).where(eq(paymentInstallments.publicToken, token));
  if (!i || i.status === "void") notFound();
  const s = await getSettings(db);
  const ctx = await installmentContext(db, i);
  const due = i.amountCents - i.paidCents;
  const holdGone = ctx.holdGone;
  return (
    <div className="card mx-auto max-w-md space-y-4 p-6">
      <div className="text-center">
        <p className="text-sm uppercase tracking-widest text-muted">{i.labelEs ?? "Pago"}</p>
        <h1 className="text-4xl">{money(Math.max(due, 0), i.currency)}</h1>
        <p className="text-muted">{ctx.title}</p>
        {i.status !== "paid" && <p className="text-xs text-muted">Fecha límite: {fmtDate(i.dueDate, "d 'de' MMMM yyyy")}{i.paidCents > 0 ? ` · ya pagaste ${money(i.paidCents, i.currency)}` : ""}</p>}
      </div>
      {sp.status === "success" && i.status !== "paid" && <p className="rounded-md bg-ok/10 p-3 text-sm text-ok">¡Gracias! Si pagaste con transferencia SPEI, el pago se confirma en cuanto llegue (te avisamos por correo).</p>}
      {sp.status === "cancel" && <p className="rounded-md bg-sand p-3 text-sm">No se realizó ningún cargo. Puedes intentarlo de nuevo.</p>}
      {sp.status === "error" && <p className="rounded-md bg-bad/10 p-3 text-sm text-bad">No pudimos abrir la página de pago. Intenta de nuevo o escríbenos.</p>}
      {i.status === "paid" ? (
        <>
          <p className="rounded-md bg-ok/10 p-4 text-center text-ok">Pagado ✓ ¡Gracias! Te enviamos la confirmación por correo.</p>
          {ctx.appointment && ctx.appointment.status !== "cancelled" && <p className="text-center text-sm"><a className="underline" href={`/manage/${ctx.appointment.manageToken}`}>Ver, cambiar o cancelar mi cita</a></p>}
        </>
      ) : holdGone ? (
        <p className="rounded-md bg-bad/10 p-4 text-center text-sm text-bad">El tiempo para pagar este apartado terminó y el horario se liberó. Puedes reservar otro horario.</p>
      ) : (
        <>
          {ctx.appointment?.status === "held" && ctx.appointment.holdExpiresAt && <p className="text-center text-sm">Tu horario está apartado hasta las <strong>{fmtDateTime(ctx.appointment.holdExpiresAt, "HH:mm")}</strong>.</p>}
          {stripeConfigured() ? (
            <form action={startCheckout}><input type="hidden" name="token" value={token} />
              <button className="btn btn-primary w-full py-3 text-base">Pagar con tarjeta{s["payments.allow_spei"] && !ctx.appointment ? " o SPEI" : ""}</button>
              <p className="mt-2 text-center text-xs text-muted">Pago seguro con Stripe.{s["payments.allow_msi"] && due >= 30_000 ? " Meses sin intereses con tarjetas participantes." : ""}</p>
            </form>
          ) : (
            <div className="space-y-2 rounded-md border border-dashed border-warn/50 p-3">
              <p className="text-xs text-warn">Modo prueba: Stripe no está configurado. Simula el pago:</p>
              <form action={simulatePayment} className="flex gap-2"><input type="hidden" name="token" value={token} />
                <button name="method" value="card" className="btn btn-primary flex-1">Simular tarjeta</button>
                <button name="method" value="spei" className="btn flex-1">Simular SPEI</button>
              </form>
            </div>
          )}
          {s["payments.bank_details_es"] && <details className="text-sm"><summary className="cursor-pointer text-muted">Prefiero transferir directo al estudio</summary><p className="mt-2 whitespace-pre-wrap">{s["payments.bank_details_es"]}</p><p className="mt-1 text-xs text-muted">Envíanos tu comprobante por WhatsApp para registrarlo.</p></details>}
        </>
      )}
    </div>
  );
}
