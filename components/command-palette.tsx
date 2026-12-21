"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { quickSearch, type SearchHit } from "@/app/(admin)/search-actions";
import { Icon, type IconName } from "./icons";
import { useTr } from "./staff-lang";

export type PaletteCommand = { href: string; label: string; icon: IconName };

type Row = { key: string; href: string; icon: IconName; tint: string; title: string; detail?: string; group: string };

/**
 * ⌘K (Ctrl+K) or any element with `data-search-open`: search clients, appointments and brides, or jump to a page.
 * The first row is the next thing to do for what was found (her next appointment, the bride's next step).
 */
export function CommandPalette({ commands }: { commands: PaletteCommand[] }) {
  const { tr, te, fdt, fd, locale } = useTr();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; next: SearchHit | null; hits: SearchHit[] }>({ q: "", next: null, hits: [] });
  const [sel, setSel] = useState(0);
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen((v) => !v); }
    };
    const onClick = (e: MouseEvent) => { if ((e.target as HTMLElement).closest?.("[data-search-open]")) { e.preventDefault(); setOpen(true); } };
    window.addEventListener("keydown", onKey);
    document.addEventListener("click", onClick);
    return () => { window.removeEventListener("keydown", onKey); document.removeEventListener("click", onClick); };
  }, []);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => input.current?.focus(), 0);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { clearTimeout(t); document.body.style.overflow = prev; };
  }, [open]);

  // search as she types, a moment after the last key
  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) return;
    const t = setTimeout(() => start(async () => {
      const r = await quickSearch(text);
      setFound({ q: text, ...r });
      setSel(0);
    }), 180);
    return () => clearTimeout(t);
  }, [q]);

  const rows = useMemo<Row[]>(() => {
    const text = q.trim().toLowerCase();
    const describe = (h: SearchHit, group: string): Row => {
      if (h.kind === "appt") {
        const service = (locale === "en" ? h.serviceEn ?? h.service : h.service) ?? tr(h.bridal ? "Novia" : "Cita");
        return { key: h.kind + h.id, href: h.href, icon: "calendar", tint: h.bridal ? "bg-novia" : "bg-warn", group, title: h.name, detail: [fdt(h.at, "EEE d MMM, HH:mm"), service, te("appointmentStatus", h.status)].join(" · ") };
      }
      if (h.kind === "bride") return { key: h.kind + h.id, href: h.href, icon: "heart", tint: "bg-novia", group, title: h.name, detail: [h.nextAction ? tr(h.nextAction) : te("stage", h.stage), tr("Boda {date}", { date: fd(h.weddingDate, "d MMM yyyy") })].join(" · ") };
      return { key: h.kind + h.id, href: h.href, icon: "person", tint: "bg-info", group, title: h.name, detail: [h.phone, h.instagram && `@${h.instagram}`].filter(Boolean).join(" · ") || undefined };
    };
    const live = found.q === q.trim() && text.length >= 2;
    const out: Row[] = [];
    if (live && found.next) out.push(describe(found.next, "Siguiente"));
    if (live) for (const h of found.hits) out.push(describe(h, h.kind === "appt" ? "Citas" : h.kind === "bride" ? "Novias" : "Clientes"));
    for (const c of commands) if (!text || tr(c.label).toLowerCase().includes(text)) out.push({ key: "cmd" + c.href, href: c.href, icon: c.icon, tint: "bg-muted", group: "Ir a", title: tr(c.label) });
    return out;
  }, [q, found, commands, tr, te, fdt, fd, locale]);

  const close = () => { setOpen(false); setQ(""); setSel(0); };
  const go = (r: Row | undefined) => { if (!r) return; close(); router.push(r.href); };

  useEffect(() => {
    list.current?.querySelector(`[data-idx="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 px-3 pt-[12vh] backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div role="dialog" aria-modal aria-label={tr("Buscar")} data-testid="command-palette" className="flex max-h-[70vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-surface shadow-2xl ring-1 ring-black/10">
        <div className="flex items-center gap-2.5 border-b border-line px-4">
          <Icon name="search" size={18} className="text-muted" />
          <input
            ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Buscar clienta, cita o novia…")}
            aria-label={tr("Buscar")} role="combobox" aria-expanded aria-controls="palette-list" aria-activedescendant={rows[sel] ? `palette-${sel}` : undefined}
            className="h-13 min-w-0 flex-1 bg-transparent text-[17px] text-ink outline-none placeholder:text-muted"
            onKeyDown={(e) => {
              if (e.key === "Escape") close();
              else if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(rows.length - 1, s + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
              else if (e.key === "Enter") { e.preventDefault(); go(rows[sel]); }
            }}
          />
          {pending && <span className="size-4 animate-spin rounded-full border-2 border-line border-t-primary" aria-hidden />}
          <kbd className="rounded border border-line px-1.5 text-[11px] text-muted max-sm:hidden">esc</kbd>
        </div>
        <ul ref={list} id="palette-list" role="listbox" className="overflow-y-auto p-1.5">
          {rows.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted">{q.trim().length >= 2 && !pending ? tr("Sin resultados") : tr("Escribe un nombre, teléfono o @usuario")}</li>}
          {rows.map((r, i) => (
            <li key={r.key} role="presentation">
              {r.group !== rows[i - 1]?.group && <div className={clsx("px-3 pt-2 pb-1 text-[11px] font-semibold", r.group === "Siguiente" ? "text-primary" : "text-muted")}>{tr(r.group)}</div>}
              <button
                type="button" id={`palette-${i}`} data-idx={i} role="option" aria-selected={i === sel}
                onMouseMove={() => setSel(i)} onClick={() => go(r)}
                className={clsx("flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm", i === sel ? "bg-primary text-white" : "text-ink")}
              >
                <span className={clsx("ico size-7", r.tint)}><Icon name={r.icon} size={14} stroke={2.2} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{r.title}</span>
                  {r.detail && <span className={clsx("block truncate text-xs", i === sel ? "text-white/85" : "text-muted")}>{r.detail}</span>}
                </span>
                {i === sel && <Icon name="right" size={14} />}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
