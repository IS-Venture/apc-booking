"use client";
import { useState } from "react";
import clsx from "clsx";
import { useTr } from "./staff-lang";

/** On phones the filters fold behind a "Filtros" button; from `sm` up they are always shown. */
export function FilterToggle({ active = 0, className, children }: { active?: number; className?: string; children: React.ReactNode }) {
  const { tr } = useTr();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="btn sm:hidden">
        {tr("Filtros")}{active > 0 && <span className="rounded-full bg-accent/15 px-1.5 text-[11px] text-accent">{active}</span>}
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden className={clsx("transition-transform", open && "rotate-180")}><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
      </button>
      <div className={clsx(className, !open && "max-sm:hidden")}>{children}</div>
    </>
  );
}
