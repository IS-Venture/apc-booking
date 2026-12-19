"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type Anthropic from "@anthropic-ai/sdk";
import { T, useTr } from "@/components/staff-lang";
import type { AssistantMode, ChatItem, ProposalCard } from "@/lib/assistant/types";
import type { AskResult } from "@/lib/assistant/ask";
import { acceptProposal } from "./actions";

type Decision = { title: string; accepted: boolean; result?: string };

/** One step on the server; onText gets the answer piece by piece while Claude writes it. */
async function askAssistant(history: Saved["history"], text: string | null, decisions: Decision[], step: number, onText: (t: string) => void): Promise<AskResult> {
  try {
    const res = await fetch("/api/assistant", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ history, text, decisions, step }) });
    if (!res.ok || !res.body) return { ok: false, error: res.status === 401 ? "Tu sesión terminó: vuelve a entrar." : "El servidor respondió con un error.", retryAfterSec: res.status >= 500 ? 5 : undefined };
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const m = JSON.parse(line) as { text?: string; result?: AskResult };
        if (m.result) return m.result;
        if (m.text) onText(m.text);
      }
    }
    return { ok: false, error: "Se cortó la conexión con el servidor.", retryAfterSec: 5 };
  } catch {
    return { ok: false, error: "Se cortó la conexión con el servidor.", retryAfterSec: 5 };
  }
}
type Saved = { history: Anthropic.Beta.BetaMessageParam[]; items: ChatItem[]; decisions: Decision[] };
const EMPTY: Saved = { history: [], items: [], decisions: [] };

/** The assistant: a button at the bottom right that opens a chat panel. The conversation stays in this browser tab. */
export function AssistantPanel({ staffId, mode }: { staffId: string; mode: AssistantMode }) {
  const { tr } = useTr();
  const router = useRouter();
  const key = `apc-assistant:${staffId}`;
  const [open, setOpen] = useState(false);
  const [chat, setChat] = useState<Saved>(EMPTY);
  const [text, setText] = useState("");
  const [busy, startAsk] = useTransition();
  const [status, setStatus] = useState<string | null>(null);
  // the answer being written right now, shown until the step ends and it becomes a chat item
  const [live, setLive] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(key);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read once after mount (sessionStorage is not available on the server)
      if (raw) setChat(JSON.parse(raw) as Saved);
    } catch { /* ignore a broken copy */ }
  }, [key]);
  const save = (next: Saved) => {
    setChat(next);
    try { sessionStorage.setItem(key, JSON.stringify(next)); } catch { /* full: the chat still works in memory */ }
  };
  useEffect(() => { if (open) end.current?.scrollIntoView({ block: "end" }); }, [open, chat.items.length, busy, live]);
  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const ask = (q: string) => {
    const question = q.trim();
    if (!question || busy) return;
    setText("");
    let saved: Saved = { ...chat, items: [...chat.items, { type: "user", text: question }] };
    setChat(saved);
    startAsk(async () => {
      // one request per step (Claude call + tools), so a long task never hits the server's time limit
      let history = chat.history;
      let decisions = chat.decisions;
      let retries = 0;
      for (let step = 0; step < 14; ) {
        setLive("");
        const r = await askAssistant(history, step === 0 ? question : null, decisions, step, (t) => setLive((x) => x + t));
        setLive("");
        if (!r.ok) {
          if (r.retryAfterSec && retries < 3) {
            retries++;
            setStatus(tr(r.error));
            await new Promise((ok) => setTimeout(ok, Math.min(60, r.retryAfterSec!) * 1000));
            setStatus(null);
            continue;
          }
          saved = { ...saved, items: [...saved.items, { type: "error", text: tr(r.error) }] };
          break;
        }
        retries = 0;
        history = r.history;
        decisions = [];
        saved = { history, items: [...saved.items, ...r.items], decisions };
        save(saved);
        if (r.done) break;
        step++;
      }
      setStatus(null);
      save(saved);
    });
  };

  const decide = (card: ProposalCard, state: "applied" | "rejected" | "failed", result?: string) => {
    setChat((c) => {
      const next: Saved = {
        ...c,
        items: c.items.map((i) => (i.type === "proposal" && i.card.id === card.id ? { ...i, state, result } : i)),
        decisions: state === "failed" ? c.decisions : [...c.decisions, { title: card.view.title, accepted: state === "applied", result }],
      };
      try { sessionStorage.setItem(key, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
    if (state === "applied") router.refresh();
  };

  const examples = mode === "on"
    ? ["¿Qué citas hay mañana?", "Mueve la cita de las 11 de mañana a las 13:00", "¿Cuánto cobramos este mes?", "Sube el precio base del maquillaje social a $1,500"]
    : ["¿Qué citas hay mañana?", "¿Quién tiene más citas esta semana?", "¿Cuánto cobramos este mes?", "¿Cuál es el anticipo de una novia con Ana Paula?"];

  return (
    <>
      {!open && (
        <button type="button" onClick={() => setOpen(true)} className="btn btn-primary fixed right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 rounded-full px-4 py-2.5 shadow-lg print:hidden">
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden><path d="M4 4.5h12v8H8.5L5 15.5v-3H4z" /></svg>
          <T>Asistente</T>
        </button>
      )}
      {open && (
        <section aria-label={tr("Asistente")} className="fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-line bg-paper shadow-2xl sm:w-[420px] print:hidden">
          <header className="flex items-center gap-2 border-b border-line bg-surface px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="font-medium"><T>Asistente</T></div>
              <div className="text-xs text-muted">{tr(mode === "on" ? "Propone cambios; tú decides si se aplican" : "Solo consultas")}</div>
            </div>
            {chat.items.length > 0 && <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => save(EMPTY)}><T>Nueva conversación</T></button>}
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(false)} aria-label={tr("Cerrar")}>✕</button>
          </header>
          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
            {chat.items.length === 0 && (
              <div className="space-y-2 text-sm text-muted">
                <p><T>Pregunta por citas, clientas, precios o números del estudio.</T></p>
                <div className="flex flex-col items-start gap-1.5">
                  {examples.map((e) => <button key={e} type="button" className="btn btn-sm text-left whitespace-normal" onClick={() => ask(tr(e))}>{tr(e)}</button>)}
                </div>
              </div>
            )}
            {chat.items.map((i, n) => (
              i.type === "user" ? <div key={n} className="ml-8 rounded-lg bg-primary px-3 py-2 text-sm whitespace-pre-wrap text-white">{i.text}</div>
              : i.type === "assistant" ? <div key={n} className="mr-4 text-sm leading-relaxed whitespace-pre-wrap">{i.text}</div>
              : i.type === "error" ? <div key={n} className="rounded-md border border-bad/30 bg-bad/5 px-3 py-2 text-sm text-bad">{i.text}</div>
              : <Proposal key={i.card.id} item={i} onDecide={decide} />
            ))}
            {live && <div className="mr-4 text-sm leading-relaxed whitespace-pre-wrap">{live}</div>}
            {busy && !live && <div className="text-sm text-muted">{status ?? tr("Pensando…")}</div>}
            <div ref={end} />
          </div>
          <form className="flex items-end gap-2 border-t border-line bg-surface p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
            <textarea ref={input} value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={4000} className="input resize-none" placeholder={tr("Escribe tu pregunta…")}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(text); } }} />
            <button className="btn btn-primary" disabled={busy || !text.trim()}><T>Enviar</T></button>
          </form>
        </section>
      )}
    </>
  );
}

