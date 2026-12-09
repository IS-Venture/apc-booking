import { SubmitButton } from "@/components/client";
import { recordManualPayment } from "./actions";
import { todayLocal } from "@/lib/time";

/** Manual payment (cash or a transfer straight to the studio's bank) with an optional receipt. */
export function RecordPaymentForm({ installments, ret }: { installments: { id: string; label: string }[]; ret: string }) {
  if (!installments.length) return null;
  return (
    <details className="rounded-md border border-line p-3">
      <summary className="cursor-pointer text-sm font-medium">Registrar pago manual</summary>
      <form action={recordManualPayment} className="mt-3 grid gap-2">
        <input type="hidden" name="_return" value={ret} />
        <label><span className="label">Pago</span>
          <select name="installmentId" className="input">{installments.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}</select>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label><span className="label">Monto (MXN)</span><input name="amount" required inputMode="decimal" className="input" /></label>
          <label><span className="label">Fecha</span><input type="date" name="receivedOn" defaultValue={todayLocal()} className="input" /></label>
        </div>
        <label><span className="label">Método</span>
          <select name="method" className="input"><option value="external_transfer">Transferencia directa</option><option value="cash">Efectivo</option><option value="other">Otro</option></select>
        </label>
        <label><span className="label">Referencia</span><input name="reference" className="input" /></label>
        <label><span className="label">Comprobante (foto o PDF)</span><input type="file" name="receipt" accept="image/*,application/pdf" className="input" /></label>
        <SubmitButton className="btn-primary">Guardar pago</SubmitButton>
      </form>
    </details>
  );
}
