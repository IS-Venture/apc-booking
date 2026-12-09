"use client";
import { useActionState, useEffect, useState } from "react";
import { submitKeepingValues } from "@/components/keep-values";
import { bookAction } from "./actions";

type Svc = { id: string; name: string; description: string | null; durationMin: number; priceCents: number; deposit: number; skill: string };
const mxn = (c: number) => new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 }).format(c / 100);

export function BookingForm(p: { services: Svc[]; artists: { id: string; name: string; skills: string[] }[]; minDate: string; maxDate: string; policy: string; holdMinutes: number }) {
  const [serviceId, setServiceId] = useState("");
  const [artistId, setArtistId] = useState("");
  const [date, setDate] = useState("");
  // results are keyed by the query, so changing service/date/artist shows "searching" and clears the time without extra renders
  const key = serviceId && date ? `${serviceId}|${date}|${artistId}` : "";
  const [result, setResult] = useState<{ key: string; slots: string[] } | null>(null);
  const [picked, setPicked] = useState<{ key: string; time: string } | null>(null);
  const slots = key && result?.key === key ? result.slots : null;
  const time = key && picked?.key === key ? picked.time : "";
  const setTime = (t: string) => setPicked({ key, time: t });
  const [state, action, pending] = useActionState(bookAction, {});
  const svc = p.services.find((x) => x.id === serviceId);

  useEffect(() => {
    if (!key) return;
    let live = true;
    fetch(`/api/public/slots?service=${serviceId}&date=${date}${artistId ? `&artist=${artistId}` : ""}`).then((r) => r.json())
      .then((j) => live && setResult({ key, slots: j.slots ?? [] })).catch(() => live && setResult({ key, slots: [] }));
    return () => { live = false; };
  }, [key, serviceId, date, artistId]);

  if (!p.services.length) return <p className="card p-6 text-center">Por ahora no hay servicios para reservar en línea. Escríbenos por WhatsApp.</p>;
  return (
    <form action={action} onSubmit={submitKeepingValues(action)} className="space-y-4">
      <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />
      <section className="card p-5">
        <h2 className="mb-3 text-xl">Servicio</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          {p.services.map((x) => (
            <label key={x.id} className={`card cursor-pointer p-3 ${serviceId === x.id ? "border-ink ring-2 ring-ink/20" : "hover:border-ink/40"}`}>
              <input type="radio" name="serviceId" value={x.id} checked={serviceId === x.id} onChange={() => setServiceId(x.id)} className="sr-only" />
              <div className="font-medium">{x.name}</div>
              <div className="text-sm text-muted">{x.durationMin} min · desde {mxn(x.priceCents)}{x.deposit ? ` · anticipo ${mxn(x.deposit)}` : ""}</div>
              {x.description && <div className="mt-1 text-xs text-muted">{x.description}</div>}
            </label>
          ))}
        </div>
      </section>
      {svc && (
        <section className="card space-y-3 p-5">
          <h2 className="text-xl">Fecha y hora</h2>
          <div className="flex flex-wrap gap-3">
            <input type="date" name="date" min={p.minDate} max={p.maxDate} value={date} onChange={(e) => setDate(e.target.value)} required className="input w-auto" aria-label="Fecha" />
            <select name="artistId" value={artistId} onChange={(e) => setArtistId(e.target.value)} className="input w-auto" aria-label="Artista">
              <option value="">Cualquier artista</option>
              {p.artists.filter((a) => a.skills.includes(svc.skill)).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
          {date && slots === null && <p className="text-sm text-muted">Buscando horarios…</p>}
          {slots && !slots.length && <p className="text-sm">No hay horarios ese día. Prueba otra fecha.</p>}
          {slots && slots.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {slots.map((t) => <button type="button" key={t} onClick={() => setTime(t)} className={`btn ${time === t ? "btn-primary" : ""}`}>{t}</button>)}
            </div>
          )}
          <input type="hidden" name="time" value={time} />
        </section>
      )}
      {svc && time && (
        <section className="card space-y-3 p-5">
          <h2 className="text-xl">Tus datos</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label><span className="label">Nombre *</span><input name="fullName" required className="input" autoComplete="name" /></label>
            <label><span className="label">WhatsApp *</span><input name="phone" required inputMode="tel" className="input" autoComplete="tel" /></label>
            <label><span className="label">Correo *</span><input name="email" type="email" required className="input" autoComplete="email" /></label>
            <label><span className="label">Instagram</span><input name="instagram" className="input" /></label>
            <label className="sm:col-span-2"><span className="label">Notas (alergias, evento…)</span><textarea name="notes" rows={2} className="input" /></label>
          </div>
          <p className="rounded-md bg-sand/60 p-3 text-xs">{p.policy}</p>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="policy" required className="mt-1" /> Acepto la política de cancelación.</label>
          {state.error && <p role="alert" className="text-sm text-bad">{state.error}</p>}
          <button className="btn btn-primary w-full py-2.5 text-base" disabled={pending}>
            {pending ? "Reservando…" : svc.deposit ? `Apartar y pagar anticipo de ${mxn(svc.deposit)}` : "Confirmar cita"}
          </button>
          {svc.deposit > 0 && <p className="text-center text-xs text-muted">Apartamos tu horario {p.holdMinutes} minutos mientras pagas.</p>}
        </section>
      )}
    </form>
  );
}
