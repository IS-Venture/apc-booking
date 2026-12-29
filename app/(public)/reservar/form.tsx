"use client";
import { useActionState, useEffect, useState } from "react";
import { submitKeepingValues } from "@/components/keep-values";
import { bookAction } from "./actions";
import { fmt, type PublicDict } from "@/messages/public";
import { PrivacyCheck } from "@/components/privacy-check";
import { clock } from "@/lib/clock";
import { StepHeader, StepSummary } from "@/components/form-steps";

/** maxDate: last day this service can be booked (its calendar opens that far ahead); suggests: there may be something to offer with it at the end */
type Svc = { id: string; name: string; description: string | null; durationMin: number; fromCents: number; toCents: number; deposit: { fixedCents: number } | { percent: number } | null; maxDate: string; maxDateLabel: string; suggests: boolean };
/** A joint service: the client picks one service of each part */
type Combo = { id: string; name: string; description: string | null; parts: string[][] };
type ArtistOpt = { id: string; name: string; color: string; photoUrl: string | null; priceCents: number; depositCents: number };
type Options = { parts: { serviceId: string; artists: ArtistOpt[] }[]; plans: { artistIds: string[]; starts: string[] }[] };
type Item = { serviceId: string; artist: ArtistOpt; time: string };
type Suggestion = { serviceId: string; artists: (ArtistOpt & { time: string })[] };
const mxn = (c: number) => new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 }).format(c / 100);
const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const earliest = (starts: string[]) => starts.reduce((a, b) => (b < a ? b : a)); // "HH:mm"
const SUGGESTIONS_SHOWN = 3;

