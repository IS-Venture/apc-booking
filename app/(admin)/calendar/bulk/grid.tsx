"use client";
import { useState, useTransition } from "react";
import { bulkSave, type BulkRow, type BulkResult } from "../actions";
import { T, useTr } from "@/components/staff-lang";

/** other = the name in the other language, so pasted rows match in Spanish or English */
type Opt = { id: string; name: string; other?: string | null };
const EMPTY = (date: string): BulkRow => ({ date, time: "", artistId: "", serviceId: "", durationMin: "", clientName: "", phone: "", notes: "" });
const COLS: (keyof BulkRow)[] = ["date", "time", "artistId", "serviceId", "durationMin", "clientName", "phone", "notes"];

function matchByName(list: Opt[], text: string): string {
  const t = text.trim().toLowerCase();
  if (!t) return "";
  const any = (ok: (name: string) => boolean) => list.find((o) => [o.name, o.other].some((n) => !!n && ok(n.toLowerCase())));
  return (any((n) => n === t) ?? any((n) => n.startsWith(t)) ?? any((n) => n.includes(t)))?.id ?? "";
}

/** Accepts 2026-12-09, 9/12/2026, 9/12 (current year) */
function parseDate(s: string, fallback: string): string {
  const t = s.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = t.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/);
  if (!m) return fallback;
  const y = m[3] ? (m[3].length === 2 ? `20${m[3]}` : m[3]) : fallback.slice(0, 4);
  return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}
function parseTime(s: string): string {
  const m = s.trim().toLowerCase().match(/^(\d{1,2})(?::|\.)?(\d{2})?\s*(am|pm)?$/);
  if (!m) return s.trim();
  let h = Number(m[1]);
  if (m[3] === "pm" && h < 12) h += 12;
  if (m[3] === "am" && h === 12) h = 0;
  return `${String(h).padStart(2, "0")}:${m[2] ?? "00"}`;
}

export function BulkGrid({ artists, services, today }: { artists: Opt[]; services: (Opt & { durationMin: number })[]; today: string }) {
  const [rows, setRows] = useState<BulkRow[]>(() => Array.from({ length: 8 }, () => EMPTY(today)));
  const [results, setResults] = useState<Record<number, BulkResult>>({});
  const [allowDup, setAllowDup] = useState(false);
  const [pending, start] = useTransition();
  const { tr } = useTr();

  const set = (i: number, k: keyof BulkRow, v: string) => setRows((r) => r.map((row, n) => (n === i ? { ...row, [k]: v } : row)));

  function importText(text: string) {
    if (!text.trim()) return;
    const parsed = text.trim().split(/\r?\n/).map((line) => {
      const c = line.split("\t");
      return {
        date: parseDate(c[0] ?? "", today), time: parseTime(c[1] ?? ""), artistId: matchByName(artists, c[2] ?? ""), serviceId: matchByName(services, c[3] ?? ""),
        durationMin: (c[4] ?? "").replace(/\D/g, ""), clientName: (c[5] ?? "").trim(), phone: (c[6] ?? "").trim(), notes: (c[7] ?? "").trim(),
      } satisfies BulkRow;
    });
    setRows((r) => {
      const kept = r.filter((x) => x.time || x.clientName);
      return [...kept, ...parsed];
    });
    setResults({});
  }

  function save() {
    start(async () => {
      const res = await bulkSave(rows, allowDup);
      const map = Object.fromEntries(res.map((x) => [x.index, x]));
      setResults(map);
      // keep only rows that failed, so they can be fixed and saved again
      const failed = rows.filter((_, i) => map[i] && !map[i].ok);
      if (res.length && failed.length === 0) setRows(Array.from({ length: 8 }, () => EMPTY(rows[0]?.date || today)));
    });
  }

  const okCount = Object.values(results).filter((r) => r.ok).length;
  const badCount = Object.values(results).filter((r) => !r.ok).length;

  return (
    <div className="card overflow-x-auto p-3">
      <details className="mb-3">
        <summary className="cursor-pointer text-sm font-medium"><T>Pegar desde Excel / Google Sheets</T></summary>
        <textarea rows={4} className="input mt-2 font-mono text-xs" placeholder={["9/12/2026", "10:00", "Carla", tr("Maquillaje social"), "", "María López", "33 1234 5678", tr("boda civil")].join("\t")}
          onPaste={(e) => { e.preventDefault(); importText(e.clipboardData.getData("text")); }} aria-label={tr("Pegar filas")} />
        <p className="text-xs text-muted"><T>Pega aquí las filas copiadas; se agregan a la tabla para revisarlas antes de guardar. Artista y servicio se reconocen por nombre.</T></p>
      </details>
      <table className="table min-w-[1000px]">
        <thead><tr><th><T>Fecha</T></th><th><T>Hora</T></th><th><T>Artista</T></th><th><T>Servicio</T></th><th><T>Min</T></th><th><T>Clienta</T></th><th><T>Teléfono</T></th><th><T>Notas</T></th><th></th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={results[i] ? (results[i].ok ? "bg-ok/5" : "bg-bad/5") : ""}>
              {COLS.map((k) => (
                <td key={k} className="p-1">
                  {k === "artistId" ? (
                    <select value={r.artistId} onChange={(e) => set(i, k, e.target.value)} className="input px-1"><option value="">—</option>{artists.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
                  ) : k === "serviceId" ? (
                    <select value={r.serviceId} onChange={(e) => set(i, k, e.target.value)} className="input px-1"><option value="">—</option>{services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
                  ) : (
                    <input value={r[k]} onChange={(e) => set(i, k, e.target.value)}
                      type={k === "date" ? "date" : k === "time" ? "time" : "text"} className="input px-1" aria-label={`${k} fila ${i + 1}`}
                      placeholder={k === "durationMin" ? "auto" : ""} />
                  )}
                </td>
              ))}
              <td className="w-56 p-1 text-xs">{results[i] && <span className={results[i].ok ? "text-ok" : "text-bad"}>{tr(results[i].message)}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" className="btn" onClick={() => setRows((r) => [...r, ...Array.from({ length: 5 }, () => EMPTY(r.at(-1)?.date || today))])}><T>+ 5 filas</T></button>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={allowDup} onChange={(e) => setAllowDup(e.target.checked)} /> <T>Guardar aunque parezca duplicado</T></label>
        <button type="button" className="btn btn-primary" disabled={pending} onClick={save}>{pending ? <T>Guardando…</T> : <T>Guardar todo</T>}</button>
        {(okCount > 0 || badCount > 0) && <span className="text-sm">{okCount} <T>guardadas ·</T> {badCount} <T>con problema</T></span>}
        
      </div>
    </div>
  );
}
