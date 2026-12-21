"use client";
import { useFormStatus } from "react-dom";
import { useEffect, useRef, useState } from "react";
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

/**
 * Shares the quote PDF itself (the phone's share sheet: WhatsApp, Instagram, mail…) where the
 * browser can share files; elsewhere it renders nothing and staff use the copy button. The PDF is
 * fetched when the finger or pointer reaches the button, so the share sheet still opens on the tap;
 * if the browser says the tap expired while it loaded, the next tap shares it at once.
 */
export function SharePdfButton({ url, fileName, className }: { url: string; fileName: string; className?: string }) {
  const [can, setCan] = useState(false);
  const [state, setState] = useState<"idle" | "loading" | "again" | "error">("idle");
  const file = useRef<Promise<File> | null>(null);
  const { tr } = useTr();
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- only known in the browser
      setCan(!!navigator.canShare?.({ files: [new File([""], fileName, { type: "application/pdf" })] }));
    } catch {
      setCan(false);
    }
  }, [fileName]);
  if (!can) return null;
  const load = () => {
    file.current ??= fetch(url, { credentials: "same-origin" }).then(async (r) => {
      if (!r.ok) throw new Error(String(r.status));
      return new File([await r.blob()], fileName, { type: "application/pdf" });
    });
    file.current.catch(() => { file.current = null; });
    return file.current;
  };
  return (
    <button type="button" className={clsx("btn", className)} disabled={state === "loading"} onPointerDown={() => void load().catch(() => {})} onPointerEnter={() => void load().catch(() => {})}
      onClick={async () => {
        setState("loading");
        try {
          await navigator.share({ files: [await load()] });
          setState("idle");
        } catch (e) {
          const name = (e as Error).name;
          setState(name === "AbortError" ? "idle" : name === "NotAllowedError" ? "again" : "error");
        }
      }}>
      {state === "loading" ? tr("Preparando PDF…") : state === "again" ? tr("PDF listo: toca para compartir") : state === "error" ? tr("No se pudo compartir el PDF") : tr("Compartir PDF")}
    </button>
  );
}

export function AutoSubmitSelect(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} onChange={(e) => e.currentTarget.form?.requestSubmit()} />;
}
