import { eq } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { staffUsers } from "@/db/schema";
import { InboxPane, InboxSubtitle, MineToggle, loadConversations, statusCounts } from "./list";
import { PageHeader, Flash } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { Icon } from "@/components/icons";
import { getSettings } from "@/lib/settings";

import { simulateInbound } from "./actions";
import { zernioConfigured } from "@/lib/inbox/zernio";
import { T } from "@/components/staff-lang";
import { getStaffI18n } from "@/lib/staff-locale";

export default async function InboxPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("inbox");
  const { tr } = await getStaffI18n();
  const sp = await searchParams;
  const { rows, s, staffList, counts } = await asStaff(staff.id, async (tx) => ({
    s: await getSettings(tx),
    staffList: await tx.select({ id: staffUsers.id, name: staffUsers.name }).from(staffUsers).where(eq(staffUsers.active, true)),
    rows: await loadConversations(tx, staff.id, sp),
    counts: await statusCounts(tx, staff.id, sp),
  }));
  return (
    <>
      <PageHeader title="Inbox" subtitle={<InboxSubtitle />} actions={<MineToggle sp={sp} />} />
      <div className="lg:-mx-8 lg:-mt-6 lg:-mb-8 lg:grid lg:h-[calc(100dvh-52px)] lg:grid-cols-[330px_minmax(0,1fr)]">
        <div className="lg:overflow-y-auto lg:border-r lg:border-line lg:bg-surface" data-testid="inbox-pane">
          <div className="lg:hidden"><Flash sp={sp} /></div>
          <InboxPane card sp={sp} rows={rows} counts={counts} tags={s["inbox.tags"]} threshold={s["inbox.reply_threshold_min"]} staffNames={Object.fromEntries(staffList.map((x) => [x.id, x.name]))} />
        </div>
        <div className="lg:overflow-y-auto lg:bg-surface">
          <div className="max-lg:hidden lg:px-8 lg:pt-6"><Flash sp={sp} /></div>
          <div className="flex flex-col items-center gap-2 px-6 py-16 text-center text-muted max-lg:hidden">
            <span className="text-muted/60"><Icon name="inbox" size={40} stroke={1.4} /></span>
            <p className="text-[15px] font-semibold text-ink"><T>Elige una conversación</T></p>
            <p className="max-w-xs text-[13px]"><T>Las que esperan más tiempo están arriba. Nada se envía solo: los borradores de la IA esperan a que los revises.</T></p>
          </div>
          {can(staff, "inbox.reply") && (!zernioConfigured() || process.env.NODE_ENV !== "production") && (
            <details className="card mx-auto mt-6 max-w-2xl p-4 lg:mt-0">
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
        </div>
      </div>
    </>
  );
}
