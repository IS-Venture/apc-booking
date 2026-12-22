import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { asc } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { ENTITIES, formatRanges, type EntityKey, type FieldDef } from "@/lib/admin/entities";
import { PageHeader, Flash, Card, Badge } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { saveEntity, deleteEntity } from "../../actions";
import { money, centsToInput } from "@/lib/format";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";
import type { Locale } from "@/lib/i18n";
import { ColorField } from "@/components/color-field";
import { ARTIST_SWATCHES } from "@/lib/colors";
import { settingsHref, TOPIC_OF_ENTITY } from "../../topics";

type Row = Record<string, unknown> & { id: string };
type Tr = (text: string) => string;

export default async function EntityPage({ params, searchParams }: { params: Promise<{ entity: string }>; searchParams: Promise<Record<string, string>> }) {
  const { entity } = await params;
  const sp = await searchParams;
  if (!(entity in ENTITIES)) notFound();
  const key = entity as EntityKey;
  // users have their own page with access settings and owner safeguards
  if (key === "staff_users") redirect("/settings/users");
  const def = ENTITIES[key];
  const staff = await requireStaff(def.perm);
  const { tr, locale } = await getStaffI18n();
  // labels, help and option names are written in Spanish in lib/admin/entities.ts
  const fields = (def.fields as FieldDef[]).map((f) => ({ ...f, label: tr(f.label), help: f.help && tr(f.help), options: f.options?.map((o) => ({ ...o, label: tr(o.label) })) }));

  const { rows, refs } = await asStaff(staff.id, async (tx) => {
    const t = def.table as unknown as PgTable & Record<string, never>;
    const order = ((def as { orderBy?: string[] }).orderBy ?? []).map((c) => asc(t[c]));
    const rows = (await tx.select().from(t).orderBy(...order, asc(t["createdAt"]))) as Row[];
    const refs: Record<string, { id: string; label: string }[]> = {};
    for (const f of fields.filter((f) => f.type === "ref" || f.type === "refs")) {
      const rt = ENTITIES[f.ref!.entity as EntityKey].table as unknown as PgTable & Record<string, never>;
      const rr = (await tx.select().from(rt)) as Row[];
      refs[f.key] = rr.map((r) => ({ id: r.id, label: String(inLang(r, f.ref!.label, locale)) })).sort((a, b) => a.label.localeCompare(b.label));
    }
    return { rows, refs };
  });

  const listFields = fields.filter((f) => f.list);
  const ret = `/settings/e/${key}`;
  return (
    <>
      <PageHeader title={def.title} subtitle={"description" in def ? def.description : undefined /* PageHeader translates both */} actions={<Link href={settingsHref(TOPIC_OF_ENTITY[key])} className="btn"><T>← Ajustes</T></Link>} />
      <Flash sp={sp} />
      <Card title="Agregar" className="mb-4">
        <EntityForm tr={tr} entity={key} fields={fields} refs={refs} ret={ret} />
      </Card>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>{listFields.map((f) => <th key={f.key}>{f.label}</th>)}<th className="w-24" /></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                {listFields.map((f) => <td key={f.key}>{display(f, f.translated ? tr(String(r[f.key] ?? "")) : inLang(r, f.key, locale), refs)}</td>)}
                <td className="text-right">
                  <details className="group">
                    <summary className="btn btn-sm cursor-pointer list-none"><T>Editar</T></summary>
                    <div className="fixed inset-0 z-20 flex items-start justify-center overflow-y-auto bg-black/30 p-6 group-open:flex">
                      <div className="card w-full max-w-2xl p-5 text-left">
                        <div className="mb-3 flex items-center justify-between">
                          <h3 className="text-xl"><T>Editar</T></h3>
                          <form action={deleteEntity}>
                            <input type="hidden" name="_entity" value={key} />
                            <input type="hidden" name="_id" value={r.id} />
                            <input type="hidden" name="_return" value={ret} />
                            <SubmitButton className="btn-danger btn-sm" confirm="¿Borrar este registro?"><T>Borrar</T></SubmitButton>
                          </form>
                        </div>
                        <EntityForm tr={tr} entity={key} fields={fields} refs={refs} ret={ret} row={r} />
                        <a href={ret} className="link mt-3 inline-block text-xs"><T>Cerrar</T></a>
                      </div>
                    </div>
                  </details>
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={listFields.length + 1} className="text-center text-muted"><T>Sin registros todavía.</T></td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** A studio text (nameEs, includesEs…) in the staff member's language: its English (nameEn…) when there is one. */
function inLang(r: Row, key: string, locale: Locale) {
  const en = locale === "en" && key.endsWith("Es") ? r[`${key.slice(0, -2)}En`] : null;
  return typeof en === "string" && en.trim() ? en : r[key];
}

function display(f: FieldDef, v: unknown, refs: Record<string, { id: string; label: string }[]>) {
  if (v === null || v === undefined || v === "") return <span className="text-muted">—</span>;
  switch (f.type) {
    case "bool": return v ? <Badge tone="ok"><T>Sí</T></Badge> : <Badge><T>No</T></Badge>;
    case "money": return money(v as number);
    case "color": return <span className="inline-flex items-center gap-1.5"><span className="size-3 rounded-full" style={{ background: String(v) }} />{String(v)}</span>;
    case "select": return f.options?.find((o) => o.value === v)?.label ?? String(v);
    case "multiselect": return (v as string[]).map((x) => f.options?.find((o) => o.value === x)?.label ?? x).join(", ");
    case "ref": return refs[f.key]?.find((r) => r.id === v)?.label ?? "—";
    case "refs": return refs[f.key]?.filter((r) => (v as string[]).includes(r.id)).map((r) => r.label).join(", ") || <span className="text-muted">—</span>;
    case "ranges": return formatRanges(v);
    case "time": return String(v).slice(0, 5);
    case "textarea": return <span className="line-clamp-2 max-w-md">{String(v)}</span>;
    default: return String(v);
  }
}

function EntityForm({ tr, entity, fields, refs, ret, row }: { tr: Tr; entity: string; fields: FieldDef[]; refs: Record<string, { id: string; label: string }[]>; ret: string; row?: Row }) {
  return (
    <form action={saveEntity} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <input type="hidden" name="_entity" value={entity} />
      <input type="hidden" name="_return" value={ret} />
      {row && <input type="hidden" name="_id" value={row.id} />}
      {fields.map((f) => {
        const v = row?.[f.key];
        const wide = f.type === "textarea" || f.type === "refs" ? "sm:col-span-2 lg:col-span-3" : "";
        const inner = <>
          <span className="label">{f.label}{f.required && " *"}</span>
          {input(f, v, refs, !row, tr)}
          {f.help && <span className="mt-1 block text-[11px] text-muted">{f.help}</span>}
        </>;
        // several checkboxes: a <label> around them would tick the first one on any click
        return f.type === "refs"
          ? <div key={f.key} role="group" aria-label={f.label} className={wide}>{inner}</div>
          : <label key={f.key} className={`block ${wide}`}>{inner}</label>;
      })}
      <div className="sm:col-span-2 lg:col-span-3">
        <SubmitButton className="btn-primary">{row ? <T>Guardar cambios</T> : <T>Agregar</T>}</SubmitButton>
      </div>
    </form>
  );
}

function input(f: FieldDef, v: unknown, refs: Record<string, { id: string; label: string }[]>, isNew: boolean, tr: Tr) {
  const name = f.key;
  switch (f.type) {
    case "textarea": return <textarea name={name} defaultValue={(v as string) ?? ""} rows={4} className="input" required={f.required} />;
    case "int": return <input name={name} type="number" step="1" defaultValue={v === null || v === undefined ? "" : String(v)} className="input" required={f.required} />;
    case "money": return <input name={name} inputMode="decimal" defaultValue={centsToInput(v as number)} className="input" placeholder={f.nullable ? "" : "0"} />;
    case "bool": return <input name={name} type="checkbox" defaultChecked={isNew ? f.key === "active" || f.key === "offered" : !!v} className="mt-1 size-4 accent-primary" />;
    case "time": return <input name={name} type="time" defaultValue={v ? String(v).slice(0, 5) : ""} className="input" />;
    case "color": return <ColorField name={name} defaultValue={(v as string) ?? ARTIST_SWATCHES[0]} />;
    case "select": return (
      <select name={name} defaultValue={(v as string) ?? (f.nullable ? "" : f.options?.[0]?.value)} className="input">
        {f.nullable && <option value="">—</option>}
        {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    );
    case "multiselect": return (
      <div className="flex flex-wrap gap-3 pt-1">
        {f.options?.map((o) => (
          <label key={o.value} className="flex items-center gap-1.5 text-sm">
            <input type="checkbox" name={name} value={o.value} defaultChecked={(v as string[] | undefined)?.includes(o.value)} className="accent-primary" />{o.label}
          </label>
        ))}
      </div>
    );
    case "ref": return (
      <select name={name} defaultValue={(v as string) ?? ""} className="input" required={f.required}>
        {(f.nullable || !f.required) && <option value="">—</option>}
        {refs[f.key]?.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    );
    case "refs": return (
      <div className="flex flex-wrap gap-x-4 gap-y-2 pt-1">
        {refs[f.key]?.map((o) => (
          <label key={o.id} className="flex items-center gap-1.5 text-sm">
            <input type="checkbox" name={name} value={o.id} defaultChecked={(v as string[] | undefined)?.includes(o.id)} className="accent-primary" />{o.label}
          </label>
        ))}
      </div>
    );
    case "ranges": return <input name={name} defaultValue={formatRanges(v)} className="input" placeholder="11-01:01-15, 03-15:05-31" />;
    case "tags": return <input name={name} defaultValue={((v as string[]) ?? []).join(", ")} className="input" placeholder={tr("novia, pagos")} />;
    default: return <input name={name} defaultValue={(v as string) ?? ""} className="input" required={f.required} />;
  }
}
