import Link from "next/link";
import { eq } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { staffUsers } from "@/db/schema";
import { ConversationRows, STATUSES, filterQuery, inboxFilter, loadConversations } from "./list";
import { PageHeader, Flash, Badge, Empty, Tabs, clsx } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { getSettings } from "@/lib/settings";

import { simulateInbound } from "./actions";
import { zernioConfigured } from "@/lib/inbox/zernio";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";

export default async function InboxPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("inbox");
  const { tr, fdt, dur } = await getStaffI18n();
  const sp = await searchParams;
  const { status } = inboxFilter(sp);
  const { rows, s, staffList } = await asStaff(staff.id, async (tx) => ({
    s: await getSettings(tx),
    staffList: await tx.select({ id: staffUsers.id, name: staffUsers.name }).from(staffUsers).where(eq(staffUsers.active, true)),
    rows: await loadConversations(tx, staff.id, sp),
  }));
  const threshold = s["inbox.reply_threshold_min"];
  const q = (patch: Record<string, string | undefined>) => {
    const all: Record<string, string | undefined> = { ...sp, ok: undefined, error: undefined, ...patch };
    return "/inbox?" + new URLSearchParams(Object.entries(all).filter((e): e is [string, string] => !!e[1])).toString();
  };
  return (
    <>
      <PageHeader title="Inbox" subtitle={<><T>Instagram y WhatsApp en un solo lugar. Las más antiguas primero.</T> {!zernioConfigured() && <Badge tone="warn"><T>Modo prueba: Zernio sin conectar</T></Badge>}</>} />
      <Flash sp={sp} />
      <Tabs active={status} items={STATUSES.map((k) => ({ key: k, href: q({ status: k }), label: k === "all" ? "Todas" : k === "needs_reply" ? "Por responder" : k === "waiting_client" ? "Esperando clienta" : "Cerradas" }))} />
      <div className="mb-3 flex flex-wrap gap-2 text-sm">
        <Link className={clsx("btn btn-sm", !sp.channel && "btn-primary")} href={q({ channel: undefined })}><T>Todos</T></Link>
        <Link className={clsx("btn btn-sm", sp.channel === "whatsapp" && "btn-primary")} href={q({ channel: "whatsapp" })}>WhatsApp</Link>
        <Link className={clsx("btn btn-sm", sp.channel === "instagram" && "btn-primary")} href={q({ channel: "instagram" })}>Instagram</Link>
        <Link className={clsx("btn btn-sm", sp.mine && "btn-primary")} href={q({ mine: sp.mine ? undefined : "1" })}><T>Mías y sin asignar</T></Link>
        {s["inbox.tags"].map((tg) => <Link key={tg} className={clsx("btn btn-sm", sp.tag === tg && "btn-primary")} href={q({ tag: sp.tag === tg ? undefined : tg })}>#{tg}</Link>)}
      </div>
      {rows.length ? (
        <ConversationRows rows={rows} threshold={threshold} query={filterQuery(sp)} staffNames={Object.fromEntries(staffList.map((x) => [x.id, x.name]))} dur={dur} fdt={(x) => fdt(x)} />
      ) : <Empty>{status === "needs_reply" ? <T>¡Todo respondido! 🎉</T> : <T>Sin conversaciones.</T>}</Empty>}
      {can(staff, "inbox.reply") && (!zernioConfigured() || process.env.NODE_ENV !== "production") && (
        <details className="card mt-6 p-4">
          <summary className="cursor-pointer text-sm font-medium"><T>Simular un mensaje entrante (pruebas)</T></summary>
          <form action={simulateInbound} className="mt-3 grid gap-2 sm:grid-cols-4">
            <select name="channel" className="input"><option value="whatsapp">WhatsApp</option><option value="instagram">Instagram</option></select>
            <input name="from" placeholder={tr("+523312345678 o usuario IG")} className="input" />
            <input name="name" placeholder={tr("Nombre")} className="input" />
            <input name="text" placeholder={tr("Hola, me caso el 14 de marzo de 2027…")} className="input sm:col-span-4" />
            <SubmitButton className="btn-primary sm:col-span-1"><T>Simular</T></SubmitButton>
          </form>
        </details>
      )}
    </>
  );
}
