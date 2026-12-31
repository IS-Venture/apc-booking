"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type Anthropic from "@anthropic-ai/sdk";
import { T, useTr } from "@/components/staff-lang";
import { Icon } from "@/components/icons";
import type { AssistantMode, ChatItem, ProposalCard } from "@/lib/assistant/types";
import type { AskResult } from "@/lib/assistant/ask";
import { dropOldPhotos, MAX_PHOTO_TOTAL_CHARS, MAX_PHOTOS } from "@/lib/assistant/photos";
import { acceptProposal } from "./actions";
import { shrinkPhoto, type ReadyPhoto } from "./shrink-photo";

type Decision = { title: string; accepted: boolean; result?: string };

/** One step on the server; onText gets the answer piece by piece while Claude writes it. */
async function askAssistant(history: Saved["history"], text: string | null, photos: ReadyPhoto[], decisions: Decision[], step: number, onText: (t: string) => void): Promise<AskResult> {
  try {
    const res = await fetch("/api/assistant", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ history, text, photos: photos.map((p) => ({ data: p.data })), decisions, step }) });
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

/** Keeps the chat in this tab. Photos may not fit in the browser's storage: then it is kept without them. */
function store(key: string, chat: Saved) {
  for (const history of [chat.history, dropOldPhotos(chat.history, 0)]) {
    try { sessionStorage.setItem(key, JSON.stringify({ ...chat, history })); return; } catch { /* full: the chat still works in memory */ }
  }
}

