"use client";
import { useActionState, useEffect, useState } from "react";
import { submitKeepingValues } from "@/components/keep-values";
import { bookAction } from "./actions";
import { fmt, type PublicDict } from "@/messages/public";
import { clock } from "@/lib/clock";

/** maxDate: last day this service can be booked (its calendar opens that far ahead) */
type Svc = { id: string; name: string; description: string | null; durationMin: number; fromCents: number; toCents: number; deposit: { fixedCents: number } | { percent: number } | null; maxDate: string; maxDateLabel: string };
type ArtistOpt = { id: string; name: string; color: string; photoUrl: string | null; priceCents: number; depositCents: number; slots: string[] };
const mxn = (c: number) => new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 }).format(c / 100);
const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();

export function BookingForm(p: { locale: "es" | "en"; t: PublicDict["book"]; services: Svc[]; minDate: string; policy: string; holdMinutes: number; emailRequired: boolean }) {
  const L = p.t;
  const [serviceId, setServiceId] = useState("");
  const [date, setDate] = useState("");
  // results and choices are keyed by the query, so changing service or date clears the artist and time without extra renders
  const svc = p.services.find((x) => x.id === serviceId);
  const tooFar = !!svc && !!date && date > svc.maxDate;
  const key = serviceId && date && !tooFar ? `${serviceId}|${date}` : "";
  const [result, setResult] = useState<{ key: string; artists: ArtistOpt[] } | null>(null);
  const [chosen, setChosen] = useState<{ key: string; artistId: string } | null>(null);
  const [picked, setPicked] = useState<{ key: string; time: string } | null>(null);
  const options = key && result?.key === key ? result.artists : null;
  const artistId = key && chosen?.key === key ? chosen.artistId : "";
  const artist = options?.find((a) => a.id === artistId) ?? null;
  const timeKey = `${key}|${artistId}`;
  const time = artist && picked?.key === timeKey ? picked.time : "";
  const [state, action, pending] = useActionState(bookAction, {});

  useEffect(() => {
    if (!key) return;
    let live = true;
    fetch(`/api/public/slots?service=${serviceId}&date=${date}`).then((r) => r.json())
      .then((j) => live && setResult({ key, artists: j.artists ?? [] })).catch(() => live && setResult({ key, artists: [] }));
    return () => { live = false; };
  }, [key, serviceId, date]);

  const priceText = (x: Svc) => (x.fromCents === x.toCents ? mxn(x.fromCents) : `${L.from} ${mxn(x.fromCents)}`);
  const depositText = (x: Svc) => (!x.deposit ? "" : "percent" in x.deposit ? ` · ${fmt(L.depositPercent, { pct: x.deposit.percent })}` : ` · ${L.deposit} ${mxn(x.deposit.fixedCents)}`);
  // artists with times first, in the studio's order
  const sorted = options ? [...options.filter((a) => a.slots.length), ...options.filter((a) => !a.slots.length)] : null;

  if (!p.services.length) return <p className="card p-6 text-center">{L.none}</p>;
  return (
    <form action={action} onSubmit={submitKeepingValues(action)} className="space-y-4">
      <input type="hidden" name="lang" value={p.locale} />
      <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />
      <section className="card p-4 sm:p-5">
        <h2 className="mb-3 text-xl">{L.service}</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          {p.services.map((x) => (
            <label key={x.id} className={`card cursor-pointer p-3 ${serviceId === x.id ? "border-ink ring-2 ring-ink/20" : "hover:border-ink/40"}`}>
              <input type="radio" name="serviceId" value={x.id} checked={serviceId === x.id} onChange={() => setServiceId(x.id)} className="sr-only" />
              <div className="font-medium">{x.name}</div>
              <div className="text-sm text-muted">{x.durationMin} min · {priceText(x)}{depositText(x)}</div>
              {x.description && <div className="mt-1 text-xs text-muted">{x.description}</div>}
            </label>
          ))}
        </div>
      </section>
      {svc && (
        <section className="card space-y-3 p-4 sm:p-5">
          <h2 className="text-xl">{L.when}</h2>
          <input type="date" name="date" min={p.minDate} max={svc.maxDate} value={date} onChange={(e) => setDate(e.target.value)} required className="input sm:w-auto" aria-label={L.dateLabel} />
          {tooFar ? <p role="alert" className="text-sm text-bad">{fmt(L.notOpenYet, { date: svc.maxDateLabel })}</p> : <p className="text-xs text-muted">{fmt(L.openUntil, { date: svc.maxDateLabel })}</p>}
        </section>
      )}
      {svc && date && !tooFar && (
        <section className="card space-y-3 p-4 sm:p-5">
          <div>
            <h2 className="text-xl">{L.chooseArtist}</h2>
            {svc.fromCents !== svc.toCents && <p className="text-sm text-muted">{L.artistNote}</p>}
          </div>
          {sorted === null && <p className="text-sm text-muted">{L.searching}</p>}
          {sorted && !sorted.some((a) => a.slots.length) && <p className="text-sm">{L.noSlots}</p>}
          {sorted && sorted.length > 0 && (
            <div role="radiogroup" aria-label={L.artistLabel} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {sorted.map((a) => {
                const free = a.slots.length > 0;
                return (
                  <label key={a.id} className={`card flex items-center gap-3 p-3 ${!free ? "cursor-not-allowed opacity-50" : artistId === a.id ? "cursor-pointer border-ink ring-2 ring-ink/20" : "cursor-pointer hover:border-ink/40"}`}>
                    <input type="radio" name="artistId" value={a.id} checked={artistId === a.id} disabled={!free} onChange={() => setChosen({ key, artistId: a.id })} className="sr-only" />
                    {a.photoUrl
                      // eslint-disable-next-line @next/next/no-img-element -- served by our own route, small and already sized
                      ? <img src={a.photoUrl} alt="" className="h-16 w-16 shrink-0 rounded-full object-cover" />
                      : <span aria-hidden="true" className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full text-lg font-medium text-white" style={{ background: a.color }}>{initials(a.name)}</span>}
                    <span className="min-w-0">
                      <span className="block font-medium">{a.name}</span>
                      <span className="block text-sm">{mxn(a.priceCents)}</span>
                      <span className="block text-xs text-muted">{free ? (a.depositCents ? `${L.deposit} ${mxn(a.depositCents)}` : "") : L.noTimesArtist}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          )}
          {artist && (
            <div className="space-y-2 border-t border-line pt-3">
              <h3 className="text-sm font-medium">{fmt(L.timesFor, { artist: artist.name })}</h3>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(4.75rem,1fr))] gap-2 sm:flex sm:flex-wrap">
                {artist.slots.map((t) => <button type="button" key={t} onClick={() => setPicked({ key: timeKey, time: t })} className={`btn tabular-nums ${time === t ? "btn-primary" : ""}`}>{clock(t, p.locale)}</button>)}
              </div>
            </div>
          )}
          <input type="hidden" name="time" value={time} />
        </section>
      )}
      {svc && artist && time && (
        <section className="card space-y-3 p-4 sm:p-5">
          <h2 className="text-xl">{L.details}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label><span className="label">{L.name}</span><input name="fullName" required className="input" autoComplete="name" /></label>
            <label><span className="label">{L.whatsapp}</span><input name="phone" required inputMode="tel" className="input" autoComplete="tel" /></label>
            <label><span className="label">{L.email}</span><input name="email" type="email" required={p.emailRequired} className="input" autoComplete="email" /></label>
            <label><span className="label">{L.instagram}</span><input name="instagram" className="input" /></label>
            <label className="sm:col-span-2"><span className="label">{L.notes}</span><textarea name="notes" rows={2} className="input" /></label>
          </div>
          <p className="rounded-md bg-sand/60 p-3 text-xs">{p.policy}</p>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="policy" required className="mt-0.5 size-4 shrink-0 accent-ink" /> {L.acceptPolicy}</label>
          {state.error && <p role="alert" className="text-sm text-bad">{state.error}</p>}
          <button className="btn btn-primary w-full py-2.5 text-base" disabled={pending}>
            {pending ? L.booking : artist.depositCents ? fmt(L.payDeposit, { amount: mxn(artist.depositCents) }) : L.confirm}
          </button>
          {artist.depositCents > 0 && <p className="text-center text-xs text-muted">{fmt(L.holdNote, { minutes: p.holdMinutes })}</p>}
        </section>
      )}
    </form>
  );
}
