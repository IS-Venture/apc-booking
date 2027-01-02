"use client";
import { useActionState, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { submitKeepingValues } from "@/components/keep-values";
import { submitBridalForm, type FormState } from "./actions";
import { fmt, type PublicDict } from "@/messages/public";
import { StepHeader, StepSummary, validateWithin } from "@/components/form-steps";
import { PrivacyCheck } from "@/components/privacy-check";
import { clock } from "@/lib/clock";
import { hairRuleFor, hairSocialsOptions, type HairFor, type HairRule, type SocialArtistRule } from "@/lib/availability/bridal";

type Spot = { available: boolean; fewSpots: boolean };
/** social: free artists for additional socials; hair: how many hairstylists are free */
type Avail = { artists: Record<string, Spot>; any: Spot; social: string[]; hair: number };

type Opt = { value: string; label: string };
type Place = "studio" | "local" | "travel";
/** prices by where she gets ready; includedSocials and includes are for outside the studio */
type Card = { from: string; prices: Record<Place, string>; includedSocials: number; includes: string | null };
type ArtistCard = Card & { id: string; name: string; color: string; photoUrl: string | null };
type Dest = { id: string; name: string; atStudio: boolean; requiresTravel: boolean };
type Helper = { id: string; name: string; price: string };
type HairInfo = { price: string; socialPrice: string; included: number; includes: string | null; rule: HairRule };

/** Times she can choose to be ready by: every half hour from 6:00 to 21:00. */
const READY_TIMES = Array.from({ length: 31 }, (_, i) => `${String(6 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);

const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();

export function BridalForm(p: {
  locale: "es" | "en"; t: PublicDict["bridal"]; common: PublicDict["common"];
  destinations: Dest[]; artists: ArtistCard[]; any: Card | null; rule: SocialArtistRule;
  /** artists who can do additional socials, with their price per social */
  helpers: Helper[]; hairInfo: HairInfo | null;
  howFound: Opt[]; hair: Opt[]; maxSocials: number; minDate: string;
  /** last wedding date taken (the bridal calendar opens that far ahead); null = no limit */
  maxDate: string | null; maxDateLabel: string; initialDate: string; privacyShort: string; emailRequired: boolean;
}) {
  const t = p.t;
  const [date, setDate] = useState(p.initialDate);
  const [result, setResult] = useState<{ date: string; avail: Avail | null } | null>(null);
  const [chosen, setArtist] = useState("");
  const [dest, setDest] = useState("");
  const [hairWanted, setHairWanted] = useState(p.hair[0]?.value ?? "no");
  const [hairFor, setHairFor] = useState<HairFor>("both");
  // time the form was first shown (bot check), written straight to the hidden input so render stays pure
  const t0 = useRef<HTMLInputElement>(null);
  useEffect(() => { if (t0.current) t0.current.defaultValue = String(Date.now()); }, []); // not a React prop: React leaves it alone, and form reset keeps it
  const origin = useSyncExternalStore(() => () => {}, () => window.location.origin, () => "");
  const [state, action, pending] = useActionState<FormState, FormData>(submitBridalForm, {});
  // hidden field for bots: emptied after an error, in case the browser filled it for her
  const trap = useRef<HTMLInputElement>(null);
  useEffect(() => { if (state.error && trap.current) trap.current.value = ""; }, [state]);

  const tooFar = !!date && !!p.maxDate && date > p.maxDate;
  const checkable = !!date && date >= p.minDate && !tooFar;
  const avail = checkable && result?.date === date ? result.avail : null;
  const loading = checkable && result?.date !== date;
  useEffect(() => {
    if (!checkable) return;
    let live = true;
    fetch(`/api/public/bridal-availability?date=${date}`).then((r) => r.json())
      .then((j) => live && setResult({ date, avail: j.error ? null : j })).catch(() => live && setResult({ date, avail: null }));
    return () => { live = false; };
  }, [date, checkable]);
  const spot = (id: string): Spot => (id === "any" ? avail?.any : avail?.artists[id]) ?? { available: false, fewSpots: false };
  // an artist who is not available on the chosen date cannot stay selected
  const artist = chosen && avail && spot(chosen).available ? chosen : "";
  const card: Card | null = artist === "any" ? p.any : p.artists.find((a) => a.id === artist) ?? null;
  // where she gets ready sets the price: the studio (no socials included), Guadalajara or another city
  const destRow = p.destinations.find((d) => d.id === dest);
  const place: Place | null = !dest ? null : dest === "other" ? "travel" : destRow?.atStudio ? "studio" : destRow?.requiresTravel ? "travel" : "local";
  // additional socials: she picks who does them among the artists free that day, min…max people each
  const freeHelpers = avail ? p.helpers.filter((h) => avail.social.includes(h.id) && h.id !== artist) : [];
  const rule = { min: Math.max(1, p.rule.min), max: Math.max(p.rule.min, p.rule.max) };
  const counts = Array.from({ length: rule.max - rule.min + 1 }, (_, i) => rule.min + i);
  // hair guests: the bride's hairstylist, then another one for more guests (if one is free)
  // (her guests only: no bridal package, so at least one guest and nothing included)
  const hairOpts = p.hairInfo ? hairSocialsOptions(hairRuleFor(p.hairInfo.rule, hairFor), Math.max(0, (avail?.hair ?? 1) - 1), p.maxSocials).filter((o) => hairFor !== "guests" || o.value > 0) : [];
  const anyFree = !!avail && (Object.values(avail.artists).some((x) => x.available) || avail.any.available);
  const shareUrl = origin && date ? `${origin}/novias?fecha=${date}${p.locale === "en" ? "&lang=en" : ""}` : "";

  // one question at a time; every field stays in the form so one submit sends all.
  // A shared link with ?fecha= opens straight on the artists for that date.
  const [step, setStepNow] = useState(p.initialDate && p.initialDate >= p.minDate && (!p.maxDate || p.initialDate <= p.maxDate) ? 1 : 0);
  const [moved, setMoved] = useState(false);
  const setStep = (n: number | ((n: number) => number)) => { setMoved(true); setStepNow(n); };
  const pickArtist = (id: string) => { setArtist(id); setStep(2); };
  const TOTAL = 4;
  const weddingRef = useRef<HTMLElement>(null);
  const back = () => setStep((n) => Math.max(0, n - 1));
  const head = (i: number, title: string) => step === i && <StepHeader step={step} total={TOTAL} title={title} onBack={step > 0 ? back : undefined} t={p.common} focus={moved} />;
  const longFmt = new Intl.DateTimeFormat(p.locale === "en" ? "en-US" : "es-MX", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const artistName = artist === "any" ? t.anyArtist : p.artists.find((a) => a.id === artist)?.name;
  type Item = { label: string; value: React.ReactNode; onChange: () => void };
  const summary = ([
    date && step > 0 && { label: t.dateLabel, value: <span className="first-letter:uppercase">{longFmt.format(new Date(`${date}T12:00:00Z`))}</span>, onChange: () => setStep(0) },
    artistName && card && step > 1 && { label: t.artist, value: `${artistName} · ${fmt(t.from, { price: card.from })}`, onChange: () => setStep(1) },
  ] as (Item | false | "" | undefined | null)[]).filter((x): x is Item => !!x);

  return (
    <form action={action} onSubmit={submitKeepingValues(action)} className="card p-4 sm:p-6">
      <input type="hidden" name="t0" ref={t0} />
      <input type="hidden" name="lang" value={p.locale} />
      {artist && <input type="hidden" name="artist" value={artist} />}
      <input type="text" name="website" ref={trap} data-1p-ignore data-lpignore="true" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />

      <section hidden={step !== 0}>
        {head(0, t.step1)}
        <div className="flex gap-2">
          <input type="date" name="weddingDate" min={p.minDate} max={p.maxDate ?? undefined} value={date} onChange={(e) => setDate(e.target.value)} required className="input min-w-0 flex-1 text-base sm:max-w-xs sm:flex-none" aria-label={t.dateLabel} />
          <button type="button" className="btn btn-primary" disabled={!checkable} onClick={() => setStep(1)}>{p.common.next}</button>
        </div>
        {tooFar && <p role="alert" className="mt-2 text-sm text-bad">{fmt(t.notOpenYet, { date: p.maxDateLabel })}</p>}
        {shareUrl && <p className="mt-3 text-xs text-muted">{t.share} <button type="button" className="link" onClick={() => navigator.clipboard?.writeText(shareUrl)}>{t.copyLink}</button></p>}
      </section>

      <section hidden={step !== 1}>
        {head(1, t.step2)}
        <StepSummary items={summary} t={p.common} />
        {loading && <p className="text-sm text-muted">{t.checking}</p>}
        {avail && (
          <>
            <div role="radiogroup" aria-label={t.step2} className="grid gap-3 sm:grid-cols-2">
              {p.artists.map((a) => (
                <OptionCard key={a.id} id={a.id} title={a.name} card={a} spot={spot(a.id)} checked={artist === a.id} onPick={pickArtist} t={t}
                  image={a.photoUrl
                    // eslint-disable-next-line @next/next/no-img-element -- our own route, already small
                    ? <img src={a.photoUrl} alt="" className="h-14 w-14 shrink-0 rounded-full object-cover" />
                    : <span aria-hidden="true" className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-lg font-medium text-white" style={{ background: a.color }}>{initials(a.name)}</span>} />
              ))}
              {p.any && <OptionCard id="any" title={t.anyArtist} help={t.anyArtistHelp} card={p.any} spot={spot("any")} checked={artist === "any"} onPick={pickArtist} t={t} />}
            </div>
            {!anyFree && <p className="mt-3 text-sm">{t.full}</p>}
            <p className="mt-3 text-xs text-muted">{t.availabilityNote}</p>
          </>
        )}
      </section>

      <section hidden={step !== 2} ref={weddingRef}>
        {head(2, t.step3)}
        <StepSummary items={summary} t={p.common} />
        {card && (
          <div className="mb-4 rounded-md border border-accent/30 bg-accent/5 p-3 text-sm" data-testid="package-includes">
            <div className="font-medium">{fmt(t.yourPackage, { artist: artistName ?? "" })}</div>
            {place
              ? <p className="mt-1 font-medium">{fmt(place === "travel" ? t.priceHereTravel : t.priceHere, { price: card.prices[place] })}</p>
              : <p className="mt-1 text-muted">{fmt(t.prices, card.prices)}</p>}
            {place === "studio" ? <p className="mt-1 text-muted">{t.studioNoSocials}</p> : (
              <>
                {card.includes && <p className="mt-1 whitespace-pre-line text-muted">{card.includes}</p>}
                <p className="mt-1 font-medium">{card.includedSocials > 0 ? fmt(card.includedSocials === 1 ? t.includesSocial : t.includesSocials, { n: card.includedSocials }) : t.noSocialsIncluded}</p>
              </>
            )}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <label><span className="label">{t.where}</span>
            <select name="destinationId" value={dest} onChange={(e) => setDest(e.target.value)} className="input"><option value="">{t.choose}</option>{p.destinations.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}<option value="other">{t.otherPlace}</option></select>
          </label>
          {dest === "other" && <label><span className="label">{t.which}</span><input name="destinationOther" className="input" /></label>}
          <label><span className="label">{t.venue}</span><input name="venue" className="input" /></label>
          <label className="min-w-0"><span className="label">{t.readyBy}</span>
            <select name="readyByTime" className="input"><option value="">{t.readyByUnknown}</option>{READY_TIMES.map((v) => <option key={v} value={v}>{clock(v, p.locale)}</option>)}</select>
          </label>
          {place !== "studio" && (
            <div className="mt-4 border-t border-line pt-6 sm:col-span-2"><fieldset>
              <legend><h3 className="text-2xl">{t.socials}</h3></legend>
              {freeHelpers.length > 0 && rule.min > 1 && <p className="mt-2 text-sm font-medium">{fmt(t.socialsMin, { min: rule.min })}</p>}
              <p className="mt-1 text-sm text-muted">{fmt(t.socialsHelp, { max: rule.max })}</p>
              {freeHelpers.length ? (
                <div className="mt-4 space-y-3">
                  {freeHelpers.map((h) => (
                    <label key={h.id} className="flex items-center justify-between gap-3 rounded-md border border-line px-3 py-3 text-base">
                      <span className="min-w-0"><span className="block font-medium">{h.name}</span> <span className="block text-sm text-muted">{fmt(t.perSocial, { price: h.price })}</span></span>
                      <select name={`social_${h.id}`} defaultValue="0" className="input w-auto" aria-label={`${t.socials}: ${h.name}`}>
                        <option value="0">{t.socialsNone}</option>
                        {counts.map((n) => <option key={n} value={n}>{n}</option>)}
                      </select>
                    </label>
                  ))}
                </div>
              ) : <p className="mt-1 text-sm text-muted">{t.noHelpers}</p>}
            </fieldset></div>
          )}
          <h3 className="mt-4 border-t border-line pt-6 text-2xl sm:col-span-2">{t.hairTitle}</h3>
          <label className="sm:col-span-2"><span className="label">{t.hair}</span>
            <select name="hairInterest" value={hairWanted} onChange={(e) => setHairWanted(e.target.value)} className="input">{p.hair.map((h) => <option key={h.value} value={h.value}>{h.label}</option>)}</select>
            {p.hairInfo && <span className="mt-1 block text-[11px] text-muted">{fmt(t.hairPackage, { price: p.hairInfo.price })} {p.hairInfo.includes ?? fmt(t.hairIncludes, { n: p.hairInfo.included })} {fmt(t.hairExtra, { price: p.hairInfo.socialPrice })}</span>}
          </label>
          {hairWanted !== "no" && (
            <label className="sm:col-span-2"><span className="label">{t.hairFor}</span>
              <select name="hairFor" value={hairFor} onChange={(e) => setHairFor(e.target.value as HairFor)} className="input">
                <option value="both">{t.hairForBoth}</option>
                <option value="bride">{t.hairForBride}</option>
                <option value="guests">{t.hairForGuests}</option>
              </select>
              {hairFor === "guests" && <span className="mt-1 block text-[11px] text-muted">{t.hairGuestsQuoted}</span>}
            </label>
          )}
          {hairWanted !== "no" && hairFor !== "bride" && hairOpts.length > (hairFor === "guests" ? 0 : 1) && (
            <label className="sm:col-span-2"><span className="label">{hairFor === "guests" ? t.hairGuestsOnly : t.hairSocials}</span>
              <select key={hairFor} name="hairSocials" defaultValue={hairFor === "guests" ? String(hairOpts[0]?.value ?? 1) : "0"} className="input">
                {hairOpts.map((o) => <option key={o.value} value={o.value}>{o.value === 0 ? t.socialsNone : o.helpers ? fmt(t.hairSocialsHelper, { n: o.value }) : o.value}</option>)}
              </select>
            </label>
          )}
        </div>
        <button type="button" className="btn btn-primary mt-4 w-full py-2.5 text-base" onClick={() => validateWithin(weddingRef.current) && setStep(3)}>{p.common.next}</button>
      </section>

      <section hidden={step !== 3} className="space-y-3">
        {head(3, t.step4)}
        <StepSummary items={summary} t={p.common} />
        <div className="grid gap-3 sm:grid-cols-2">
          <label><span className="label">{t.name}</span><input name="fullName" required className="input" autoComplete="name" /></label>
          <label><span className="label">{t.whatsapp}</span><input name="phone" required inputMode="tel" className="input" placeholder={t.phonePlaceholder} autoComplete="tel" /></label>
          <label><span className="label">{t.email}</span><input name="email" type="email" required={p.emailRequired} className="input" autoComplete="email" /></label>
          <label><span className="label">{t.instagram}</span><input name="instagram" className="input" placeholder={t.instagramPlaceholder} /></label>
          <label className="sm:col-span-2"><span className="label">{t.howFound}</span><select name="howFound" className="input"><option value="">—</option>{p.howFound.map((h) => <option key={h.value} value={h.value}>{h.label}</option>)}</select></label>
          <label className="sm:col-span-2"><span className="label">{t.notes}</span><textarea name="notes" rows={3} className="input" /></label>
        </div>
        <PrivacyCheck locale={p.locale} short={p.privacyShort} before={t.privacyBefore} link={t.privacyLink} after={t.privacyAfter} />
        {state.error && <p role="alert" className="text-sm text-bad">{state.error}</p>}
        <button className="btn btn-primary w-full py-2.5 text-base" disabled={pending || !artist}>{pending ? t.sending : t.submit}</button>
      </section>
    </form>
  );
}

function OptionCard(p: {
  id: string; title: string; help?: string; card: Card; spot: Spot; checked: boolean; onPick: (id: string) => void;
  t: PublicDict["bridal"]; image?: React.ReactNode;
}) {
  const { t, card, spot } = p;
  return (
    <label className={`card block p-4 ${!spot.available ? "cursor-not-allowed opacity-50" : p.checked ? "cursor-pointer border-ink ring-2 ring-ink/20" : "cursor-pointer hover:border-ink/40"}`}>
      <input type="radio" name="artistChoice" value={p.id} disabled={!spot.available} checked={p.checked} onChange={() => p.onPick(p.id)} onClick={() => p.checked && p.onPick(p.id)} className="sr-only" />
      <div className="flex items-center gap-3">
        {p.image}
        <div className="min-w-0">
          <div className="serif text-xl">{p.title}</div>
          <div className="text-sm">{fmt(t.from, { price: card.from })}</div>
        </div>
      </div>
      <p className="mt-2 text-xs text-muted">{fmt(t.prices, card.prices)}</p>
      {p.help && <p className="mt-2 text-sm text-muted">{p.help}</p>}
      {card.includes && <p className="mt-2 text-sm text-muted">{card.includes}</p>}
      {card.includedSocials > 0 && <p className="mt-1 text-sm">{fmt(card.includedSocials === 1 ? t.includesSocial : t.includesSocials, { n: card.includedSocials })}</p>}
      <div className="mt-2 text-sm font-medium">
        {!spot.available ? <span className="text-bad">{t.unavailable}</span> : spot.fewSpots ? <span className="text-warn">{t.fewSpots}</span> : <span className="text-ok">{t.available}</span>}
      </div>
    </label>
  );
}
