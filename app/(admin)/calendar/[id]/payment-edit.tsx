"use client";
import { useState } from "react";
import { SubmitButton } from "@/components/client";
import { Modal } from "@/components/modal";
import { T, Opt, useTr } from "@/components/staff-lang";
import { centsToInput, money } from "@/lib/format";
import { deletePaymentAction, editPaymentAction } from "../../payments/actions";

export type EditablePayment = { id: string; amountCents: number; method: string; receivedOn: string; reference: string | null; notes: string | null; label: string };

/** "Corregir" on a payment in the history: change it, or delete it with a reason. Both are kept in the history. */
export function PaymentEditButton({ payment: p, ret }: { payment: EditablePayment; ret: string }) {
  const { tr } = useTr();
  const [mode, setMode] = useState<"edit" | "delete" | null>(null);
  return (
    <>
      <button type="button" className="btn btn-sm btn-ghost text-accent" onClick={() => setMode("edit")} aria-label={tr("Corregir pago de {amount}", { amount: money(p.amountCents) })}><T>Corregir</T></button>
      <Modal open={mode !== null} onClose={() => setMode(null)}>
        {mode === "edit" && (
          <form action={editPaymentAction} className="grid gap-3">
            <div>
              <h2 className="font-sans text-[17px] font-semibold"><T>Corregir pago</T></h2>
              <p className="text-[13px] text-muted">{p.label} · {money(p.amountCents)}</p>
            </div>
            <input type="hidden" name="paymentId" value={p.id} />
            <input type="hidden" name="_return" value={ret} />
            <div className="grid grid-cols-2 gap-2">
              <label><span className="label"><T>Monto (MXN)</T></span><input name="amount" required inputMode="decimal" defaultValue={centsToInput(p.amountCents)} className="input" /></label>
              <label><span className="label"><T>Fecha</T></span><input type="date" name="receivedOn" required defaultValue={p.receivedOn} className="input" /></label>
            </div>
            <label><span className="label"><T>Método</T></span>
              <select name="method" defaultValue={p.method} className="input"><Opt value="external_transfer">Transferencia directa</Opt><Opt value="cash">Efectivo</Opt><Opt value="terminal">Terminal (tarjeta)</Opt><Opt value="other">Otro</Opt></select>
            </label>
            <label><span className="label"><T>Referencia</T></span><input name="reference" defaultValue={p.reference ?? ""} className="input" /></label>
            <label><span className="label"><T>Notas</T></span><input name="notes" defaultValue={p.notes ?? ""} className="input" /></label>
            <label><span className="label"><T>Motivo de la corrección (opcional)</T></span><input name="reason" maxLength={500} className="input" placeholder={tr("Se guarda en el historial")} /></label>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button type="button" className="btn btn-danger mr-auto" onClick={() => setMode("delete")}><T>Borrar pago</T></button>
              <button type="button" className="btn" onClick={() => setMode(null)}><T>Volver</T></button>
              <SubmitButton className="btn-primary"><T>Guardar cambios</T></SubmitButton>
            </div>
          </form>
        )}
        {mode === "delete" && (
          <form action={deletePaymentAction} className="grid gap-3">
            <div>
              <h2 className="font-sans text-[17px] font-semibold">{tr("¿Borrar el pago de {amount}?", { amount: money(p.amountCents) })}</h2>
              <p className="text-[13px] text-muted"><T>Sólo para un pago registrado por error. El saldo de la cita se vuelve a calcular y el pago borrado queda en el historial. No se le avisa a la clienta.</T></p>
            </div>
            <input type="hidden" name="paymentId" value={p.id} />
            <input type="hidden" name="_return" value={ret} />
            <label><span className="label"><T>Motivo</T></span><input name="reason" required maxLength={500} className="input" autoFocus placeholder={tr("Por ejemplo: se registró dos veces")} /></label>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" className="btn" onClick={() => setMode("edit")}><T>Volver</T></button>
              <SubmitButton className="btn-danger"><T>Borrar pago</T></SubmitButton>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
