import { SubmitButton } from "@/components/client";
import { recordManualPayment } from "./actions";
import { todayLocal } from "@/lib/time";
import { T, Opt } from "@/components/staff-lang";

/** Manual payment (cash, the studio's card terminal or a transfer straight to its bank) with an optional receipt. */
/** `open` starts it unfolded (the calendar's "Cobrar" button links here with ?cobrar=1). */
export function RecordPaymentForm({ installments, ret, open = false }: { installments: { id: string; label: string }[]; ret: string; open?: boolean }) {
  if (!installments.length) return null;
  return (
    <details open={open} className="rounded-md border border-line p-3">
      <summary className="cursor-pointer text-sm font-medium"><T>Registrar pago manual</T></summary>
      <form action={recordManualPayment} className="mt-3 grid gap-2">
        <input type="hidden" name="_return" value={ret} />
        <label><span className="label"><T>Pago</T></span>
          <select name="installmentId" className="input">{installments.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}</select>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label><span className="label"><T>Monto (MXN)</T></span><input name="amount" required inputMode="decimal" className="input" /></label>
          <label><span className="label"><T>Fecha</T></span><input type="date" name="receivedOn" defaultValue={todayLocal()} className="input" /></label>
        </div>
        <label><span className="label"><T>Método</T></span>
          <select name="method" className="input"><Opt value="external_transfer">Transferencia directa</Opt><Opt value="cash">Efectivo</Opt><Opt value="terminal">Terminal (tarjeta)</Opt><Opt value="other">Otro</Opt></select>
        </label>
        <label><span className="label"><T>Referencia</T></span><input name="reference" className="input" /></label>
        <label><span className="label"><T>Comprobante (foto o PDF)</T></span><input type="file" name="receipt" accept="image/*,application/pdf" className="input" /></label>
        <SubmitButton className="btn-primary"><T>Guardar pago</T></SubmitButton>
      </form>
    </details>
  );
}
