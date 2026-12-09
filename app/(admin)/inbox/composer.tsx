"use client";
import { useState } from "react";
import { useFormStatus } from "react-dom";
import { sendMessage, markExternal } from "./actions";

type Mode = { mode: "api" } | { mode: "wa_link"; phone: string } | { mode: "ig_copy"; url: string } | { mode: "none"; reason: string };

function Send({ children, className }: { children: React.ReactNode; className?: string }) {
  const { pending } = useFormStatus();
  return <button type="submit" disabled={pending} className={`btn ${className ?? ""}`}>{pending ? "Enviando…" : children}</button>;
}

export function Composer({ id, draft, draftAi, mode, quickReplies, canReply, closesAt }: {
  id: string; draft: string; draftAi: boolean; mode: Mode; quickReplies: { title: string; body: string }[]; canReply: boolean; closesAt: string | null;
}) {
  const [text, setText] = useState(draft);
  const [copied, setCopied] = useState(false);
  if (!canReply) return <p className="text-sm text-muted">Tu rol puede leer el Inbox pero no responder.</p>;
  const waUrl = mode.mode === "wa_link" ? `https://wa.me/${mode.phone.replace(/\D/g, "")}?text=${encodeURIComponent(text)}` : "";
  return (
    <div className="space-y-2">
      {draft && <p className="text-xs text-muted">{draftAi ? "Borrador sugerido por IA: revísalo y edítalo antes de enviar." : "Borrador sugerido (plantilla)."} Nada se envía solo.</p>}
      <form action={sendMessage} className="space-y-2">
        <input type="hidden" name="id" value={id} />
        <textarea name="body" rows={5} value={text} onChange={(e) => setText(e.target.value)} className="input" placeholder="Escribe la respuesta…" aria-label="Respuesta" />
        <div className="flex flex-wrap items-center gap-2">
          {quickReplies.length > 0 && (
            <select className="input w-auto" value="" onChange={(e) => { const q = quickReplies[Number(e.target.value)]; if (q) setText((t) => (t ? `${t}\n${q.body}` : q.body)); }} aria-label="Respuestas rápidas">
              <option value="">Respuestas rápidas…</option>
              {quickReplies.map((q, i) => <option key={i} value={i}>{q.title}</option>)}
            </select>
          )}
          <div className="ml-auto flex flex-wrap gap-2">
            {mode.mode === "api" && <Send className="btn-primary">Enviar</Send>}
            {mode.mode === "wa_link" && <a className="btn btn-primary" href={waUrl} target="_blank" rel="noopener">Abrir en WhatsApp con este texto</a>}
            {mode.mode === "ig_copy" && (
              <button type="button" className="btn btn-primary" onClick={async () => { try { await navigator.clipboard.writeText(text); } catch {} setCopied(true); window.open(mode.url, "_blank", "noopener"); }}>
                {copied ? "Copiado ✓ · pégalo en Instagram" : "Copiar y abrir Instagram"}
              </button>
            )}
            {mode.mode === "none" && <span className="text-sm text-bad">{mode.reason}</span>}
          </div>
        </div>
        {mode.mode === "api" && closesAt && <p className="text-xs text-muted">Puedes responder desde aquí hasta {closesAt} (ventana de 24 h de WhatsApp/Instagram).</p>}
        {mode.mode !== "api" && <p className="text-xs text-muted">{closesAt === null ? "Zernio no está conectado o" : "Ya"} pasaron más de 24 horas desde su último mensaje: responde desde el teléfono y luego marca como respondida.</p>}
      </form>
      {mode.mode !== "api" && (
        <form action={markExternal}>
          <input type="hidden" name="id" value={id} /><input type="hidden" name="body" value={text} />
          <Send>Marcar como respondida (guardar texto)</Send>
        </form>
      )}
    </div>
  );
}