function Proposal({ item, onDecide }: { item: Extract<ChatItem, { type: "proposal" }>; onDecide: (c: ProposalCard, s: "applied" | "rejected" | "failed", result?: string) => void }) {
  const { tr } = useTr();
  const { card } = item;
  const [notify, setNotify] = useState(false);
  const [pending, start] = useTransition();
  const accept = () => start(async () => {
    const r = await acceptProposal(card.token, notify);
    onDecide(card, r.ok ? "applied" : "failed", r.message);
  });
  return (
    <div className="card p-3 text-sm">
      <div className="mb-2 text-xs font-medium tracking-wide text-accent"><T>Propuesta de cambio</T></div>
      <div className="mb-2 font-medium">{card.view.title}</div>
      <dl className="space-y-1.5">
        {card.view.lines.map((l) => (
          <div key={l.label}>
            <dt className="text-xs text-muted">{l.label}</dt>
            <dd className="break-words"><span className="text-muted line-through">{l.before}</span> <span aria-hidden>→</span> <span className="font-medium">{l.after}</span></dd>
          </div>
        ))}
      </dl>
      {card.view.warnings.length > 0 && <ul className="mt-2 space-y-1 rounded-md bg-warn/10 px-2.5 py-2 text-xs text-warn">{card.view.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
      {item.state === "pending" ? (
        <div className="mt-3 space-y-2">
          {card.view.canNotify && (
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} className="size-4 accent-primary" /><T>Avisar a la clienta del cambio</T></label>
          )}
          <div className="flex gap-2">
            <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={accept}>{tr(pending ? "Aplicando…" : "Aceptar")}</button>
            <button type="button" className="btn btn-sm" disabled={pending} onClick={() => onDecide(card, "rejected")}><T>Rechazar</T></button>
          </div>
        </div>
      ) : (
        <div className={`mt-3 text-xs ${item.state === "applied" ? "text-ok" : item.state === "failed" ? "text-bad" : "text-muted"}`}>
          {item.state === "applied" ? `✓ ${item.result ?? tr("Aplicado")}` : item.state === "rejected" ? tr("Rechazada: no se cambió nada.") : item.result}
          {item.state === "failed" && <button type="button" className="link ml-2" onClick={() => onDecide(card, "rejected")}><T>Descartar</T></button>}
        </div>
      )}
    </div>
  );
}
