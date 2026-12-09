"use client";
import { useActionState, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { submitKeepingValues } from "@/components/keep-values";
import { submitBridalForm, type FormState } from "./actions";

type Avail = { ana_paula: { available: boolean; fewSpots: boolean }; team: { available: boolean; fewSpots: boolean } };

export function BridalForm(p: {
  destinations: { id: string; name: string }[]; packages: { option: string; name: string; includes: string | null }[];
  howFound: string[]; maxSocials: number; minDate: string; initialDate: string; privacyUrl: string;
}) {
  const [date, setDate] = useState(p.initialDate);
  const [result, setResult] = useState<{ date: string; avail: Avail | null } | null>(null);
  const [chosen, setOption] = useState<"" | "ana_paula" | "team">("");
  const [dest, setDest] = useState("");
  // time the form was first shown (bot check), written straight to the hidden input so render stays pure
  const t0 = useRef<HTMLInputElement>(null);
  useEffect(() => { if (t0.current) t0.current.defaultValue = String(Date.now()); }, []); // not a React prop: React leaves it alone, and form reset keeps it
  const origin = useSyncExternalStore(() => () => {}, () => window.location.origin, () => "");
  const [state, action, pending] = useActionState<FormState, FormData>(submitBridalForm, {});

  const checkable = !!date && date >= p.minDate;
  const avail = checkable && result?.date === date ? result.avail : null;
  const loading = checkable && result?.date !== date;
  useEffect(() => {
    if (!checkable) return;
    let live = true;
    fetch(`/api/public/bridal-availability?date=${date}`).then((r) => r.json())
      .then((j) => live && setResult({ date, avail: j.error ? null : j })).catch(() => live && setResult({ date, avail: null }));
    return () => { live = false; };
  }, [date, checkable]);
  // a package that is not available on the chosen date cannot stay selected
  const option = chosen && avail && !avail[chosen].available ? "" : chosen;

  const pkg = (o: string) => p.packages.find((x) => x.option === o);
  const shareUrl = origin && date ? `${origin}/novias?fecha=${date}` : "";

  return (
    <form action={action} onSubmit={submitKeepingValues(action)} className="space-y-6">
      <input type="hidden" name="t0" ref={t0} />
      <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />
      <section className="card p-5">
        <h2 className="mb-3 text-xl">1. ¿Cuándo es tu boda?</h2>
        <input type="date" name="weddingDate" min={p.minDate} value={date} onChange={(e) => setDate(e.target.value)} required className="input max-w-xs text-base" aria-label="Fecha de la boda" />
        {loading && <p className="mt-2 text-sm text-muted">Revisando disponibilidad…</p>}
        {shareUrl && <p className="mt-2 text-xs text-muted">¿Quieres compartir esta fecha con tu mamá o tu planner? <button type="button" className="link" onClick={() => navigator.clipboard?.writeText(shareUrl)}>Copiar enlace</button></p>}
      </section>

      {avail && (
        <section className="card p-5">
          <h2 className="mb-3 text-xl">2. Elige tu opción</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {(["ana_paula", "team"] as const).map((o) => {
              const a = avail[o];
              const info = pkg(o);
              return (
                <label key={o} className={`card block cursor-pointer p-4 ${!a.available ? "opacity-50" : option === o ? "border-ink ring-2 ring-ink/20" : "hover:border-ink/40"}`}>
                  <input type="radio" name="option" value={o} disabled={!a.available} checked={option === o} onChange={() => setOption(o)} className="sr-only" />
                  <div className="serif text-xl">{info?.name ?? (o === "ana_paula" ? "Con Ana Paula" : "Equipo APC")}</div>
                  {info?.includes && <p className="mt-1 text-sm text-muted">{info.includes}</p>}
                  <div className="mt-2 text-sm font-medium">
                    {!a.available ? <span className="text-bad">No disponible en esta fecha</span> : a.fewSpots ? <span className="text-warn">Disponible · quedan pocos lugares</span> : <span className="text-ok">Disponible</span>}
                  </div>
                </label>
              );
            })}
          </div>
          {!avail.ana_paula.available && !avail.team.available && <p className="mt-3 text-sm">Esta fecha ya está completa. Escríbenos por WhatsApp y vemos alternativas.</p>}
          <p className="mt-3 text-xs text-muted">La disponibilidad es informativa: la fecha se aparta únicamente con el pago del anticipo.</p>
        </section>
      )}

      {avail && option && (
        <section className="card space-y-3 p-5">
          <h2 className="text-xl">3. Cuéntanos de tu boda</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label><span className="label">Tu nombre *</span><input name="fullName" required className="input" autoComplete="name" /></label>
            <label><span className="label">WhatsApp *</span><input name="phone" required inputMode="tel" className="input" placeholder="33 1234 5678" autoComplete="tel" /></label>
            <label><span className="label">Correo *</span><input name="email" type="email" required className="input" autoComplete="email" /></label>
            <label><span className="label">Instagram</span><input name="instagram" className="input" placeholder="@usuario" /></label>
            <label><span className="label">¿Dónde es la boda?</span>
              <select name="destinationId" value={dest} onChange={(e) => setDest(e.target.value)} className="input"><option value="">Elige…</option>{p.destinations.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}<option value="other">Otro lugar</option></select>
            </label>
            {dest === "other" && <label><span className="label">¿Cuál?</span><input name="destinationOther" className="input" /></label>}
            <label><span className="label">Lugar / venue</span><input name="venue" className="input" /></label>
            <label><span className="label">¿A qué hora necesitas estar lista?</span><input type="time" name="readyByTime" className="input" /><span className="text-[11px] text-muted">Si aún no sabes, déjalo vacío.</span></label>
            <label><span className="label">¿Cuántas personas además de ti? (mamá, damas…)</span><input type="number" name="extraSocials" min={0} max={p.maxSocials} defaultValue={0} className="input" /></label>
            <label><span className="label">¿Te interesa peinado?</span><select name="hairInterest" className="input"><option value="yes">Sí</option><option value="unsure">Aún no sé</option><option value="no">No</option></select></label>
            <label><span className="label">¿Cómo nos conociste?</span><select name="howFound" className="input"><option value="">—</option>{p.howFound.map((h) => <option key={h}>{h}</option>)}</select></label>
            <label className="sm:col-span-2"><span className="label">Algo más que debamos saber</span><textarea name="notes" rows={3} className="input" /></label>
          </div>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="privacy" required className="mt-1" /> <span>Acepto el <a href={p.privacyUrl} target="_blank" className="link">aviso de privacidad</a> y que me contacten por WhatsApp y correo sobre mi cotización.</span></label>
          {state.error && <p role="alert" className="text-sm text-bad">{state.error}</p>}
          <button className="btn btn-primary w-full py-2.5 text-base" disabled={pending}>{pending ? "Enviando…" : "Quiero mi cotización"}</button>
        </section>
      )}
    </form>
  );
}
