"use client";
import { useFormStatus } from "react-dom";
import { useState } from "react";
import clsx from "clsx";

export function SubmitButton({ children, className, pendingText, name, value, confirm }: {
  children: React.ReactNode; className?: string; pendingText?: string; name?: string; value?: string; confirm?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      name={name}
      value={value}
      disabled={pending}
      className={clsx("btn", className)}
      onClick={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
    >
      {pending ? pendingText ?? "Guardando…" : children}
    </button>
  );
}

export function CopyButton({ text, label = "Copiar", className, openUrl }: { text: string; label?: string; className?: string; openUrl?: string }) {
  const [done, setDone] = useState(false);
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
      {done ? "Copiado ✓" : label}
    </button>
  );
}

export function AutoSubmitSelect(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} onChange={(e) => e.currentTarget.form?.requestSubmit()} />;
}