/** The assistant: a button at the bottom right that opens a chat panel. The conversation stays in this browser tab. */
export function AssistantPanel({ staffId, mode }: { staffId: string; mode: AssistantMode }) {
  const { tr } = useTr();
  const router = useRouter();
  const key = `apc-assistant:${staffId}`;
  const [open, setOpen] = useState(false);
  const [chat, setChat] = useState<Saved>(EMPTY);
  const [text, setText] = useState("");
  const [photos, setPhotos] = useState<ReadyPhoto[]>([]);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [reading, startReading] = useTransition();
  const [busy, startAsk] = useTransition();
  const [bulk, startBulk] = useTransition();
  const [status, setStatus] = useState<string | null>(null);
  // the answer being written right now, shown until the step ends and it becomes a chat item
  const [live, setLive] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(key);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read once after mount (sessionStorage is not available on the server)
      if (raw) setChat(JSON.parse(raw) as Saved);
    } catch { /* ignore a broken copy */ }
  }, [key]);
  const save = (next: Saved) => {
    setChat(next);
    store(key, next);
  };
  useEffect(() => { if (open) end.current?.scrollIntoView({ block: "end" }); }, [open, chat.items.length, busy, live]);
  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const addPhotos = (files: File[]) => {
    if (!files.length || busy) return;
    setPhotoError(null);
    startReading(async () => {
      const room = MAX_PHOTOS - photos.length;
      const ready: ReadyPhoto[] = [];
      let failed = false;
      for (const f of files.slice(0, room)) {
        try { ready.push(await shrinkPhoto(f)); } catch { failed = true; }
      }
      setPhotos((p) => [...p, ...ready].slice(0, MAX_PHOTOS));
      if (failed) setPhotoError(tr("No se pudo abrir una de las fotos. Usa JPG o PNG."));
      else if (files.length > room) setPhotoError(tr("Máximo {n} fotos por mensaje.", { n: MAX_PHOTOS }));
      input.current?.focus();
    });
  };

  const ask = (q: string, attached: ReadyPhoto[] = []) => {
    const question = q.trim();
    if ((!question && !attached.length) || busy || reading || bulk) return;
    setText("");
    setPhotos([]);
    setPhotoError(null);
    let saved: Saved = { ...chat, items: [...chat.items, { type: "user", text: question, ...(attached.length && { photos: attached.map((p) => p.preview) }) }] };
    setChat(saved);
    startAsk(async () => {
      // one request per step (Claude call + tools), so a long task never hits the server's time limit
      // older photos make room for the new ones; what was read from them stays in the conversation
      let history = dropOldPhotos(chat.history, MAX_PHOTO_TOTAL_CHARS - attached.reduce((n, p) => n + p.data.length, 0));
      let decisions = chat.decisions;
      let retries = 0;
      for (let step = 0; step < 14; ) {
        setLive("");
        const r = await askAssistant(history, step === 0 ? question : null, step === 0 ? attached : [], decisions, step, (t) => setLive((x) => x + t));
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
          // the photos never reached the conversation: put them back so they need not be taken again
          if (step === 0 && attached.length) { setPhotos(attached); setText(question); }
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
      store(key, next);
      return next;
    });
    if (state === "applied") router.refresh();
  };

  // cards that only add or change an entry, without warnings: a page of the agenda can bring many
  const together = chat.items.flatMap((i) => (i.type === "proposal" && i.state === "pending" && i.card.view.batch && !i.card.view.warnings.length ? [i.card] : []));
  const acceptTogether = () => startBulk(async () => {
    // one after the other: two appointments of a new client must find the same client
    for (const card of together) {
      const r = await acceptProposal(card.token, false).catch(() => ({ ok: false, message: tr("Se cortó la conexión con el servidor.") }));
      decide(card, r.ok ? "applied" : "failed", r.message);
    }
  });

  const examples = mode === "on"
    ? ["¿Qué citas hay mañana?", "Mueve la cita de las 11 de mañana a las 13:00", "¿Cuánto cobramos este mes?", "Sube el precio base del maquillaje social a $1,500"]
    : ["¿Qué citas hay mañana?", "¿Quién tiene más citas esta semana?", "¿Cuánto cobramos este mes?", "¿Cuál es el anticipo de una novia con Ana Paula?"];

  return (
    <>
      {!open && (
        <button type="button" onClick={() => setOpen(true)}
          className="fixed right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 inline-flex h-10 items-center gap-2 rounded-full bg-surface/85 pr-4 pl-1.5 text-[13px] font-semibold text-ink shadow-[0_0_0_0.5px_rgb(0_0_0/0.12),0_6px_20px_rgb(0_0_0/0.14)] backdrop-blur-xl transition hover:bg-surface hover:shadow-[0_0_0_0.5px_rgb(0_0_0/0.14),0_8px_26px_rgb(0_0_0/0.18)] lg:bottom-5 lg:right-5 dark:shadow-[0_0_0_0.5px_rgb(255_255_255/0.14),0_6px_20px_rgb(0_0_0/0.5)] print:hidden">
          <Glyph className="size-7" />
          <T>Asistente</T>
        </button>
      )}
      {open && (
        <section aria-label={tr("Asistente")}
          className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-paper sm:inset-auto sm:top-3 sm:right-3 sm:bottom-3 sm:w-[420px] sm:rounded-[18px] sm:bg-paper/90 sm:shadow-[0_0_0_0.5px_rgb(0_0_0/0.1),0_24px_60px_rgb(0_0_0/0.22)] sm:backdrop-blur-2xl dark:sm:shadow-[0_0_0_0.5px_rgb(255_255_255/0.12),0_24px_60px_rgb(0_0_0/0.6)] print:hidden">
          <header className="flex items-center gap-2.5 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3">
            <Glyph className="size-8" />
            <div className="min-w-0 flex-1 leading-tight">
              <div className="text-[15px] font-semibold"><T>Asistente</T></div>
              <div className="truncate text-xs text-muted">{tr(mode === "on" ? "Propone cambios; tú decides si se aplican" : "Solo consultas")}</div>
            </div>
            {chat.items.length > 0 && (
              <button type="button" disabled={busy || bulk} onClick={() => save(EMPTY)} title={tr("Nueva conversación")} aria-label={tr("Nueva conversación")}
                className="inline-flex size-7 items-center justify-center rounded-full bg-fill text-muted transition hover:bg-ink/10 hover:text-ink disabled:opacity-50"><Icon name="plus" size={14} stroke={2.4} /></button>
            )}
            <button type="button" onClick={() => setOpen(false)} aria-label={tr("Cerrar")}
              className="inline-flex size-7 items-center justify-center rounded-full bg-fill text-muted transition hover:bg-ink/10 hover:text-ink"><Icon name="close" size={13} stroke={2.4} /></button>
          </header>
          <div className="flex-1 space-y-2.5 overflow-y-auto px-4 pt-1 pb-4">
            {chat.items.length === 0 && (
              <div className="space-y-3">
                <p className="px-1 pt-2 text-[13px] text-muted"><T>Pregunta por citas, clientas, precios o números del estudio.</T></p>
                <div className="overflow-hidden rounded-xl bg-surface shadow-[var(--shadow-card)]">
                  {mode === "on" && (
                    <button type="button" onClick={() => library.current?.click()}
                      className="flex w-full items-center gap-2.5 border-b border-line/60 px-3.5 py-2.5 text-left text-[13px] transition hover:bg-fill">
                      <span className="flex-1"><T>Pasa al calendario una foto de la agenda</T></span><Icon name="photo" size={15} className="text-muted" />
                    </button>
                  )}
                  {examples.map((e) => (
                    <button key={e} type="button" onClick={() => ask(tr(e))}
                      className="flex w-full items-center gap-2.5 border-b border-line/60 px-3.5 py-2.5 text-left text-[13px] transition last:border-0 hover:bg-fill">
                      <span className="flex-1">{tr(e)}</span><Icon name="right" size={13} className="text-muted" />
                    </button>
                  ))}
                </div>
              </div>
            )}
            {chat.items.map((i, n) => (
              i.type === "user" ? <div key={n} className="ml-auto w-fit max-w-[85%] rounded-[18px] rounded-br-md bg-primary px-3.5 py-2 text-[14px] leading-snug whitespace-pre-wrap text-white">
                  {!!i.photos?.length && (
                    <div className={`flex flex-wrap gap-1.5 ${i.text ? "mb-2 pt-1" : "py-1"}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- a small data: URL, nothing to optimize */}
                      {i.photos.map((src, k) => <img key={k} src={src} alt={tr("Foto {n}", { n: k + 1 })} className="max-h-40 rounded-lg" />)}
                    </div>
                  )}
                  {i.text}
                </div>
              : i.type === "assistant" ? <div key={n} className="w-fit max-w-[92%] rounded-[18px] rounded-bl-md bg-surface px-3.5 py-2 text-[14px] leading-relaxed whitespace-pre-wrap shadow-[var(--shadow-card)]">{i.text}</div>
              : i.type === "error" ? <div key={n} role="alert" className="flex gap-2 rounded-xl bg-bad/10 px-3 py-2 text-[13px] text-bad"><Icon name="excl" size={15} className="mt-px shrink-0" /><span>{i.text}</span></div>
              : <Proposal key={i.card.id} item={i} onDecide={decide} locked={bulk} />
            ))}
            {together.length > 1 && !busy && (
              <button type="button" className="btn btn-primary w-full" disabled={bulk} onClick={acceptTogether}>
                {bulk ? tr("Aplicando…") : tr("Aceptar las {n} propuestas sin avisos", { n: together.length })}
              </button>
            )}
            {live && <div className="w-fit max-w-[92%] rounded-[18px] rounded-bl-md bg-surface px-3.5 py-2 text-[14px] leading-relaxed whitespace-pre-wrap shadow-[var(--shadow-card)]">{live}</div>}
            {busy && !live && (
              status ? <div className="px-1 text-[13px] text-muted">{status}</div>
              : <div role="status" aria-label={tr("Pensando…")} className="flex w-fit gap-1 rounded-[18px] rounded-bl-md bg-surface px-3.5 py-3 shadow-[var(--shadow-card)]">
                  {[0, 1, 2].map((d) => <span key={d} className="size-1.5 animate-bounce rounded-full bg-muted" style={{ animationDelay: `${d * 0.15}s` }} />)}
                </div>
            )}
            <div ref={end} />
          </div>
          <form className="px-3 pt-1 pb-[max(0.75rem,env(safe-area-inset-bottom))]" onSubmit={(e) => { e.preventDefault(); ask(text, photos); }}>
            {photoError && <p role="alert" className="px-2 pb-1.5 text-xs text-bad">{photoError}</p>}
            {(photos.length > 0 || reading) && (
              <div className="flex items-center gap-2 px-1 pb-2">
                {photos.map((p, n) => (
                  <div key={n} className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element -- a small data: URL, nothing to optimize */}
                    <img src={p.preview} alt={tr("Foto {n}", { n: n + 1 })} className="size-16 rounded-lg object-cover shadow-[var(--shadow-card)]" />
                    <button type="button" onClick={() => setPhotos((x) => x.filter((_, k) => k !== n))} aria-label={tr("Quitar foto {n}", { n: n + 1 })}
                      className="absolute -top-1.5 -right-1.5 inline-flex size-6 items-center justify-center rounded-full bg-ink text-paper"><Icon name="close" size={11} stroke={2.6} /></button>
                  </div>
                ))}
                {reading && <span role="status" className="text-xs text-muted"><T>Preparando foto…</T></span>}
              </div>
            )}
            {/* naming the formats makes an iPhone hand over its HEIC photos as JPEG */}
            <input ref={library} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden data-testid="assistant-photos"
              onChange={(e) => { addPhotos([...(e.target.files ?? [])]); e.target.value = ""; }} />
            <input ref={camera} type="file" accept="image/jpeg" capture="environment" hidden
              onChange={(e) => { addPhotos([...(e.target.files ?? [])]); e.target.value = ""; }} />
            <div className="flex items-end gap-1 rounded-[20px] bg-surface p-1 shadow-[var(--shadow-control)] focus-within:ring-2 focus-within:ring-primary/40">
              {/* a computer has no camera app to open: there only the file picker is offered */}
              <button type="button" disabled={busy || reading || photos.length >= MAX_PHOTOS} onClick={() => camera.current?.click()} aria-label={tr("Tomar foto")} title={tr("Tomar foto")}
                className="hidden size-8 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-fill hover:text-ink disabled:opacity-40 pointer-coarse:inline-flex"><Icon name="camera" size={18} /></button>
              <button type="button" disabled={busy || reading || photos.length >= MAX_PHOTOS} onClick={() => library.current?.click()} aria-label={tr("Subir fotos")} title={tr("Subir fotos")}
                className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-fill hover:text-ink disabled:opacity-40"><Icon name="photo" size={18} /></button>
              <textarea ref={input} value={text} onChange={(e) => setText(e.target.value)} rows={1} maxLength={4000} aria-label={tr("Escribe tu pregunta…")} placeholder={tr("Escribe tu pregunta…")}
                className="max-h-36 min-h-8 flex-1 resize-none border-0 bg-transparent py-1.5 text-[14px] leading-5 outline-none [field-sizing:content] placeholder:text-muted"
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(text, photos); } }}
                onPaste={(e) => { const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/")); if (files.length) { e.preventDefault(); addPhotos(files); } }} />
              <button disabled={busy || reading || bulk || (!text.trim() && !photos.length)} aria-label={tr("Enviar")} title={tr("Enviar")}
                className="mb-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-white transition hover:bg-[color-mix(in_oklab,var(--color-primary)_86%,black)] disabled:bg-fill disabled:text-muted">
                <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M10 16V4M5 9l5-5 5 5" /></svg>
              </button>
            </div>
          </form>
        </section>
      )}
    </>
  );
}

/** The assistant's round badge: a speech bubble with a spark, on the app's blue-to-indigo gradient. */
function Glyph({ className }: { className?: string }) {
  return (
    <span aria-hidden className={`inline-flex shrink-0 items-center justify-center rounded-full bg-[linear-gradient(150deg,#0a84ff,#5e5ce6)] text-white ${className ?? ""}`}>
      <svg width="55%" height="55%" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"><path d="M4 4.5h12v8H8.5L5 15.5v-3H4z" /><path d="M10 6.6l.6 1.3 1.3.6-1.3.6-.6 1.3-.6-1.3-1.3-.6 1.3-.6z" fill="currentColor" strokeWidth="0.8" /></svg>
    </span>
  );
}

function Proposal({ item, onDecide, locked }: { locked: boolean; item: Extract<ChatItem, { type: "proposal" }>; onDecide: (c: ProposalCard, s: "applied" | "rejected" | "failed", result?: string) => void }) {
  const { tr } = useTr();
  const { card } = item;
  const [notify, setNotify] = useState(false);
  const [applying, start] = useTransition();
  const pending = applying || locked;
  const accept = () => start(async () => {
    const r = await acceptProposal(card.token, notify);
    onDecide(card, r.ok ? "applied" : "failed", r.message);
  });
  return (
    <div className="rounded-xl bg-surface p-3.5 text-[13px] shadow-[var(--shadow-card)]">
      <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-accent"><Icon name="gear" size={13} /><T>Propuesta de cambio</T></div>
      <div className="mb-2 text-[14px] font-semibold">{card.view.title}</div>
      <dl className="space-y-1.5 rounded-lg bg-fill/60 px-3 py-2">
        {card.view.lines.map((l) => (
          <div key={l.label}>
            <dt className="text-xs text-muted">{l.label}</dt>
            <dd className="break-words">{l.before && <><span className="text-muted line-through">{l.before}</span> <span aria-hidden>→</span> </>}<span className="font-medium">{l.after}</span></dd>
          </div>
        ))}
      </dl>
      {card.view.warnings.length > 0 && <ul className="mt-2 space-y-1 rounded-lg bg-warn/10 px-3 py-2 text-xs text-warn">{card.view.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
      {item.state === "pending" ? (
        <div className="mt-3 space-y-2">
          {card.view.canNotify && (
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} className="size-4 accent-primary" /><T>Avisar a la clienta del cambio</T></label>
          )}
          <div className="flex gap-2">
            <button type="button" className="btn btn-primary btn-sm flex-1" disabled={pending} onClick={accept}>{tr(applying ? "Aplicando…" : "Aceptar")}</button>
            <button type="button" className="btn btn-sm flex-1" disabled={pending} onClick={() => onDecide(card, "rejected")}><T>Rechazar</T></button>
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
