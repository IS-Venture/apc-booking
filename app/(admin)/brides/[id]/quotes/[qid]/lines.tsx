"use client";
import { useRef, useState } from "react";
import { Modal } from "@/components/modal";
import { Icon } from "@/components/icons";
import { T, useTr } from "@/components/staff-lang";

/**
 * Removes one saved line: asks first, then saves the form with that line marked for removal (the
 * other edits on the page are saved with it, so nothing typed is lost).
 */
export function RemoveLineButton({ id, label }: { id: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const mark = useRef<HTMLInputElement>(null);
  const { tr } = useTr();
  return (
    <>
      <input ref={mark} type="hidden" name={`del_${id}`} value={removing ? "on" : ""} />
      <button type="button" onClick={() => setOpen(true)} className="btn btn-ghost btn-sm size-8 p-0! text-bad" aria-label={tr("Quitar línea")} title={tr("Quitar línea")}>
        <Icon name="trash" size={15} />
      </button>
      <Modal open={open} onClose={() => !removing && setOpen(false)}>
        <h2 className="text-[17px] font-semibold"><T>¿Quitar esta línea?</T></h2>
        <p className="mt-1 text-sm text-muted">{label || tr("Concepto")}</p>
        <p className="mt-2 text-xs text-muted"><T>Se guardan también los demás cambios de la cotización.</T></p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn" disabled={removing} onClick={() => setOpen(false)}><T>Cancelar</T></button>
          <button type="button" className="btn btn-danger" disabled={removing} onClick={() => {
            setRemoving(true);
            // the hidden field must say "on" before the form is sent
            if (mark.current) mark.current.value = "on";
            mark.current?.form?.requestSubmit();
          }}>{removing ? tr("Quitando…") : tr("Quitar")}</button>
        </div>
      </Modal>
    </>
  );
}

/** New lines, as many as needed before one save. Each sends its fields with its own number. */
export function NewLines({ kinds, cols }: { kinds: { value: string; label: string }[]; cols: number }) {
  const [rows, setRows] = useState<number[]>([]);
  const next = useRef(0);
  const { tr } = useTr();
  const add = () => setRows((r) => [...r, next.current++]);
  return (
    <>
      {rows.map((k, n) => (
        <tr key={k} className="bg-primary/4">
          <td><input type="hidden" name="newRow" value={k} />
            <select name={`new_kind_${k}`} defaultValue="other" className="input w-full px-1">{kinds.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</select></td>
          <td><input name={`new_label_${k}`} placeholder={tr("Concepto (o descuento)…")} className="input" autoFocus={n === rows.length - 1} />
            <textarea name={`new_desc_${k}`} rows={1} placeholder={tr("Descripción (opcional)")} aria-label={tr("Descripción")} className="input mt-1 text-xs text-muted" /></td>
          <td><input name={`new_qty_${k}`} type="number" min={1} defaultValue={1} className="input px-1" /></td>
          <td><input name={`new_unit_${k}`} placeholder="0.00" className="input px-1" inputMode="decimal" /></td>
          <td className="text-right text-xs text-muted"><T>nueva</T></td>
          <td className="text-center"><input type="checkbox" name={`new_opt_${k}`} /></td>
          <td className="text-center"><input type="checkbox" name={`new_sel_${k}`} defaultChecked /></td>
          <td className="text-center">
            <button type="button" onClick={() => setRows((r) => r.filter((x) => x !== k))} className="btn btn-ghost btn-sm size-8 p-0!" aria-label={tr("Quitar línea nueva")} title={tr("Quitar línea nueva")}><Icon name="close" size={15} /></button>
          </td>
        </tr>
      ))}
      <tr>
        <td colSpan={cols} className="pt-3">
          <button type="button" onClick={add} className="btn btn-sm"><Icon name="plus" size={14} /><T>Agregar línea</T></button>
          {rows.length > 0 && <span className="ml-3 text-xs text-muted">{tr("{n} línea(s) nueva(s): se agregan al guardar.", { n: rows.length })}</span>}
        </td>
      </tr>
    </>
  );
}
