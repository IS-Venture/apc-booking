"use client";
import { useState } from "react";
import { useFormStatus } from "react-dom";
import { sendMessage, markExternal } from "./actions";
import { T, Opt, useTr } from "@/components/staff-lang";

type Mode = { mode: "api" } | { mode: "wa_link"; phone: string } | { mode: "ig_copy"; url: string } | { mode: "none"; reason: string };

function Send({ children, className }: { children: React.ReactNode; className?: string }) {
  const { pending } = useFormStatus();
  return <button type="submit" disabled={pending} className={`btn ${className ?? ""}`}>{pending ? <T>Enviando…</T> : children}</button>;
}

export function Composer({ id, draft, draftAi, mode, quickReplies, canReply, closesAt }: {
  id: string; draft: string; draftAi: boolean; mode: Mode; quickReplies: { title: string; body: string }[]; canReply: boolean; closesAt: string | null;
}) {
  const [text, setText] = useState(draft);
  const [copied, setCopied] = useState(false);
  const { tr } = useTr();
  if (!canReply) return <p className="text-sm text-muted"><T>Tu rol puede leer el Inbox pero no responder.</T></p>;
  const waUrl = mode.mode === "wa_link" ? `https://wa.me/${mode.phone.replace(/\D/g, "")}?text=${encodeURIComponent(text)}` : "";
  return (
    <div className="space-y-2">
      {draft && <p className="text-xs text-muted">{draftAi ? <T>Borrador sugerido por IA: revísalo y edítalo antes de enviar.</T> : <T>Borrador sugerido (plantilla).</T>} <T>Nada se envía solo.</T></p>}
      <form action={sendMessage} className="space-y-2">
        <input type="hidden" name="id" value={id} />
        <textarea name="body" rows={5} value={text} onChange={(e) => setText(e.target.value)} className="input" placeholder={tr("Escribe la respuesta…")} aria-label={tr("Respuesta")} />
        <div className="flex flex-wrap items-center gap-2">
          {quickReplies.length > 0 && (
            <select className="input w-auto" value="" onChange={(e) => { const q = quickReplies[Number(e.target.value)]; if (q) setText((t) => (t ? `${t}\n${q.body}` : q.body)); }} aria-label={tr("Respuestas rápidas")}>
              <Opt value="">Respuestas rápidas…</Opt>
              {quickReplies.map((q, i) => <option key={i} value={i}>{q.title}</option>)}
            </select>
          )}
          <div className="ml-auto flex flex-wrap gap-2">
            {mode.mode === "api" && <Send className="btn-primary"><T>Enviar</T></Send>}
            {mode.mode === "wa_link" && <a className="btn btn-primary" href={waUrl} target="_blank" rel="noopener"><T>Abrir en WhatsApp con este texto</T></a>}
            {mode.mode === "ig_copy" && (
              <button type="button" className="btn btn-primary" onClick={async () => { try { await navigator.clipboard.writeText(text); } catch {} setCopied(true); window.open(mode.url, "_blank", "noopener"); }}>
                {copied ? <T>Copiado ✓ · pégalo en Instagram</T> : <T>Copiar y abrir Instagram</T>}
              </button>
            )}
            {mode.mode === "none" && <span className="text-sm text-bad">{mode.reason}</span>}
          </div>
        </div>
        {mode.mode === "api" && closesAt && <p className="text-xs text-muted"><T>Puedes responder desde aquí hasta</T> {closesAt} <T>(ventana de 24 h de WhatsApp/Instagram).</T></p>}
        {mode.mode !== "api" && <p className="text-xs text-muted">{closesAt === null ? <T>Zernio no está conectado o</T> : <T>Ya</T>} <T>pasaron más de 24 horas desde su último mensaje: responde desde el teléfono y luego marca como respondida.</T></p>}
      </form>
      {mode.mode !== "api" && (
        <form action={markExternal}>
          <input type="hidden" name="id" value={id} /><input type="hidden" name="body" value={text} />
          <Send><T>Marcar como respondida (guardar texto)</T></Send>
        </form>
      )}
    </div>
  );
}
