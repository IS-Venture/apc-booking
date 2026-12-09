"use client";
import { SubmitButton } from "@/components/client";
import { T, Opt, useTr } from "@/components/staff-lang";

type Item = { id: string; name: string };
export function ApptFields(p: {
  artists: Item[]; services: (Item & { durationMin: number })[]; values?: Partial<{
    artistId: string; serviceId: string; date: string; time: string; durationMin: number; location: string; address: string; notes: string; price: string;
  }>; showClient?: boolean;
}) {
  const v = p.values ?? {};
  const { tr } = useTr();
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <label><span className="label"><T>Artista *</T></span>
        <select name="artistId" defaultValue={v.artistId} required className="input">
          <Opt value="">Elige…</Opt>
          {p.artists.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </label>
      <label><span className="label"><T>Servicio</T></span>
        <select name="serviceId" defaultValue={v.serviceId ?? ""} className="input">
          <Opt value="">— (bloque libre)</Opt>
          {p.services.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.durationMin} min</option>)}
        </select>
      </label>
      <label><span className="label"><T>Fecha *</T></span><input type="date" name="date" defaultValue={v.date} required className="input" /></label>
      <label><span className="label"><T>Hora *</T></span><input type="time" name="time" step={300} defaultValue={v.time} required className="input" /></label>
      <label><span className="label"><T>Duración (min)</T></span><input type="number" name="durationMin" defaultValue={v.durationMin} placeholder={tr("precio de la artista")} className="input" /></label>
      <label><span className="label"><T>Precio (MXN)</T></span><input name="price" inputMode="decimal" defaultValue={v.price} placeholder={tr("precio de la artista")} className="input" /></label>
      <label><span className="label"><T>Lugar</T></span>
        <select name="location" defaultValue={v.location ?? "studio"} className="input"><Opt value="studio">En estudio</Opt><Opt value="on_site">A domicilio</Opt></select>
      </label>
      <label><span className="label"><T>Dirección (a domicilio)</T></span><input name="address" defaultValue={v.address} className="input" /></label>
      {p.showClient !== false && (
        <>
          <label><span className="label"><T>Clienta: nombre</T></span><input name="clientName" className="input" /></label>
          <label><span className="label">WhatsApp</span><input name="clientPhone" className="input" placeholder="33 1234 5678" /></label>
          <label><span className="label">Instagram</span><input name="clientInstagram" className="input" placeholder={tr("@usuario")} /></label>
          <label><span className="label"><T>Correo</T></span><input name="clientEmail" type="email" className="input" /></label>
        </>
      )}
      <label className="sm:col-span-2 lg:col-span-4"><span className="label"><T>Notas</T></span><textarea name="notes" rows={2} defaultValue={v.notes} className="input" /></label>
    </div>
  );
}

export { SubmitButton };
