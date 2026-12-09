"use client";
import { useEffect, useState } from "react";

export function Reschedule({ token, serviceId, currentDate, minDate, maxDate, action }: { token: string; serviceId: string; currentDate: string; minDate: string; maxDate: string; action: (fd: FormData) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(currentDate);
  const [result, setResult] = useState<{ date: string; slots: string[] } | null>(null);
  const [picked, setPicked] = useState<{ date: string; time: string } | null>(null);
  const slots = date && result?.date === date ? result.slots : null;
  const time = picked?.date === date ? picked.time : "";
  const setTime = (t: string) => setPicked({ date, time: t });
  useEffect(() => {
    if (!date || !open) return;
    let live = true;
    fetch(`/api/public/slots?service=${serviceId}&date=${date}&manage=${token}`).then((r) => r.json())
      .then((j) => live && setResult({ date, slots: j.slots ?? [] })).catch(() => live && setResult({ date, slots: [] }));
    return () => { live = false; };
  }, [date, serviceId, token, open]);
  if (!open) return <div className="text-center"><button type="button" className="btn" onClick={() => setOpen(true)}>Cambiar fecha u hora</button></div>;
  return (
    <form action={action} className="space-y-3 rounded-md border border-line p-3">
      <input type="hidden" name="token" value={token} /><input type="hidden" name="time" value={time} />
      <input type="date" name="date" min={minDate} max={maxDate} value={date} onChange={(e) => setDate(e.target.value)} className="input" aria-label="Nueva fecha" />
      {slots && (slots.length ? <div className="flex flex-wrap gap-2">{slots.map((t) => <button type="button" key={t} onClick={() => setTime(t)} className={`btn btn-sm ${time === t ? "btn-primary" : ""}`}>{t}</button>)}</div> : <p className="text-sm">Sin horarios ese día.</p>)}
      <button className="btn btn-primary w-full" disabled={!time}>Confirmar cambio</button>
    </form>
  );
}
