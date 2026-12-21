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
 * The three ways staff hand a quote PDF to the bride, as large buttons: share the file itself (the
 * phone's share sheet: WhatsApp, Instagram, mail…, only where the browser can share files), copy a
 * message with its download link to paste in a chat, or download it. Where the file can't be
 * shared, the copy button becomes the main one. The PDF is fetched when the finger or pointer
 * reaches the share button, so the share sheet still opens on the tap; if the browser says the tap
 * expired while it loaded, the next tap shares it at once.
 */
export function QuoteShareButtons({ pdfUrl, fileName, message }: { pdfUrl: string; fileName: string; message: string }) {
  const [can, setCan] = useState(false);
  const [state, setState] = useState<"idle" | "loading" | "again" | "error">("idle");
  const [copied, setCopied] = useState(false);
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
  const load = () => {
    file.current ??= fetch(pdfUrl, { credentials: "same-origin" }).then(async (r) => {
      if (!r.ok) throw new Error(String(r.status));
      return new File([await r.blob()], fileName, { type: "application/pdf" });
    });
    file.current.catch(() => { file.current = null; });
    return file.current;
  };
  const big = "flex min-h-16 flex-1 basis-44 flex-col items-center justify-center gap-0.5 rounded-2xl px-4 py-2.5 text-center transition disabled:opacity-60";
  const main = "bg-primary text-white hover:bg-[color-mix(in_oklab,var(--color-primary)_86%,black)]";
  const soft = "bg-fill text-ink hover:bg-[rgb(118_118_128/0.2)]";
  return (
    <div className="flex flex-wrap gap-3">
      {can && (
        <button type="button" className={clsx(big, main)} disabled={state === "loading"} onPointerDown={() => void load().catch(() => {})} onPointerEnter={() => void load().catch(() => {})}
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
          <span className="text-[15px] font-semibold">{state === "loading" ? tr("Preparando PDF…") : state === "again" ? tr("PDF listo: toca para compartir") : state === "error" ? tr("No se pudo compartir el PDF") : tr("Compartir PDF")}</span>
          <span className="text-xs opacity-85">{tr("WhatsApp, Instagram…")}</span>
        </button>
      )}
      <button type="button" className={clsx(big, can ? soft : main)} onClick={async () => {
        try {
          await navigator.clipboard.writeText(message);
        } catch {
          /* clipboard may be blocked */
        }
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}>
        <span className="text-[15px] font-semibold">{copied ? tr("Copiado ✓") : tr("Copiar mensaje")}</span>
        <span className={clsx("text-xs", can ? "text-muted" : "opacity-85")}>{tr("con el enlace al PDF, para WhatsApp o Instagram")}</span>
      </button>
      <a href={pdfUrl} download className={clsx(big, soft)}>
        <span className="text-[15px] font-semibold">{tr("Descargar PDF")}</span>
        <span className="text-xs text-muted">{fileName}</span>
      </a>
    </div>
  );
}

export function AutoSubmitSelect(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} onChange={(e) => e.currentTarget.form?.requestSubmit()} />;
}
