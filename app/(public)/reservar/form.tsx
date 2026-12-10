"use client";
import { useActionState, useEffect, useState } from "react";
import { submitKeepingValues } from "@/components/keep-values";
import { bookAction } from "./actions";
import { fmt, type PublicDict } from "@/messages/public";
import { clock } from "@/lib/clock";
import { StepHeader, StepSummary } from "@/components/form-steps";

/** maxDate: last day this service can be booked (its calendar opens that far ahead) */
type Svc = { id: string; name: string; description: string | null; durationMin: number; fromCents: number; toCents: number; deposit: { fixedCents: number } | { percent: number } | null; maxDate: string; maxDateLabel: string };
type ArtistOpt = { id: string; name: string; color: string; photoUrl: string | null; priceCents: number; depositCents: number; slots: string[] };
const mxn = (c: number) => new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 }).format(c / 100);
const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();

export function BookingForm(p: { locale: "es" | "en"; t: PublicDict["book"]; common: PublicDict["common"]; services: Svc[]; minDate: string; policy: string; holdMinutes: number; emailRequired: boolean }) {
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

  // the form walks through one question at a time; every field stays in the form so one submit sends all
  const [step, setStepNow] = useState(0);
  const [moved, setMoved] = useState(false);
  const setStep = (n: number | ((n: number) => number)) => { setMoved(true); setStepNow(n); };
  const STEPS = [L.service, L.when, L.chooseArtist, L.chooseTime, L.details];
  const back = () => setStep((n) => Math.max(0, n - 1));
  const head = (i: number, title: string) => step === i && <StepHeader step={step} total={STEPS.length} title={title} onBack={step > 0 ? back : undefined} t={p.common} focus={moved} />;
  const dayFmt = new Intl.DateTimeFormat(p.locale === "en" ? "en-US" : "es-MX", { weekday: "short", timeZone: "UTC" });
  const longFmt = new Intl.DateTimeFormat(p.locale === "en" ? "en-US" : "es-MX", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const days = Array.from({ length: 12 }, (_, i) => addDaysIso(p.minDate, i));
  const pickDate = (d: string) => { setDate(d); if (svc && d <= svc.maxDate) setStep(2); };
  type Item = { label: string; value: React.ReactNode; onChange: () => void };
  const summary = ([
    svc && step > 0 && { label: L.service, value: svc.name, onChange: () => setStep(0) },
    date && step > 1 && { label: L.dateLabel, value: <span className="first-letter:uppercase">{longFmt.format(new Date(`${date}T12:00:00Z`))}</span>, onChange: () => setStep(1) },
    artist && step > 2 && { label: L.artistLabel, value: `${artist.name} · ${mxn(artist.priceCents)}`, onChange: () => setStep(2) },
    time && step > 3 && { label: L.time, value: clock(time, p.locale), onChange: () => setStep(3) },
  ] as (Item | false | null | undefined | "")[]).filter((x): x is Item => !!x);

  if (!p.services.length) return <p className="card p-6 text-center">{L.none}</p>;
  return (
    <form action={action} onSubmit={submitKeepingValues(action)} className="card p-4 sm:p-6">
      <input type="hidden" name="lang" value={p.locale} />
      <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />
      <input type="hidden" name="time" value={time} />

      <section hidden={step !== 0}>
        {head(0, L.service)}
        <div role="radiogroup" aria-label={L.service} className="grid gap-2">
          {p.services.map((x) => (
            <label key={x.id} className={`card flex cursor-pointer items-center gap-3 p-4 transition-colors ${serviceId === x.id ? "border-ink ring-2 ring-ink/20" : "hover:border-ink/40"}`}>
              <input type="radio" name="serviceId" value={x.id} checked={serviceId === x.id} onChange={() => { setServiceId(x.id); setStep(1); }} onClick={() => serviceId === x.id && setStep(1)} className="sr-only" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{x.name}</span>
                <span className="block text-sm text-muted">{x.durationMin} min · {priceText(x)}{depositText(x)}</span>
                {x.description && <span className="mt-1 block text-xs text-muted">{x.description}</span>}
              </span>
              <Chevron />
            </label>
          ))}
        </div>
      </section>

      <section hidden={step !== 1}>
        {head(1, L.when)}
        <StepSummary items={summary} t={p.common} />
        {svc && <>
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-6" role="group" aria-label={L.when}>
            {days.map((d) => {
              const off = d > svc.maxDate;
              return (
                <button type="button" key={d} disabled={off} onClick={() => pickDate(d)} aria-pressed={date === d}
                  className={`flex flex-col items-center rounded-md border py-2 transition-colors disabled:opacity-40 ${date === d ? "border-ink bg-ink text-white" : "border-line bg-white hover:border-ink/40"}`}>
                  <span className={`text-[11px] uppercase ${date === d ? "text-white/80" : "text-muted"}`}>{dayFmt.format(new Date(`${d}T12:00:00Z`)).replace(".", "")}</span>
                  <span className="text-lg font-medium tabular-nums">{Number(d.slice(8))}</span>
                </button>
              );
            })}
          </div>
          <label className="mt-4 block">
            <span className="label">{L.otherDate}</span>
            <span className="flex gap-2">
              <input type="date" name="date" min={p.minDate} max={svc.maxDate} value={date} onChange={(e) => setDate(e.target.value)} required className="input min-w-0 flex-1 sm:max-w-xs sm:flex-none" aria-label={L.dateLabel} />
              <button type="button" className="btn btn-primary" disabled={!date || tooFar || date < p.minDate} onClick={() => setStep(2)}>{p.common.next}</button>
            </span>
          </label>
          {tooFar ? <p role="alert" className="mt-2 text-sm text-bad">{fmt(L.notOpenYet, { date: svc.maxDateLabel })}</p> : <p className="mt-2 text-xs text-muted">{fmt(L.openUntil, { date: svc.maxDateLabel })}</p>}
        </>}
      </section>

      <section hidden={step !== 2}>
        {head(2, L.chooseArtist)}
        <StepSummary items={summary} t={p.common} />
        {svc && svc.fromCents !== svc.toCents && sorted?.some((a) => a.slots.length) && <p className="mb-3 text-sm text-muted">{L.artistNote}</p>}
        {key && sorted === null && <p className="text-sm text-muted">{L.searching}</p>}
        {sorted && !sorted.some((a) => a.slots.length) && (
          <div className="space-y-3"><p className="text-sm">{L.noSlots}</p><button type="button" className="btn" onClick={() => setStep(1)}>{L.pickOtherDate}</button></div>
        )}
        {sorted && sorted.some((a) => a.slots.length) && (
          <div role="radiogroup" aria-label={L.artistLabel} className="grid gap-2 sm:grid-cols-2">
            {sorted.map((a) => {
              const free = a.slots.length > 0;
              return (
                <label key={a.id} className={`card flex items-center gap-3 p-3 transition-colors ${!free ? "cursor-not-allowed opacity-50" : artistId === a.id ? "cursor-pointer border-ink ring-2 ring-ink/20" : "cursor-pointer hover:border-ink/40"}`}>
                  <input type="radio" name="artistId" value={a.id} checked={artistId === a.id} disabled={!free} onChange={() => { setChosen({ key, artistId: a.id }); setStep(3); }} onClick={() => artistId === a.id && setStep(3)} className="sr-only" />
                  {a.photoUrl
                    // eslint-disable-next-line @next/next/no-img-element -- served by our own route, small and already sized
                    ? <img src={a.photoUrl} alt="" className="h-14 w-14 shrink-0 rounded-full object-cover" />
                    : <span aria-hidden="true" className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-lg font-medium text-white" style={{ background: a.color }}>{initials(a.name)}</span>}
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{a.name}</span>
                    <span className="block text-sm">{mxn(a.priceCents)}</span>
                    <span className="block text-xs text-muted">{free ? (a.depositCents ? `${L.deposit} ${mxn(a.depositCents)}` : "") : L.noTimesArtist}</span>
                  </span>
                  {free && <Chevron />}
                </label>
              );
            })}
          </div>
        )}
      </section>

      <section hidden={step !== 3}>
        {head(3, artist ? fmt(L.timesFor, { artist: artist.name }) : L.chooseTime)}
        <StepSummary items={summary} t={p.common} />
        {artist && (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] gap-2">
            {artist.slots.map((t) => <button type="button" key={t} onClick={() => { setPicked({ key: timeKey, time: t }); setStep(4); }} className={`btn py-2.5 tabular-nums ${time === t ? "btn-primary" : ""}`}>{clock(t, p.locale)}</button>)}
          </div>
        )}
      </section>

      <section hidden={step !== 4} className="space-y-3">
        {head(4, L.details)}
        <StepSummary items={summary} t={p.common} />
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
        <button className="btn btn-primary w-full py-2.5 text-base" disabled={pending || !artist || !time}>
          {pending ? L.booking : artist?.depositCents ? fmt(L.payDeposit, { amount: mxn(artist.depositCents) }) : L.confirm}
        </button>
        {!!artist?.depositCents && <p className="text-center text-xs text-muted">{fmt(L.holdNote, { minutes: p.holdMinutes })}</p>}
      </section>
    </form>
  );
}

function Chevron() {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0 text-muted"><path d="M6 3.5 10.5 8 6 12.5" /></svg>;
}

/** yyyy-mm-dd plus n days, on calendar dates (no time zone involved). */
function addDaysIso(d: string, n: number) {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
}
