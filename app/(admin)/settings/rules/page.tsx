import Link from "next/link";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { canEditSettingGroup, getSettings, SETTING_DEFS, SETTING_GROUPS, type SettingKey, type DepositSetting } from "@/lib/settings";
import { PageHeader, Flash, Tabs } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { saveSettings } from "../actions";
import { centsToInput } from "@/lib/format";
import { T, Opt } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import { settingsHref, TOPIC_OF_GROUP } from "../topics";

export async function generateMetadata() {
  return { title: (await getStaffI18n()).tr("Reglas") };
}

export default async function Rules({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff();
  const { tr } = await getStaffI18n();
  const sp = await searchParams;
  const groups = SETTING_GROUPS.filter((g) => (Object.keys(SETTING_DEFS) as string[]).some((k) => k.startsWith(g.prefix + "."))).filter((g) => canEditSettingGroup(staff, g.prefix));
  if (!groups.length) return <p><T>Sin acceso.</T></p>;
  const group = groups.find((g) => g.prefix === sp.group) ?? groups[0];
  const settings = await asStaff(staff.id, (tx) => getSettings(tx));
  const keys = (Object.keys(SETTING_DEFS) as SettingKey[]).filter((k) => k.startsWith(group.prefix + "."));
  return (
    <>
      <PageHeader title="Reglas y políticas" subtitle="Cada valor se aplica de inmediato en reservas, cotizaciones, pagos e inbox." actions={<Link href={settingsHref(TOPIC_OF_GROUP[group.prefix])} className="btn"><T>← Ajustes</T></Link>} />
      <Tabs active={group.prefix} items={groups.map((g) => ({ key: g.prefix, href: `/settings/rules?group=${g.prefix}`, label: tr(g.title) }))} />
      <Flash sp={sp} />
      <form action={saveSettings} className="card max-w-3xl space-y-4 p-5">
        <input type="hidden" name="_group" value={group.prefix} />
        {keys.map((k) => {
          const def = SETTING_DEFS[k] as { label: string; help?: string; type: string; options?: { value: string; label: string }[] };
          const v = settings[k] as unknown;
          return (
            <div key={k} id={`s-${k}`} className="-mx-2 scroll-mt-6 rounded-md px-2 py-1 target:bg-sand">
              <label className="label" htmlFor={k}>{tr(def.label)}</label>
              {def.type === "text" ? (
                <textarea id={k} name={k} defaultValue={String(v ?? "")} rows={3} className="input" />
              ) : def.type === "boolean" ? (
                <input id={k} name={k} type="checkbox" defaultChecked={!!v} className="size-4 accent-primary" />
              ) : def.type === "list" ? (
                <textarea id={k} name={k} defaultValue={(v as string[]).join("\n")} rows={3} className="input" placeholder={tr("Uno por línea")} />
              ) : def.type === "number_list" ? (
                <input id={k} name={k} defaultValue={(v as number[]).join(", ")} className="input" />
              ) : def.type === "select" ? (
                <select id={k} name={k} defaultValue={String(v ?? "")} className="input max-w-sm">
                  {def.options?.map((o) => <option key={o.value} value={o.value}>{tr(o.label)}</option>)}
                </select>
              ) : def.type === "deposit" ? (
                <div className="flex gap-2">
                  <select name={`${k}.type`} defaultValue={(v as DepositSetting).type} className="input w-40">
                    <Opt value="percent">Porcentaje</Opt>
                    <Opt value="fixed">Monto fijo</Opt>
                  </select>
                  <input name={`${k}.value`} defaultValue={(v as DepositSetting).type === "fixed" ? centsToInput((v as DepositSetting).value) : String((v as DepositSetting).value)} className="input w-40" />
                </div>
              ) : (
                <input id={k} name={k} type={def.type === "number" ? "number" : def.type === "time" ? "time" : "text"} defaultValue={String(v ?? "")} className="input" />
              )}
              {def.help && <p className="mt-1 text-[11px] text-muted">{tr(def.help)}</p>}
            </div>
          );
        })}
        <SubmitButton className="btn-primary"><T>Guardar</T></SubmitButton>
      </form>
    </>
  );
}