export function BookingForm(p: { locale: "es" | "en"; t: PublicDict["book"]; common: PublicDict["common"]; services: Svc[]; combos: Combo[]; sameTime: boolean; minDate: string; policy: string; holdMinutes: number; emailRequired: boolean; privacyShort: string }) {
  const L = p.t;
  const svcOf = (id: string) => p.services.find((x) => x.id === id)!;
  const names = (list: string[]) => new Intl.ListFormat(p.locale, { type: "conjunction" }).format(list);

  // one service, or one per part of a joint service
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [date, setDate] = useState("");
  const svcs = serviceIds.map(svcOf);
  // the calendar of the service that closes first
  const limit = svcs.length ? svcs.reduce((a, b) => (b.maxDate < a.maxDate ? b : a)) : null;
  const tooFar = !!limit && !!date && date > limit.maxDate;
  // results and choices are keyed by the query, so changing service or date clears the artists and time without extra renders
  const query = serviceIds.join(",");
  const key = query && date && !tooFar ? `${query}|${date}` : "";
  const [result, setResult] = useState<({ key: string } & Options) | null>(null);
  const [chosen, setChosen] = useState<{ key: string; ids: string[] } | null>(null);
  const [picked, setPicked] = useState<{ key: string; starts: string[] } | null>(null);
  const options = key && result?.key === key ? result : null;
  const artistIds = serviceIds.map((_, i) => (chosen?.key === key && chosen.ids[i]) || "");
  const team = options ? artistIds.map((id, i) => options.parts[i]?.artists.find((a) => a.id === id)) : [];
  const teamReady = team.length > 0 && team.every(Boolean);
  const timeKey = `${key}|${artistIds.join(",")}`;
  const starts = teamReady && picked?.key === timeKey ? picked.starts : null;
  const time = starts ? earliest(starts) : "";
  const plans = teamReady ? options!.plans.filter((x) => x.artistIds.every((id, i) => id === artistIds[i])) : [];
  const [state, action, pending] = useActionState(bookAction, {});

  useEffect(() => {
    if (!key) return;
    let live = true;
    fetch(`/api/public/slots?services=${query}&date=${date}`).then((r) => r.json())
      .then((j) => live && setResult({ key, parts: j.parts ?? [], plans: j.plans ?? [] })).catch(() => live && setResult({ key, parts: [], plans: [] }));
    return () => { live = false; };
  }, [key, query, date]);

  // services added from the suggestions: dropped when the time or artists change
  const extrasKey = `${timeKey}|${time}`;
  const [added, setAdded] = useState<{ key: string; items: Item[] } | null>(null);
  const extras = time && added?.key === extrasKey ? added.items : [];
  const items: Item[] = starts ? [...serviceIds.map((serviceId, i) => ({ serviceId, artist: team[i]!, time: starts[i] })), ...extras] : [];
  const itemsJson = items.length ? JSON.stringify(items.map((x) => ({ serviceId: x.serviceId, artistId: x.artist.id, time: x.time }))) : "";
  const total = items.reduce((n, x) => n + x.artist.priceCents, 0);
  const deposit = items.reduce((n, x) => n + x.artist.depositCents, 0);
  const mayAdd = !!itemsJson && svcs.some((x) => x.suggests);
  const suggestKey = mayAdd ? `${date}|${itemsJson}` : "";
  const [offers, setOffers] = useState<{ key: string; list: Suggestion[] } | null>(null);
  const [offerOpen, setOfferOpen] = useState("");
  const [allOffers, setAllOffers] = useState(false);
  const suggestions = suggestKey && offers?.key === suggestKey ? offers.list : null;
  useEffect(() => {
    if (!suggestKey) return;
    let live = true;
    fetch(`/api/public/suggestions?date=${date}&items=${encodeURIComponent(itemsJson)}`).then((r) => r.json())
      .then((j) => live && setOffers({ key: suggestKey, list: j.suggestions ?? [] })).catch(() => live && setOffers({ key: suggestKey, list: [] }));
    return () => { live = false; };
  }, [suggestKey, date, itemsJson]);
  const addExtra = (serviceId: string, { time: t, ...artist }: Suggestion["artists"][number]) => { setAdded({ key: extrasKey, items: [...extras, { serviceId, artist, time: t }] }); setOfferOpen(""); };
  // a later one was placed next to this one, so it goes too
  const removeExtra = (i: number) => setAdded({ key: extrasKey, items: extras.slice(0, i) });

  const priceText = (from: number, to: number) => (from === to ? mxn(from) : `${L.from} ${mxn(from)}`);
  const depositText = (x: Svc) => (!x.deposit ? "" : "percent" in x.deposit ? ` · ${fmt(L.depositPercent, { pct: x.deposit.percent })}` : ` · ${L.deposit} ${mxn(x.deposit.fixedCents)}`);
  const minutesOf = (list: number[]) => (p.sameTime ? Math.max(...list) : list.reduce((a, b) => a + b, 0));
  /** "120–135 min · desde $1,800" for a joint service, with the parts already decided */
  const comboText = (parts: string[][]) => {
    const all = parts.map((ids) => ids.map(svcOf));
    const [lo, hi] = [Math.min, Math.max].map((f) => minutesOf(all.map((x) => f(...x.map((v) => v.durationMin)))));
    const from = all.reduce((n, x) => n + Math.min(...x.map((v) => v.fromCents)), 0);
    const to = all.reduce((n, x) => n + Math.max(...x.map((v) => v.toCents)), 0);
    return `${lo === hi ? lo : `${lo}–${hi}`} min · ${priceText(from, to)}`;
  };

  // the form walks through one question at a time; every field stays in the form so one submit sends all
  const [step, setStepNow] = useState(0);
  const [moved, setMoved] = useState(false);
  const setStep = (n: number | ((n: number) => number)) => { setMoved(true); setSub("list"); setStepNow(n); };
  // inside the first step: the list; "add something?" for a service that is part of a joint one; or which service of a part
  const [sub, setSub] = useState<"list" | "offer" | number>("list");
  const [draft, setDraft] = useState<{ base: string | null; combo: Combo | null; picks: string[] }>({ base: null, combo: null, picks: [] });
  const finish = (ids: string[]) => { setServiceIds(ids); setStep(1); };
  const goSub = (s: typeof sub) => { setMoved(true); setSub(s); };
  const pickService = (id: string) => {
    if (!p.combos.some((c) => c.parts.some((x) => x.includes(id)))) return finish([id]);
    setDraft({ base: id, combo: null, picks: [] });
    goSub("offer");
  };
  const withBase = (c: Combo, base: string | null) => {
    const mine = base ? c.parts.findIndex((x) => x.includes(base)) : -1;
    return c.parts.map((x, i) => (i === mine ? [base!] : x.filter((id) => id !== base)));
  };
  const nextPart = (base: string | null, combo: Combo, picks: string[]) => {
    setDraft({ base, combo, picks });
    const open = picks.findIndex((x) => !x);
    if (open < 0) finish(picks); else goSub(open);
  };
  const pickCombo = (combo: Combo, base: string | null) => nextPart(base, combo, withBase(combo, base).map((x) => (x.length === 1 ? x[0] : "")));
  const subBack = () => goSub(typeof sub === "number" && draft.base ? "offer" : "list");

  const several = serviceIds.length > 1;
  const STEPS = [L.service, L.when, L.chooseArtist, L.chooseTime, L.details];
  const back = () => setStep((n) => Math.max(0, n - 1));
  const head = (i: number, title: string, onBack = step > 0 ? back : undefined) => step === i && <StepHeader key={`${i}-${sub}`} step={step} total={STEPS.length} title={title} onBack={onBack} t={p.common} focus={moved} />;
  const dayFmt = new Intl.DateTimeFormat(p.locale === "en" ? "en-US" : "es-MX", { weekday: "short", timeZone: "UTC" });
  const longFmt = new Intl.DateTimeFormat(p.locale === "en" ? "en-US" : "es-MX", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const days = Array.from({ length: 12 }, (_, i) => addDaysIso(p.minDate, i));
  const pickDate = (d: string) => { setDate(d); if (limit && d <= limit.maxDate) setStep(2); };

  // artists: a choice that has no time together with the others drops the others
  const withOthers = (i: number, id: string, others: string[]) => options!.plans.some((x) => x.artistIds.every((a, j) => (j === i ? a === id : !others[j] || others[j] === a)));
  const pickArtist = (i: number, id: string) => {
    let ids = artistIds.map((a, j) => (j === i ? id : a));
    if (!withOthers(i, id, ids)) ids = ids.map((a, j) => (j === i ? a : ""));
    setChosen({ key, ids });
    if (ids.every(Boolean)) setStep(3);
  };

  type Row = { label: string; value: React.ReactNode; onChange: () => void };
  const summary = ([
    svcs.length > 0 && step > 0 && { label: L.service, value: names(svcs.map((x) => x.name)), onChange: () => setStep(0) },
    date && step > 1 && { label: L.dateLabel, value: <span className="first-letter:uppercase">{longFmt.format(new Date(`${date}T12:00:00Z`))}</span>, onChange: () => setStep(1) },
    teamReady && step > 2 && !(step === 4 && items.length > 1) && { label: L.artistLabel, value: several ? names(team.map((a) => a!.name)) : `${team[0]!.name} · ${mxn(team[0]!.priceCents)}`, onChange: () => setStep(2) },
    time && step > 3 && { label: L.time, value: clock(time, p.locale), onChange: () => setStep(3) },
  ] as (Row | false | null | undefined | "")[]).filter((x): x is Row => !!x);

  if (!p.services.length) return <p className="card p-6 text-center">{L.none}</p>;
  return (
    <form action={action} onSubmit={submitKeepingValues(action)} className="card p-4 sm:p-6">
      <input type="hidden" name="lang" value={p.locale} />
      <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />
      <input type="hidden" name="items" value={itemsJson} />

      <section hidden={step !== 0}>
        {sub === "list" && <>
          {head(0, L.service)}
          <div className="grid gap-2">
            {p.combos.map((c) => <Choice key={c.id} title={c.name} detail={comboText(c.parts)} note={c.description} onClick={() => pickCombo(c, null)} />)}
            {p.services.map((x) => <Choice key={x.id} title={x.name} detail={`${x.durationMin} min · ${priceText(x.fromCents, x.toCents)}${depositText(x)}`} note={x.description} active={!several && serviceIds[0] === x.id} onClick={() => pickService(x.id)} />)}
          </div>
        </>}
        {sub === "offer" && draft.base && <>
          {head(0, L.addToo, subBack)}
          <div className="grid gap-2">
            {p.combos.filter((c) => c.parts.some((x) => x.includes(draft.base!))).map((c) => <Choice key={c.id} title={c.name} detail={comboText(withBase(c, draft.base))} note={c.description} onClick={() => pickCombo(c, draft.base)} />)}
            <Choice title={fmt(L.onlyThis, { service: svcOf(draft.base).name })} detail={`${svcOf(draft.base).durationMin} min · ${priceText(svcOf(draft.base).fromCents, svcOf(draft.base).toCents)}`} onClick={() => finish([draft.base!])} />
          </div>
        </>}
        {typeof sub === "number" && draft.combo && <>
          {head(0, L.choosePart, subBack)}
          <p className="mb-3 text-sm text-muted">{draft.combo.name}</p>
          <div className="grid gap-2">
            {withBase(draft.combo, draft.base)[sub].filter((id) => !draft.picks.includes(id)).map(svcOf).map((x) => (
              <Choice key={x.id} title={x.name} detail={`${x.durationMin} min · ${priceText(x.fromCents, x.toCents)}`} note={x.description} onClick={() => nextPart(draft.base, draft.combo!, draft.picks.map((v, i) => (i === sub ? x.id : v)))} />
            ))}
          </div>
        </>}
      </section>

      <section hidden={step !== 1}>
        {head(1, L.when)}
        <StepSummary items={summary} t={p.common} />
        {limit && <>
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-6" role="group" aria-label={L.when}>
            {days.map((d) => {
              const off = d > limit.maxDate;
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
              <input type="date" name="date" min={p.minDate} max={limit.maxDate} value={date} onChange={(e) => setDate(e.target.value)} required className="input min-w-0 flex-1 sm:max-w-xs sm:flex-none" aria-label={L.dateLabel} />
              <button type="button" className="btn btn-primary" disabled={!date || tooFar || date < p.minDate} onClick={() => setStep(2)}>{p.common.next}</button>
            </span>
          </label>
          {tooFar ? <p role="alert" className="mt-2 text-sm text-bad">{fmt(L.notOpenYet, { date: limit.maxDateLabel })}</p> : <p className="mt-2 text-xs text-muted">{fmt(L.openUntil, { date: limit.maxDateLabel })}</p>}
        </>}
      </section>

      <section hidden={step !== 2}>
        {head(2, several ? L.chooseArtists : L.chooseArtist)}
        <StepSummary items={summary} t={p.common} />
        {key && !options && <p className="text-sm text-muted">{L.searching}</p>}
        {options && !options.plans.length && (
          <div className="space-y-3"><p className="text-sm">{L.noSlots}</p><button type="button" className="btn" onClick={() => setStep(1)}>{L.pickOtherDate}</button></div>
        )}
        {options && options.plans.length > 0 && (several || svcs[0].fromCents !== svcs[0].toCents) && <p className="mb-3 text-sm text-muted">{several ? L.artistsTogether : L.artistNote}</p>}
        {options && options.plans.length > 0 && <div className="space-y-5">
          {options.parts.map((part, i) => {
            const isFree = (a: ArtistOpt) => options.plans.some((x) => x.artistIds[i] === a.id);
            // artists with times first, in the studio's order
            const sorted = [...part.artists.filter(isFree), ...part.artists.filter((a) => !isFree(a))];
            return (
              <div key={part.serviceId}>
                {several && <h3 className="mb-2 font-medium">{svcOf(part.serviceId).name}</h3>}
                <div role="radiogroup" aria-label={several ? svcOf(part.serviceId).name : L.artistLabel} className="grid gap-2 sm:grid-cols-2">
                  {sorted.map((a) => {
                    const free = isFree(a);
                    const on = artistIds[i] === a.id;
                    const clash = free && !withOthers(i, a.id, artistIds);
                    return (
                      <label key={a.id} className={`card flex items-center gap-3 p-3 transition-colors ${!free ? "cursor-not-allowed opacity-50" : on ? "cursor-pointer border-ink ring-2 ring-ink/20" : "cursor-pointer hover:border-ink/40"}`}>
                        <input type="radio" name={i ? `artistId${i}` : "artistId"} value={a.id} checked={on} disabled={!free} onChange={() => pickArtist(i, a.id)} onClick={() => on && teamReady && setStep(3)} className="sr-only" />
                        <Avatar artist={a} />
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium">{a.name}</span>
                          <span className="block text-sm">{mxn(a.priceCents)}</span>
                          <span className="block text-xs text-muted">{!free ? L.noTimesArtist : clash ? fmt(L.noMatch, { artist: names(team.filter((x, j) => x && j !== i).map((x) => x!.name)) }) : a.depositCents ? `${L.deposit} ${mxn(a.depositCents)}` : ""}</span>
                        </span>
                        {free && !several && <Chevron />}
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>}
      </section>

      <section hidden={step !== 3}>
        {head(3, several ? L.timesTogether : teamReady ? fmt(L.timesFor, { artist: team[0]!.name }) : L.chooseTime)}
        <StepSummary items={summary} t={p.common} />
        <div className="grid grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] gap-2">
          {plans.map((x) => { const t = earliest(x.starts); return <button type="button" key={t} onClick={() => { setPicked({ key: timeKey, starts: x.starts }); setStep(4); }} className={`btn py-2.5 tabular-nums ${time === t ? "btn-primary" : ""}`}>{clock(t, p.locale)}</button>; })}
        </div>
      </section>

      <section hidden={step !== 4} className="space-y-3">
        {head(4, L.details)}
        <StepSummary items={summary} t={p.common} />
        {items.length > 1 && (
          <div className="rounded-md border border-line p-3 text-sm" data-testid="visit">
            <h3 className="mb-1 font-medium">{L.yourVisit}</h3>
            <ul className="divide-y divide-line">
              {items.map((x, i) => ({ x, extra: i - serviceIds.length })).sort((a, b) => (a.x.time < b.x.time ? -1 : a.x.time > b.x.time ? 1 : 0)).map(({ x, extra }) => (
                <li key={x.serviceId} className="flex items-baseline gap-3 py-2">
                  <span className="w-16 shrink-0 tabular-nums">{clock(x.time, p.locale)}</span>
                  <span className="min-w-0 flex-1">{svcOf(x.serviceId).name}<span className="block text-xs text-muted">{x.artist.name}{extra >= 0 && <> · <button type="button" className="link" onClick={() => removeExtra(extra)}>{L.remove}</button></>}</span></span>
                  <span className="tabular-nums">{mxn(x.artist.priceCents)}</span>
                </li>
              ))}
              <li className="flex justify-between py-2 font-medium"><span>{L.total}</span><span className="tabular-nums">{mxn(total)}</span></li>
            </ul>
          </div>
        )}
        {mayAdd && !suggestions && <p className="rounded-md bg-sand/60 p-3 text-sm text-muted">{L.suggestLoading}</p>}
        {!!suggestions?.length && (
          <div className="rounded-md bg-sand/60 p-3" data-testid="suggestions">
            <h3 className="font-medium">{L.suggestTitle}</h3>
            <p className="mb-2 text-xs text-muted">{L.suggestText}</p>
            <ul className="grid gap-2">
              {suggestions.slice(0, allOffers ? undefined : SUGGESTIONS_SHOWN).map((x) => {
                const v = svcOf(x.serviceId);
                const prices = x.artists.map((a) => a.priceCents);
                const open = offerOpen === x.serviceId;
                const label = (a: Suggestion["artists"][number]) => fmt(L.addWith, { service: v.name, artist: a.name, time: clock(a.time, p.locale) });
                return (
                  <li key={x.serviceId} className="card p-3">
                    <div className="flex items-center gap-3">
                      <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{v.name}</span><span className="block text-xs text-muted">{v.durationMin} min · {priceText(Math.min(...prices), Math.max(...prices))}</span></span>
                      {x.artists.length > 1
                        ? <button type="button" className="btn btn-sm" aria-expanded={open} aria-label={`${L.add} ${v.name}`} onClick={() => setOfferOpen(open ? "" : x.serviceId)}>{L.add}</button>
                        : <button type="button" className="btn btn-sm" aria-label={label(x.artists[0])} onClick={() => addExtra(x.serviceId, x.artists[0])}>{L.add}</button>}
                    </div>
                    {(open || x.artists.length === 1) && (
                      <div className="mt-2 grid gap-1.5">
                        {x.artists.map((a) => {
                          const inner = <><Avatar artist={a} small /><span className="min-w-0 flex-1 text-left">{a.name} · {clock(a.time, p.locale)}</span><span className="tabular-nums">{mxn(a.priceCents)}</span></>;
                          return x.artists.length > 1
                            ? <button type="button" key={a.id} aria-label={label(a)} onClick={() => addExtra(x.serviceId, a)} className="flex items-center gap-2 rounded-md border border-line bg-white px-2 py-1.5 text-sm hover:border-ink/40">{inner}</button>
                            : <div key={a.id} className="flex items-center gap-2 text-sm text-muted">{inner}</div>;
                        })}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {!allOffers && suggestions.length > SUGGESTIONS_SHOWN && <button type="button" className="link mt-2 text-sm" onClick={() => setAllOffers(true)}>{fmt(L.suggestMore, { n: suggestions.length - SUGGESTIONS_SHOWN })}</button>}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <label><span className="label">{L.name}</span><input name="fullName" required className="input" autoComplete="name" /></label>
          <label><span className="label">{L.whatsapp}</span><input name="phone" required inputMode="tel" className="input" autoComplete="tel" /></label>
          <label><span className="label">{L.email}</span><input name="email" type="email" required={p.emailRequired} className="input" autoComplete="email" /></label>
          <label><span className="label">{L.instagram}</span><input name="instagram" className="input" /></label>
          <label className="sm:col-span-2"><span className="label">{L.notes}</span><textarea name="notes" rows={2} className="input" /></label>
        </div>
        <p className="rounded-md bg-sand/60 p-3 text-xs">{p.policy}</p>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="policy" required className="mt-0.5 size-4 shrink-0 accent-ink" /> {L.acceptPolicy}</label>
        <PrivacyCheck locale={p.locale} short={p.privacyShort} before={L.privacyBefore} link={L.privacyLink} after={L.privacyAfter} />
        {state.error && <p role="alert" className="text-sm text-bad">{state.error}</p>}
        <button className="btn btn-primary w-full py-2.5 text-base" disabled={pending || !itemsJson}>
          {pending ? L.booking : deposit ? fmt(L.payDeposit, { amount: mxn(deposit) }) : L.confirm}
        </button>
        {!!deposit && <p className="text-center text-xs text-muted">{fmt(L.holdNote, { minutes: p.holdMinutes })}</p>}
      </section>
    </form>
  );
}

/** One card of the first step. */
function Choice({ title, detail, note, active, onClick }: { title: string; detail: string; note?: string | null; active?: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} className={`card flex w-full items-center gap-3 p-4 text-left transition-colors ${active ? "border-ink ring-2 ring-ink/20" : "hover:border-ink/40"}`}>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{title}</span>
        <span className="block text-sm text-muted">{detail}</span>
        {note && <span className="mt-1 block text-xs text-muted">{note}</span>}
      </span>
      <Chevron />
    </button>
  );
}

function Avatar({ artist: a, small }: { artist: ArtistOpt; small?: boolean }) {
  const size = small ? "h-8 w-8 text-xs" : "h-14 w-14 text-lg";
  return a.photoUrl
    // eslint-disable-next-line @next/next/no-img-element -- served by our own route, small and already sized
    ? <img src={a.photoUrl} alt="" className={`${size} shrink-0 rounded-full object-cover`} />
    : <span aria-hidden="true" className={`flex ${size} shrink-0 items-center justify-center rounded-full font-medium text-white`} style={{ background: a.color }}>{initials(a.name)}</span>;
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
