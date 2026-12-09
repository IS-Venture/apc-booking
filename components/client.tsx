"use client";
import { useFormStatus } from "react-dom";
import { useState } from "react";
import clsx from "clsx";
import { useTr } from "./staff-lang";

export function SubmitButton({ children, className, pendingText, name, value, confirm, disabled }: {
  children: React.ReactNode; className?: string; pendingText?: string; name?: string; value?: string; confirm?: string; disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  const { tr } = useTr();
  return (
    <button
      type="submit"
      name={name}
      value={value}
      disabled={pending || disabled}
      className={clsx("btn", className)}
      onClick={(e) => {
        if (confirm && !window.confirm(tr(confirm))) e.preventDefault();
      }}
    >
      {pending ? tr(pendingText ?? "Guardando…") : typeof children === "string" ? tr(children) : children}
    </button>
  );
}

export function CopyButton({ text, label = "Copiar", className, openUrl }: { text: string; label?: string; className?: string; openUrl?: string }) {
  const [done, setDone] = useState(false);
  const { tr } = useTr();
  return (
    <button
      type="button"
      className={clsx("btn", className)}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          /* clipboard may be blocked; the link still opens */
        }
        setDone(true);
        setTimeout(() => setDone(false), 1500);
        if (openUrl) window.open(openUrl, "_blank", "noopener");
      }}
    >
      {done ? tr("Copiado ✓") : tr(label)}
    </button>
  );
}

export function AutoSubmitSelect(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} onChange={(e) => e.currentTarget.form?.requestSubmit()} />;
}
