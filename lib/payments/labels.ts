/** Installment labels are stored in Spanish (staff app); clients see them in their language. */
import { messages, fmt } from "@/messages/public";
import type { Locale } from "../i18n";

export function installmentLabel(i: { kind: string; labelEs: string | null; ownerType?: string | null }, locale: Locale): string {
  const es = messages("es").pay;
  if (locale === "es") return i.labelEs || (i.kind === "deposit" ? es.kindDeposit : i.kind === "balance" ? es.kindBalance : es.payment);
  const m = messages(locale).pay;
  const label = i.labelEs?.trim() ?? "";
  if (label === es.kindAppointmentDeposit || (i.kind === "deposit" && i.ownerType === "appointment" && !label)) return m.kindAppointmentDeposit;
  if (label === es.kindDeposit || (!label && i.kind === "deposit")) return m.kindDeposit;
  if (label === es.kindBalance || (!label && i.kind === "balance")) return m.kindBalance;
  const n = /^Pago (\d+)$/.exec(label);
  if (n) return fmt(m.kindOther, { n: n[1] });
  return label || m.payment; // a custom label typed by staff is shown as written
}
