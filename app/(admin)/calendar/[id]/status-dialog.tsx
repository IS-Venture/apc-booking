"use client";
import { useState } from "react";
import clsx from "clsx";
import { SubmitButton } from "@/components/client";
import { Modal } from "@/components/modal";
import { T, useTr } from "@/components/staff-lang";
import { centsToInput, money } from "@/lib/format";
import { collectBalance, setApptStatus } from "../actions";

type Status = "confirmed" | "completed" | "no_show" | "cancelled";
type How = "cash" | "terminal" | "link" | "later";

/**
 * How the rest of the price was paid. `dueCents` null = the appointment has no price yet, so the
 * amount is typed (and becomes its price). "later" keeps the appointment flagged as payment pending.
 */
function CollectFields({ dueCents, paidCents, allowLater }: { dueCents: number | null; paidCents: number; allowLater: boolean }) {
  const { tr } = useTr();
  const [how, setHow] = useState<How | null>(null);
  const options: { value: How; label: string }[] = [
    { value: "cash", label: "Efectivo" },
    { value: "terminal", label: "Terminal (tarjeta)" },
    { value: "link", label: "Crear enlace de pago" },
    ...(allowLater ? [{ value: "later" as const, label: "Aún no ha pagado" }] : []),
  ];
  const needsAmount = how !== "later" || dueCents === null;
  return (
    <div className="mt-4 space-y-3">
      <div className="rounded-md bg-sand/60 px-3 py-2 text-sm">
        {dueCents === null
          ? <T>Esta cita no tiene precio: escribe cuánto se cobró.</T>
          : tr("Falta por cobrar: {amount}", { amount: money(dueCents) })}
        {paidCents > 0 && <span className="block text-xs text-muted">{tr("Ya pagado: {amount}", { amount: money(paidCents) })}</span>}
      </div>
      <fieldset>
        <legend className="label"><T>¿Cómo se pagó el resto?</T></legend>
        <div className="grid grid-cols-2 gap-2">
          {options.map((o) => (
            <label key={o.value} className={clsx("flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm", how === o.value ? "border-ink bg-sand/50" : "border-line", o.value === "later" && how === o.value && "border-bad bg-bad/5")}>
              <input type="radio" name="collect" value={o.value} required checked={how === o.value} onChange={() => setHow(o.value)} className="accent-primary" />
              {tr(o.label)}
            </label>
          ))}
        </div>
      </fieldset>
      {how && needsAmount && (
        <label className="block"><span className="label">{dueCents === null ? <T>Monto (MXN)</T> : <T>Monto cobrado (MXN)</T>}</span>
          <input name="amount" required={how !== "later"} inputMode="decimal" defaultValue={dueCents ? centsToInput(dueCents) : ""} className="input" />
          {how !== "later" && dueCents !== null && <span className="mt-1 block text-xs text-muted"><T>Si cobras menos, la diferencia queda pendiente. Para un descuento, cambia el precio de la cita.</T></span>}
        </label>
      )}
      {how === "terminal" && <label className="block"><span className="label"><T>Folio de la terminal (opcional)</T></span><input name="reference" className="input" /></label>}
      {how === "link" && <p className="text-xs text-muted"><T>Se crea un enlace de pago por el monto y se envía a la clienta. La cita queda con pago pendiente hasta que pague.</T></p>}
      {how === "later" && <p className="text-xs text-bad"><T>La cita queda marcada en el calendario como completada con pago pendiente.</T></p>}
    </div>
  );
}

export function StatusActions({ id, status, dueCents, paidCents, askPayment, only, variant = "buttons" }: {
  id: string; status: string; dueCents: number | null; paidCents: number;
  /** completing asks how the rest was paid (social appointment with money still owed or no price) */
  askPayment: boolean;
  /** the statuses offered here (default: all but the current one) */
  only?: Status[];
  /** "seg": Apartada | Confirmada | Completada as a segmented control with the current one pressed */
  variant?: "buttons" | "seg";
}) {
  const { tr, te } = useTr();
  const [target, setTarget] = useState<Status | null>(null);
  const targets = (only ?? (["confirmed", "completed", "no_show", "cancelled"] as const)).filter((s) => s !== status);
  return (
    <>
      {variant === "seg" ? (
        <div className="seg" role="group" aria-label={tr("Estado")}>
          {status === "held" && <span aria-pressed="true">{te("appointmentStatus", "held")}</span>}
          {(["confirmed", "completed"] as const).map((s) => s === status
            ? <span key={s} aria-pressed="true">{te("appointmentStatus", s)}</span>
            : <button key={s} type="button" aria-pressed="false" onClick={() => setTarget(s)}>{te("appointmentStatus", s)}</button>)}
          {(status === "no_show" || status === "cancelled") && <span aria-pressed="true" className="text-bad!">{te("appointmentStatus", status)}</span>}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {targets.map((s) => (
            <button key={s} type="button" className={clsx("btn", s === "cancelled" && "btn-danger", s === "completed" && "btn-primary")} onClick={() => setTarget(s)}>
              {s === "cancelled" && only ? <T>Cancelar cita</T> : te("appointmentStatus", s)}
            </button>
          ))}
        </div>
      )}
      <Modal open={!!target} onClose={() => setTarget(null)}>
        {target && (
          <form action={setApptStatus}>
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="status" value={target} />
            <h2 className="text-base font-semibold">{tr("¿Cambiar el estado a «{status}»?", { status: te("appointmentStatus", target) })}</h2>
            <p className="mt-1 text-sm text-muted">{tr("Estado actual: {status}", { status: te("appointmentStatus", status) })}</p>
            {target === "completed" && (askPayment
              ? <CollectFields dueCents={dueCents} paidCents={paidCents} allowLater />
              : <p className="mt-3 text-sm"><T>No hay nada pendiente por cobrar.</T></p>)}
            {target === "cancelled" && (
              <label className="mt-4 block"><span className="label"><T>Motivo (opcional)</T></span><input name="reason" className="input" /></label>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" className="btn" onClick={() => setTarget(null)}><T>Volver</T></button>
              <SubmitButton className={target === "cancelled" ? "btn-danger" : "btn-primary"}><T>Confirmar</T></SubmitButton>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}

/** "Collect balance" on a completed appointment that is still flagged as payment pending. */
export function CollectBalanceButton({ id, dueCents, paidCents }: { id: string; dueCents: number; paidCents: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen(true)}><T>Cobrar saldo</T></button>
      <Modal open={open} onClose={() => setOpen(false)}>
        <form action={collectBalance}>
          <input type="hidden" name="id" value={id} />
          <h2 className="text-base font-semibold"><T>Cobrar saldo</T></h2>
          <CollectFields dueCents={dueCents} paidCents={paidCents} allowLater={false} />
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className="btn" onClick={() => setOpen(false)}><T>Volver</T></button>
            <SubmitButton className="btn-primary"><T>Confirmar</T></SubmitButton>
          </div>
        </form>
      </Modal>
    </>
  );
}
