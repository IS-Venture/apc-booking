"use client";
import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { sendMessage, markExternal, saveNote, regenerateDraft } from "./actions";
import { T, Opt, useTr } from "@/components/staff-lang";
import { Icon } from "@/components/icons";

type Mode = { mode: "api" } | { mode: "wa_link"; phone: string } | { mode: "ig_copy"; url: string } | { mode: "none"; reason: string };

function Send({ children, className }: { children: React.ReactNode; className?: string }) {
  const { pending } = useFormStatus();
  return <button type="submit" disabled={pending} className={`btn ${className ?? ""}`}>{pending ? <T>Enviando…</T> : children}</button>;
}

/** The round blue send button. */
function SendRound() {
  const { pending } = useFormStatus();
  const { tr } = useTr();
  return (
    <button type="submit" disabled={pending} aria-label={tr("Enviar")} title={tr("Enviar")}
      className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-white shadow-sm hover:brightness-95 disabled:opacity-50">
      {pending ? <span className="size-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <Icon name="send" size={16} stroke={2.4} />}
    </button>
  );
}

/** A submit button that looks like a blue link (the row under the composer). */
function LinkSubmit({ children, pendingText }: { children: React.ReactNode; pendingText: string }) {
  const { pending } = useFormStatus();
  return <button type="submit" disabled={pending} className="inline-flex items-center gap-1 text-accent hover:underline disabled:opacity-60">{pending ? <T>{pendingText}</T> : children}</button>;
}

/**
 * The middle of an open conversation: the messages (server-rendered, passed as children), the draft
 * waiting for review, and the composer pinned at the bottom with Responder / Nota interna.
 * Nothing is sent without a person pressing send.
 */
export function Composer({ id, draft, draftAi, mode, quickReplies, canReply, closesAt, channel, children }: {
  id: string; draft: string; draftAi: boolean; mode: Mode; quickReplies: { title: string; body: string }[]; canReply: boolean; closesAt: string | null;
  channel: "whatsapp" | "instagram"; children: React.ReactNode;
}) {
  const [text, setText] = useState("");
  const [tab, setTab] = useState<"reply" | "note">("reply");
  const [usedDraft, setUsedDraft] = useState(false);
  const [copied, setCopied] = useState(false);
  const { tr } = useTr();
  const thread = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  // open at the newest message
  useEffect(() => { const el = thread.current; if (el) el.scrollTop = el.scrollHeight; }, []);
  const waUrl = mode.mode === "wa_link" ? `https://wa.me/${mode.phone.replace(/\D/g, "")}?text=${encodeURIComponent(text)}` : "";
  const rows = Math.min(6, Math.max(1, text.split("\n").length, Math.ceil(text.length / 70)));
  const useDraft = () => { setText(draft); setUsedDraft(true); setTab("reply"); setTimeout(() => box.current?.focus(), 0); };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={thread} id="thread" className={`chat-${channel} rounded-xl px-2.5 py-3 sm:px-4 lg:flex-1 lg:overflow-y-auto lg:rounded-none lg:px-8`}>
        {children}
        {canReply && draft && !usedDraft && (
          <div className="mt-3 max-w-[88%] rounded-2xl border border-novia/25 bg-novia/[0.06] p-3.5" data-testid="draft">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-novia">✦ {draftAi ? <T>Borrador de la IA · revisa antes de enviar</T> : <T>Borrador sugerido (plantilla) · revisa antes de enviar</T>}</div>
            <p className="mt-1.5 text-[14px] leading-snug whitespace-pre-wrap">{draft}</p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <button type="button" className="btn btn-primary btn-sm" onClick={useDraft}><T>Usar este borrador</T></button>
              <form action={regenerateDraft}><input type="hidden" name="id" value={id} /><Send className="btn-sm"><T>Rehacer</T></Send></form>
            </div>
          </div>
        )}
      </div>

      <div className="border-line pt-3 pb-1 lg:border-t lg:px-5 lg:pt-2.5 lg:pb-3">
        {!canReply ? <p className="text-sm text-muted"><T>Tu rol puede leer el Inbox pero no responder.</T></p> : (
          <>
            <div className="seg mb-2">
              <button type="button" aria-pressed={tab === "reply"} onClick={() => setTab("reply")}><T>Responder</T></button>
              <button type="button" aria-pressed={tab === "note"} onClick={() => setTab("note")}><T>Nota interna</T></button>
            </div>
            {tab === "note" ? (
              <form action={saveNote} className="flex items-end gap-2">
                <input type="hidden" name="id" value={id} />
                <input name="body" required className="input min-h-9 flex-1 rounded-[18px]! border-warn/40! bg-warn/5!" placeholder={tr("Nota interna: no la ve la clienta. Ej. ya le llamé, confirma mañana")} aria-label={tr("Nota interna")} />
                <Send className="rounded-full!"><T>Agregar</T></Send>
              </form>
            ) : (
              <form action={sendMessage} className="flex items-end gap-2">
                <input type="hidden" name="id" value={id} />
                <textarea ref={box} name="body" rows={rows} value={text} onChange={(e) => setText(e.target.value)} required={mode.mode === "api"}
                  className="input min-h-9 flex-1 resize-none rounded-[18px]! py-[7px]! leading-snug"
                  placeholder={channel === "whatsapp" ? tr("Mensaje de WhatsApp") : tr("Mensaje de Instagram")} aria-label={tr("Respuesta")}
                  onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit(); }} />
                {mode.mode === "api" && <SendRound />}
                {mode.mode === "wa_link" && <a className="btn btn-primary rounded-full!" href={waUrl} target="_blank" rel="noopener"><T>Abrir en WhatsApp con este texto</T></a>}
                {mode.mode === "ig_copy" && (
                  <button type="button" className="btn btn-primary rounded-full!" onClick={async () => { try { await navigator.clipboard.writeText(text); } catch {} setCopied(true); window.open(mode.url, "_blank", "noopener"); }}>
                    {copied ? <T>Copiado ✓ · pégalo en Instagram</T> : <T>Copiar y abrir Instagram</T>}
                  </button>
                )}
              </form>
            )}
            {tab === "reply" && (
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px]">
                <form action={regenerateDraft}><input type="hidden" name="id" value={id} />
                  <LinkSubmit pendingText="Pensando…">✦ {draft ? <T>Rehacer borrador</T> : <T>Sugerir respuesta</T>}</LinkSubmit>
                </form>
                {quickReplies.length > 0 && (
                  <select className="cursor-pointer bg-transparent text-accent outline-none" value="" onChange={(e) => { const q = quickReplies[Number(e.target.value)]; if (q) setText((t) => (t ? `${t}\n${q.body}` : q.body)); }} aria-label={tr("Respuestas rápidas")}>
                    <Opt value="">Respuestas rápidas…</Opt>
                    {quickReplies.map((q, i) => <option key={i} value={i}>{q.title}</option>)}
                  </select>
                )}
                {mode.mode === "none" && <span className="text-bad">{mode.reason}</span>}
                {mode.mode !== "api" && (
                  <form action={markExternal}>
                    <input type="hidden" name="id" value={id} /><input type="hidden" name="body" value={text} />
                    <LinkSubmit pendingText="Enviando…"><T>Marcar como respondida (guardar texto)</T></LinkSubmit>
                  </form>
                )}
              </div>
            )}
            {tab === "reply" && mode.mode === "api" && closesAt && <p className="mt-1.5 text-[11px] text-muted"><T>Puedes responder desde aquí hasta</T> {closesAt} <T>(ventana de 24 h de WhatsApp/Instagram).</T></p>}
            {tab === "reply" && mode.mode !== "api" && <p className="mt-1.5 text-[11px] text-muted">{closesAt === null ? <T>Zernio no está conectado o</T> : <T>Ya</T>} <T>pasaron más de 24 horas desde su último mensaje: responde desde el teléfono y luego marca como respondida.</T></p>}
          </>
        )}
      </div>
    </div>
  );
}
