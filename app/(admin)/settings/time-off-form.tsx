import { SubmitButton } from "@/components/client";
import { addTimeOff } from "./actions";
import { todayLocal } from "@/lib/time";
import { T, Opt } from "@/components/staff-lang";

export function TimeOffForm({ artistId, ret }: { artistId: string; ret: string }) {
  const today = todayLocal();
  return (
    <form action={addTimeOff} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <input type="hidden" name="artistId" value={artistId} />
      <input type="hidden" name="_return" value={ret} />
      <label className="col-span-2 sm:col-span-1"><span className="label"><T>Desde</T></span><input type="date" name="start_date" defaultValue={today} required className="input" /></label>
      <label><span className="label"><T>Hora</T></span><input type="time" name="start_time" className="input" placeholder="00:00" /></label>
      <label className="col-span-2 sm:col-span-1"><span className="label"><T>Hasta</T></span><input type="date" name="end_date" className="input" /></label>
      <label><span className="label"><T>Hora</T></span><input type="time" name="end_time" className="input" /></label>
      <label className="col-span-2"><span className="label"><T>Tipo</T></span>
        <select name="kind" className="input"><Opt value="time_off">Día libre / vacaciones</Opt><Opt value="training">Capacitación</Opt><Opt value="travel">Viaje</Opt><Opt value="block">Bloqueo</Opt></select>
      </label>
      <label className="col-span-2"><span className="label"><T>Motivo</T></span><input name="reason" className="input" /></label>
      <div className="col-span-2 sm:col-span-4"><SubmitButton><T>Agregar bloqueo</T></SubmitButton></div>
    </form>
  );
}
