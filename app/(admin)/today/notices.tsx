import Link from "next/link";
import { Badge, Empty } from "@/components/ui";
import { CopyButton, SubmitButton } from "@/components/client";
import { T } from "@/components/staff-lang";
import { igLink, waLink } from "@/lib/messaging/rules";
import type { pendingNotices } from "@/lib/notifications/notices";
import { noticeDismiss, noticeSent, sendNotice } from "./actions";

type Notice = Awaited<ReturnType<typeof pendingNotices>>[number];

/**
 * Client notices that could not go out automatically (no email, and the 24-hour chat window
 * is closed). Staff open WhatsApp with the text filled in, or copy it into Instagram, then mark it sent.
 */
export function NoticeList({ items, canSend, ret, showClient = true, fdt, tr }: {
  items: Notice[]; canSend: boolean; ret: string; showClient?: boolean;
  fdt: (d: Date) => string; tr: (t: string) => string;
}) {
  if (!items.length) return <Empty><T>Nada por enviar.</T></Empty>;
  return (
    <ul className="divide-y divide-line">
      {items.map(({ n, client, conv, title, canSendNow }) => {
        const handle = client.instagramHandle ?? conv?.participantUsername ?? null;
        const hidden = <><input type="hidden" name="id" value={n.id} /><input type="hidden" name="ret" value={ret} /></>;
        return (
          <li key={n.id} className="space-y-2 py-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              {n.channel && <Badge tone={n.channel === "whatsapp" ? "ok" : "accent"}>{n.channel === "whatsapp" ? <T>WA</T> : <T>IG</T>}</Badge>}
              <span className="flex-1 font-medium">
                {showClient && <><Link className="link" href={conv ? `/inbox/${conv.id}` : `/clients/${client.id}`}>{client.fullName}</Link> · </>}
                {tr(title)}
              </span>
              <span className="text-xs text-muted">{fdt(n.createdAt)}</span>
            </div>
            <p className="line-clamp-3 whitespace-pre-wrap text-muted">{n.body}</p>
            {n.error && <p className="text-xs text-bad"><T>No salió por la app:</T> {n.error}</p>}
            {canSend && (
              <div className="flex flex-wrap gap-2">
                {canSendNow && <form action={sendNotice}>{hidden}<SubmitButton className="btn-sm btn-primary" pendingText="Enviando…"><T>Enviar ahora</T></SubmitButton></form>}
                {n.channel === "whatsapp" && client.phoneE164 && <a className="btn btn-sm" href={waLink(client.phoneE164, n.body)} target="_blank" rel="noopener"><T>Abrir WhatsApp con el texto</T></a>}
                {n.channel === "instagram" && handle && <CopyButton text={n.body} label="Copiar y abrir Instagram" openUrl={igLink(handle)} className="btn-sm" />}
                {!n.channel && <CopyButton text={n.body} label="Copiar texto" className="btn-sm" />}
                <form action={noticeSent}>{hidden}<SubmitButton className="btn-sm"><T>Ya lo envié</T></SubmitButton></form>
                <form action={noticeDismiss}>{hidden}<SubmitButton className="btn-sm btn-ghost"><T>Descartar</T></SubmitButton></form>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
