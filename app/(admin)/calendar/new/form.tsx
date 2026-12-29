"use client";
import Link from "next/link";
import { useActionState, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icons";
import { submitKeepingValues } from "@/components/keep-values";
import { T, Opt, useTr } from "@/components/staff-lang";
import { money } from "@/lib/format";
import { addDays, minutesToTime, timeToMinutes } from "@/lib/time";
import { apptVars } from "@/lib/colors";
import type { StaffDayArtist } from "@/lib/booking";
import { createApptAndLink, createApptForm, findClientsForAppt, newApptSlots, type ApptClientHit } from "../actions";

export type NewApptData = {
  today: string;
  artists: { id: string; name: string; color: string; skills: string[] }[];
  services: { id: string; name: string; durationMin: number; skill: string }[];
  client?: { id: string; name: string; sub: string };
  values: { date: string; time: string; artistId?: string; serviceId?: string };
};

const ini = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

/** Copies a text that is still on its way. The clipboard is asked during the click, because Safari refuses it later. */
async function copyWhenReady(text: Promise<string>): Promise<boolean> {
  try {
    if (typeof ClipboardItem !== "undefined") {
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": text.then((t) => new Blob([t], { type: "text/plain" })) })]);
      return true;
    }
  } catch {
    /* some browsers don't take a promise here: try the plain way */
  }
  try {
    await navigator.clipboard.writeText(await text);
    return true;
  } catch {
    return false;
  }
}

/** Nueva cita: the same four steps in the pop-up over a page and on its own page. */
export function NewApptForm({ data, modal }: { data: NewApptData; modal?: boolean }) {
  const { tr, fd } = useTr();
  const router = useRouter();
  const [state, action, saving] = useActionState(createApptForm, null);
  const formRef = useRef<HTMLFormElement>(null);

  // 1 · client
  const [client, setClient] = useState<{ id: string; name: string; sub: string } | null>(data.client ?? null);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<ApptClientHit[]>([]);
  const [creating, setCreating] = useState(false);
  // 2 · artist and service
  const [serviceId, setServiceId] = useState(data.values.serviceId ?? "");
  const [location, setLocation] = useState<"studio" | "on_site">("studio");
  // 3 · day and time
  const [date, setDate] = useState(data.values.date);
  const [stripStart, setStripStart] = useState(addDays(data.values.date, -1));
  const [artistId, setArtistId] = useState(data.values.artistId ?? "");
  const [time, setTime] = useState(data.values.time);
  const [durationMin, setDurationMin] = useState("");
  const [onlyFree, setOnlyFree] = useState(true);
  const [day, setDay] = useState<StaffDayArtist[] | null>(null);
  const [loading, startLoading] = useTransition();
  // 4 · payment
  const [payment, setPayment] = useState<"hold" | "confirm">("hold");
  const [notify, setNotify] = useState(true);
  const [price, setPrice] = useState("");
  const [copying, setCopying] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const busy = saving || copying;
  const error = copyError ?? state?.error;

  const service = data.services.find((s) => s.id === serviceId);
  const dur = Number(durationMin) > 0 ? Number(durationMin) : service?.durationMin ?? 60;

  useEffect(() => {
    let live = true;
    startLoading(async () => {
      const r = await newApptSlots(date, serviceId, Number(durationMin) || 0);
      if (live) setDay(r);
    });
    return () => { live = false; };
  }, [date, serviceId, durationMin]);

  useEffect(() => {
    if (client || q.trim().length < 2) return;
    let live = true;
    const t = setTimeout(async () => {
      const r = await findClientsForAppt(q);
      if (live) setHits(r);
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q, client]);

  // a prefilled time (a double-click on the calendar) may sit far along its artist's row: bring it into view
  useEffect(() => {
    const chip = formRef.current?.querySelector<HTMLElement>("button.appt-c[data-deep]");
    const strip = chip?.parentElement;
    if (chip && strip) strip.scrollLeft = chip.offsetLeft - strip.clientWidth / 2 + chip.offsetWidth / 2;
  }, [day]);

  const picked = day?.find((a) => a.id === artistId);
  const artist = data.artists.find((a) => a.id === artistId);
  const services = artist ? data.services.filter((s) => artist.skills.includes(s.skill)) : data.services;
  /** Choosing an artist leaves only her services; one she doesn't do changes to her first. */
  const pickArtist = (id: string) => {
    setArtistId(id);
    const skills = data.artists.find((a) => a.id === id)?.skills;
    if (skills && service && !skills.includes(service.skill)) setServiceId(data.services.find((s) => skills.includes(s.skill))?.id ?? "");
  };
  const priceCents = price ? Math.round(Number(price.replace(/[^0-9.]/g, "")) * 100) || 0 : picked?.priceCents ?? null;
  const depositCents = picked?.depositCents ?? 0;
  const end = time ? minutesToTime((timeToMinutes(time) + dur) % (24 * 60)) : "";
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(stripStart, i)), [stripStart]);
  const pickDay = (d: string) => { setDate(d); if (d < stripStart || d > addDays(stripStart, 6)) setStripStart(addDays(d, -1)); };
  const close = () => (modal ? router.back() : router.push("/calendar"));
  const clientName = client?.name ?? q.trim();

  /** Books, then copies the deposit link (it only exists once the appointment does) and opens the appointment. */
  const bookAndCopy = async () => {
    const form = formRef.current;
    if (!form?.reportValidity()) return;
    setCopying(true);
    setCopyError(null);
    try {
      const created = createApptAndLink(new FormData(form));
      const copied = copyWhenReady(created.then((r) => ("payUrl" in r ? r.payUrl : Promise.reject(r))));
      const r = await created;
      if ("error" in r) {
        setCopyError(r.error);
        setCopying(false);
        return;
      }
      const ok = (await copied) ? "Cita creada y enlace de pago copiado" : "Cita creada; copia el enlace de pago en «Enlaces para la clienta»";
      router.push(`/calendar/${r.id}?ok=${encodeURIComponent(ok)}`);
    } catch {
      setCopyError("Se perdió la conexión. Revisa en el calendario si la cita se creó antes de intentar otra vez.");
      setCopying(false);
    }
  };

  const box = "card overflow-hidden rounded-[14px]! p-0!";
  const row = "flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-0";
  const step = "mb-1.5 flex items-center justify-between gap-2 px-1 text-[13px] font-semibold";
  const radio = (on: boolean) => (
    <span aria-hidden className={`inline-flex size-[22px] shrink-0 items-center justify-center rounded-full border-2 ${on ? "border-primary" : "border-line"}`}>
      {on && <span className="size-2.5 rounded-full bg-primary" />}
    </span>
  );

  return (
    <form ref={formRef} action={action} onSubmit={(e) => { setCopyError(null); submitKeepingValues(action)(e); }} className="flex max-h-full min-h-0 flex-col">
      <input type="hidden" name="payment" value={payment} />
      <input type="hidden" name="location" value={location} />
      {client && <input type="hidden" name="clientId" value={client.id} />}
      {notify && <input type="hidden" name="notify" value="on" />}

      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-4 py-3">
        {modal
          ? <button type="button" onClick={close} className="btn"><T>Cancelar</T></button>
          : <Link href="/calendar" className="btn"><T>Cancelar</T></Link>}
        <h1 className="text-[15px] font-semibold"><T>Nueva cita</T></h1>
        <button type="submit" disabled={busy} className="btn btn-primary">{saving ? <T>Agendando…</T> : <T>Agendar</T>}</button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto bg-paper px-4 py-4 sm:px-5">
        {error && <div role="alert" className="mb-4 rounded-xl bg-bad/10 px-4 py-2.5 text-[13px] text-bad">{tr(error)}</div>}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
          <div className="grid min-w-0 grid-cols-1 gap-5">
            {/* 1 · Clienta */}
            <section>
              <h2 className={step}><span>1 · <T>Clienta</T></span></h2>
              <div className={box}>
                {client ? (
                  <div className={`${row} bg-primary/6`}>
                    <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-ok/15 text-[11px] font-semibold text-ok">{ini(client.name)}</span>
                    <span className="min-w-0 flex-1"><span className="block truncate text-[14px] font-semibold">{client.name}</span><span className="block truncate text-xs text-muted">{client.sub}</span></span>
                    <Icon name="check" size={16} stroke={2.4} className="text-primary" />
                    <button type="button" className="text-[13px] text-primary hover:underline" onClick={() => { setClient(null); setQ(""); }}><T>Cambiar</T></button>
                  </div>
                ) : creating ? (
                  <div className="grid gap-3 px-4 py-3 sm:grid-cols-3">
                    <input type="hidden" name="newClient" value="1" />
                    <label className="sm:col-span-3"><span className="label"><T>Nombre *</T></span>
                      <input name="clientName" value={q} onChange={(e) => setQ(e.target.value)} required autoFocus autoComplete="off" className="input" />
                    </label>
                    <label><span className="label"><T>WhatsApp (opcional)</T></span><input name="clientPhone" type="tel" autoComplete="off" className="input" /></label>
                    <label><span className="label"><T>Instagram (opcional)</T></span><input name="clientInstagram" placeholder={tr("@usuario")} autoComplete="off" className="input" /></label>
                    <label><span className="label"><T>Correo (opcional)</T></span><input name="clientEmail" type="email" autoComplete="off" className="input" /></label>
                    <p className="text-xs text-muted sm:col-span-3"><T>Si ya existe una clienta con ese WhatsApp o Instagram, se vincula sola.</T></p>
                    <button type="button" onClick={() => setCreating(false)} className="justify-self-start text-[13px] text-primary hover:underline sm:col-span-3"><T>Buscar una clienta que ya existe</T></button>
                  </div>
                ) : (
                  <>
                    <label className={row}>
                      <Icon name="search" size={14} className="text-muted" />
                      <input name="clientName" value={q} onChange={(e) => { setQ(e.target.value); if (e.target.value.trim().length < 2) setHits([]); }} autoComplete="off" autoFocus
                        placeholder={tr("Buscar o escribir el nombre de la clienta")} aria-label={tr("Clienta: nombre")} className="w-full bg-transparent text-[14px] outline-none placeholder:text-muted" />
                    </label>
                    {q.trim().length >= 2 && hits.map((h) => (
                      <button key={h.id} type="button" className={`${row} w-full text-left hover:bg-fill/40`}
                        onClick={() => { setClient({ id: h.id, name: h.name, sub: [h.phone, h.instagram && `@${h.instagram}`].filter(Boolean).join(" · ") }); setHits([]); }}>
                        <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-fill text-[11px] font-semibold text-ink/70">{ini(h.name)}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14px] font-semibold">{h.name}</span>
                          <span className="block truncate text-xs text-muted">{[h.phone, h.instagram && `@${h.instagram}`, h.visits ? tr("{n} citas", { n: h.visits }) : tr("nueva"), h.last && tr("última {date}", { date: fd(h.last, "MMM yyyy") })].filter(Boolean).join(" · ")}</span>
                        </span>
                      </button>
                    ))}
                    <button type="button" onClick={() => setCreating(true)} className={`${row} w-full text-left text-[14px] text-primary hover:bg-fill/40`}>
                      <Icon name="plus" size={14} stroke={2.4} /><T>Crear clienta nueva</T>
                    </button>
                  </>
                )}
              </div>
            </section>

            {/* 2 · Artista y servicio */}
            <section>
              <div className={step}>
                <span>2 · <T>Artista y servicio</T></span>
                <div className="seg font-normal" role="group" aria-label={tr("Lugar")}>
                  <button type="button" aria-pressed={location === "studio"} onClick={() => setLocation("studio")}><T>En el estudio</T></button>
                  <button type="button" aria-pressed={location === "on_site"} onClick={() => setLocation("on_site")}><T>A domicilio</T></button>
                </div>
              </div>
              <div className={box}>
                <div role="group" aria-label={tr("Artista")} className="flex flex-wrap gap-1.5 border-b border-line px-4 py-2.5">
                  {[{ id: "", name: tr("Todas"), color: "#8e8e93" }, ...data.artists].map((a) => (
                    <button key={a.id || "all"} type="button" aria-pressed={artistId === a.id} onClick={() => pickArtist(a.id)} style={apptVars(a.color)}
                      className="appt-c rounded-full px-3 py-1 text-[13px] font-semibold shadow-none" data-deep={artistId === a.id || undefined}>{a.name}</button>
                  ))}
                </div>
                {[...services, { id: "", name: tr("Bloque libre (sin servicio)") }].map((s) => (
                  <label key={s.id || "free"} className={`${row} cursor-pointer hover:bg-fill/40`}>
                    <input type="radio" name="serviceId" value={s.id} checked={serviceId === s.id} onChange={() => setServiceId(s.id)} className="sr-only" />
                    {radio(serviceId === s.id)}
                    <span className="min-w-0 flex-1"><span className="block text-[14px]">{s.name}</span>
                      {!s.id && !serviceId && <span className="block text-xs text-muted"><T>Para apartar tiempo; pon la duración en Más opciones</T></span>}</span>
                  </label>
                ))}
                {location === "on_site" && (
                  <div className={row}><input name="address" placeholder={tr("Dirección (a domicilio)")} aria-label={tr("Dirección (a domicilio)")} className="input" /></div>
                )}
              </div>
            </section>

            {/* 3 · Fecha y hora */}
            <section>
              <div className={step}>
                <span>3 · <T>Fecha y hora</T></span>
                <button type="button" onClick={() => setOnlyFree(!onlyFree)} className="text-[13px] font-normal text-muted hover:text-ink" aria-pressed={!onlyFree}>
                  {onlyFree ? <T>Sólo horas libres</T> : <T>Todas las artistas</T>}
                </button>
              </div>
              <div className={box}>
                <div className="flex items-center gap-1 border-b border-line px-2 py-2">
                  <button type="button" onClick={() => setStripStart(addDays(stripStart, -7))} className="btn btn-sm w-8 shrink-0 justify-center px-0" aria-label={tr("Semana anterior")}><Icon name="left" size={13} /></button>
                  <div className="grid flex-1 grid-cols-7 gap-1">
                    {days.map((d) => (
                      <button key={d} type="button" onClick={() => pickDay(d)} aria-pressed={d === date}
                        className={`flex flex-col items-center rounded-[10px] py-1.5 leading-tight ${d === date ? "bg-primary text-white" : "hover:bg-fill"}`}>
                        <span className={`text-[11px] ${d === date ? "text-white/85" : d === data.today ? "font-semibold text-bad" : "text-muted"}`}>{fd(d, "EEE")}</span>
                        <span className="text-[17px] font-semibold tabular-nums">{fd(d, "d")}</span>
                      </button>
                    ))}
                  </div>
                  <button type="button" onClick={() => setStripStart(addDays(stripStart, 7))} className="btn btn-sm w-8 shrink-0 justify-center px-0" aria-label={tr("Semana siguiente")}><Icon name="right" size={13} /></button>
                </div>
                <div aria-busy={loading} className={loading ? "opacity-60 transition-opacity" : undefined}>
                  {day === null ? <p className="px-4 py-3 text-[13px] text-muted"><T>Buscando horas libres…</T></p>
                    : day.length === 0 ? <p className="px-4 py-3 text-[13px] text-muted"><T>Ninguna artista activa hace este servicio.</T></p>
                    : day.filter((a) => !onlyFree || a.slots.length).map((a) => (
                      <div key={a.id} className={row} style={apptVars(a.color)}>
                        <span className="flex w-28 shrink-0 items-center gap-2 sm:w-32">
                          <span className="avatar-s inline-flex size-7 items-center justify-center rounded-full text-[10px] font-semibold">{ini(a.name)}</span>
                          <span className="truncate text-[14px] font-semibold">{a.name}</span>
                        </span>
                        {a.slots.length ? (
                          <div className="relative -my-1 flex min-w-0 flex-1 gap-1.5 overflow-x-auto py-1 [scrollbar-width:thin]">
                            {a.slots.map((t) => {
                              const on = a.id === artistId && t === time;
                              return (
                                <button key={t} type="button" onClick={() => { pickArtist(a.id); setTime(t); }} aria-pressed={on}
                                  className="appt-c min-w-16 shrink-0 rounded-[8px] px-2.5 py-1.5 text-[13px] font-semibold tabular-nums shadow-none" data-deep={on || undefined}>{t}</button>
                              );
                            })}
                          </div>
                        ) : (
                          <span className="text-[13px] text-muted">
                            {a.reason === "off" ? <T>No trabaja ese día</T> : <T>Ocupada todo el día</T>}
                            {a.weddings > 0 && <> · {tr("{n} bodas", { n: a.weddings })}</>}
                          </span>
                        )}
                      </div>
                    ))}
                  {day && onlyFree && day.length > 0 && day.every((a) => !a.slots.length) && <p className="px-4 py-3 text-[13px] text-muted"><T>Nadie tiene horas libres ese día. Prueba otro día o pon la hora abajo.</T></p>}
                </div>
                <div className="flex flex-wrap items-center gap-2 border-t border-line bg-fill/30 px-4 py-2.5 text-[13px]">
                  <span className="text-muted"><T>Otra hora:</T></span>
                  <select name="artistId" value={artistId} onChange={(e) => pickArtist(e.target.value)} required aria-label={tr("Artista")} className="input h-8 w-auto py-0 text-[13px]">
                    <Opt value="">Artista…</Opt>
                    {data.artists.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                  <input type="date" name="date" value={date} onChange={(e) => e.target.value && pickDay(e.target.value)} required aria-label={tr("Fecha")} className="input h-8 w-auto py-0 text-[13px]" />
                  <input type="time" name="time" step={300} value={time} onChange={(e) => setTime(e.target.value)} required aria-label={tr("Hora")} className="input h-8 w-auto py-0 text-[13px]" />
                </div>
              </div>
            </section>

            {/* 4 · Pago */}
            <section>
              <h2 className={step}><span>4 · <T>Pago</T></span></h2>
              <div className={box}>
                <label className={`${row} cursor-pointer hover:bg-fill/40`}>
                  <input type="radio" name="paymentChoice" checked={payment === "hold"} onChange={() => setPayment("hold")} className="sr-only" />
                  {radio(payment === "hold")}
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px]"><T>Apartar y pedir anticipo</T></span>
                    <span className="block text-xs text-muted">{depositCents ? tr("{amount} · se le manda el enlace de pago. Queda apartada hasta que pague o la canceles.", { amount: money(depositCents) }) : tr("Se le manda el enlace de pago. Queda apartada hasta que pague o la canceles.")}</span>
                  </span>
                </label>
                <label className={`${row} cursor-pointer hover:bg-fill/40`}>
                  <input type="radio" name="paymentChoice" checked={payment === "confirm"} onChange={() => setPayment("confirm")} className="sr-only" />
                  {radio(payment === "confirm")}
                  <span className="min-w-0 flex-1"><span className="block text-[14px]"><T>Confirmar sin anticipo</T></span><span className="block text-xs text-muted"><T>Para clientas de confianza.</T></span></span>
                </label>
                <label className={row}>
                  <span className="w-16 shrink-0 text-[13px] text-muted"><T>Notas</T></span>
                  <input name="notes" placeholder={tr("Alergias, tipo de piel, referencia de look…")} className="input" />
                </label>
              </div>
              <details className="mt-3 px-1">
                <summary className="cursor-pointer text-[13px] text-primary"><T>Más opciones</T></summary>
                <div className="mt-2 grid gap-2 sm:grid-cols-3">
                  <label className="text-xs text-muted"><T>Duración (min)</T><input type="number" name="durationMin" min={5} step={5} value={durationMin} onChange={(e) => setDurationMin(e.target.value)} placeholder={String(service?.durationMin ?? 60)} className="input mt-1" /></label>
                  <label className="text-xs text-muted"><T>Precio (MXN)</T><input name="price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder={tr("precio de la artista")} className="input mt-1" /></label>
                  <label className="text-xs text-muted"><T>Origen</T>
                    <select name="source" className="input mt-1"><Opt value="staff">Staff</Opt><Opt value="phone">Teléfono</Opt><Opt value="walk_in">Sin cita</Opt></select>
                  </label>
                </div>
              </details>
            </section>
          </div>

          {/* Resumen */}
          <aside className="grid min-w-0 grid-cols-1 gap-3 lg:sticky lg:top-0">
            <h2 className={step}><span><T>Resumen</T></span></h2>
            <div className="appt-c rounded-[14px] px-4 py-3" style={artist ? apptVars(artist.color) : apptVars("#8e8e93")}>
              <div className="text-xs font-semibold">{fd(date, "EEE d MMM")}{time && <> · {time} – {end}</>}</div>
              <div className="truncate text-[17px] font-bold">{clientName || <span className="opacity-60"><T>Sin clienta</T></span>}</div>
              <div className="truncate text-[13px]">{service?.name ?? tr("Bloque libre")}{artist && <> · {artist.name}</>}</div>
            </div>
            <div className={box}>
              <div className={row}><span className="w-20 text-[13px] text-muted"><T>Precio</T></span><span className="font-semibold tabular-nums">{priceCents !== null ? money(priceCents) : "—"}</span></div>
              <div className={row}><span className="w-20 text-[13px] text-muted"><T>Anticipo</T></span><span className="font-semibold tabular-nums">{payment === "hold" && depositCents ? money(depositCents) : "—"}</span></div>
              <div className={row}><span className="w-20 text-[13px] text-muted"><T>Lugar</T></span><span className="text-[14px]">{location === "studio" ? <T>Estudio</T> : <T>A domicilio</T>}</span></div>
            </div>
            <label className={`${box} flex! cursor-pointer items-center gap-3 px-4! py-3!`}>
              <span className="flex-1 text-[14px]">{payment === "hold" ? <T>Mandarle el enlace de pago</T> : <T>Mandarle la confirmación</T>}</span>
              <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} className="peer sr-only" />
              <span aria-hidden className="relative h-[26px] w-11 shrink-0 rounded-full bg-line transition-colors peer-checked:bg-[#34c759] peer-focus-visible:ring-2 peer-focus-visible:ring-primary/40 after:absolute after:top-0.5 after:left-0.5 after:size-[22px] after:rounded-full after:bg-white after:shadow after:transition-all peer-checked:after:left-[1.25rem]" />
            </label>
            {payment === "hold" && (
              <div className="grid gap-1.5">
                <button type="button" onClick={bookAndCopy} disabled={busy} className="btn w-full justify-center">{copying ? <T>Agendando…</T> : <T>Agendar y copiar enlace de pago</T>}</button>
                <p className="px-1 text-xs text-muted"><T>El enlace se crea al agendar y queda copiado para pegarlo en el chat.</T></p>
              </div>
            )}
            {notify && !client && !creating && <p className="px-1 text-xs text-muted"><T>Sin clienta elegida no se le manda nada.</T></p>}
          </aside>
        </div>
      </div>
    </form>
  );
}
