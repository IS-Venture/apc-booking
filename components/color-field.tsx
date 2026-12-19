"use client";
import { useState } from "react";
import { ARTIST_SWATCHES } from "@/lib/colors";
import { useTr } from "./staff-lang";

/** A colour input with bright suggested swatches, so calendar columns stay easy to tell apart. */
export function ColorField({ name, defaultValue }: { name: string; defaultValue: string }) {
  const { tr } = useTr();
  const [value, setValue] = useState(defaultValue);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input name={name} type="color" value={value} onChange={(e) => setValue(e.target.value)} className="h-8 w-12 cursor-pointer rounded-md border border-line bg-surface" />
      <div role="group" aria-label={tr("Colores sugeridos")} className="flex flex-wrap gap-1.5">
        {ARTIST_SWATCHES.map((c) => (
          <button key={c} type="button" onClick={() => setValue(c)} aria-label={c} aria-pressed={value.toLowerCase() === c}
            className="size-6 rounded-full ring-offset-2 ring-offset-surface aria-pressed:ring-2 aria-pressed:ring-ink" style={{ background: c }} />
        ))}
      </div>
    </div>
  );
}
