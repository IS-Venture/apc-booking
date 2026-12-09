import { SubmitButton } from "@/components/client";

type Opt = { id: string; name: string };
export function ApptFields(p: {
  artists: Opt[]; services: (Opt & { durationMin: number })[]; values?: Partial<{
    artistId: string; serviceId: string; date: string; time: string; durationMin: number; location: string; address: string; notes: string; price: string;
  }>; showClient?: boolean;
}) {
  const v = p.values ?? {};
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <label><span className="label">Artista *</span>
        <select name="artistId" defaultValue={v.artistId} required className="input">
          <option value="">Elige…</option>
          {p.artists.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </label>
      <label><span className="label">Servicio</span>
        <select name="serviceId" defaultValue={v.serviceId ?? ""} className="input">
          <option value="">— (bloque libre)</option>
          {p.services.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.durationMin} min</option>)}
        </select>
      </label>
      <label><span className="label">Fecha *</span><input type="date" name="date" defaultValue={v.date} required className="input" /></label>
      <label><span className="label">Hora *</span><input type="time" name="time" step={300} defaultValue={v.time} required className="input" /></label>
      <label><span className="label">Duración (min)</span><input type="number" name="durationMin" defaultValue={v.durationMin} placeholder="del servicio" className="input" /></label>
      <label><span className="label">Precio (MXN)</span><input name="price" inputMode="decimal" defaultValue={v.price} placeholder="del servicio" className="input" /></label>
      <label><span className="label">Lugar</span>
        <select name="location" defaultValue={v.location ?? "studio"} className="input"><option value="studio">En estudio</option><option value="on_site">A domicilio</option></select>
      </label>
      <label><span className="label">Dirección (a domicilio)</span><input name="address" defaultValue={v.address} className="input" /></label>
      {p.showClient !== false && (
        <>
          <label><span className="label">Clienta: nombre</span><input name="clientName" className="input" /></label>
          <label><span className="label">WhatsApp</span><input name="clientPhone" className="input" placeholder="33 1234 5678" /></label>
          <label><span className="label">Instagram</span><input name="clientInstagram" className="input" placeholder="@usuario" /></label>
          <label><span className="label">Correo</span><input name="clientEmail" type="email" className="input" /></label>
        </>
      )}
      <label className="sm:col-span-2 lg:col-span-4"><span className="label">Notas</span><textarea name="notes" rows={2} defaultValue={v.notes} className="input" /></label>
    </div>
  );
}

export { SubmitButton };
