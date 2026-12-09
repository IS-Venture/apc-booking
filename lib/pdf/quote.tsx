import "server-only";
import { Document, Page, Text, View, StyleSheet, renderToBuffer } from "@react-pdf/renderer";
import { lineCounts, quoteTotals } from "../pricing/quote";
import { fmtFor, money } from "../format";
import { messages, fmt } from "@/messages/public";
import type { Locale } from "../i18n";

import type { LineKind } from "@/db/schema";
type Line = { kind: LineKind; labelEs: string; qty: number; unitCents: number; optional: boolean; selected: boolean };
export type QuotePdfData = {
  studio: string; legal: string; address: string; whatsapp: string; primary: string;
  client: string; weddingDate: string; option: string; destination: string | null; version: number; currency: string;
  validUntil: string | null; notes: string | null; terms: string | null; lines: Line[]; statusLabel: string;
  locale: Locale;
};

const s = StyleSheet.create({
  page: { padding: 48, fontSize: 10, fontFamily: "Helvetica", color: "#1f1a17" },
  brand: { fontSize: 20, fontFamily: "Times-Roman", letterSpacing: 2, marginBottom: 4 },
  muted: { color: "#7a6f66" },
  h1: { fontSize: 16, fontFamily: "Times-Roman", marginTop: 18, marginBottom: 2 },
  row: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 6, borderBottomWidth: 0.5, borderBottomColor: "#e3dbcf" },
  section: { marginTop: 10, fontSize: 9, color: "#7a6f66", textTransform: "uppercase", letterSpacing: 1 },
  total: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 10, fontSize: 13, fontFamily: "Helvetica-Bold" },
  small: { fontSize: 8.5, color: "#7a6f66", marginTop: 6, lineHeight: 1.4 },
});

function QuoteDoc({ d }: { d: QuotePdfData }) {
  const t = quoteTotals(d.lines);
  const required = d.lines.filter((l) => !l.optional);
  const optional = d.lines.filter((l) => l.optional);
  const m = messages(d.locale).pdf;
  const amount = (l: Line) => `${l.kind === "discount" ? "−" : ""}${money(Math.abs(l.qty * l.unitCents), d.currency)}`;
  return (
    <Document title={fmt(m.docTitle, { client: d.client })} author={d.studio} language={d.locale}>
      <Page size="LETTER" style={s.page}>
        <Text style={[s.brand, { color: d.primary }]}>{d.studio}</Text>
        <Text style={s.muted}>{d.address} · WhatsApp {d.whatsapp}</Text>
        <Text style={s.h1}>{fmt(m.for, { client: d.client })}</Text>
        <Text>{fmtFor(d.weddingDate, "long", d.locale)} · {d.option}{d.destination ? ` · ${d.destination}` : ""}</Text>
        <Text style={s.muted}>{fmt(m.version, { n: d.version })} · {d.statusLabel}{d.validUntil ? ` · ${fmt(m.validUntil, { date: fmtFor(d.validUntil, "short", d.locale) })}` : ""}</Text>
        <View style={{ marginTop: 16 }}>
          {required.map((l, i) => (
            <View key={i} style={s.row}><Text>{l.labelEs}{l.qty > 1 ? ` × ${l.qty}` : ""}</Text><Text>{amount(l)}</Text></View>
          ))}
          {optional.length > 0 && <Text style={s.section}>{m.optional}</Text>}
          {optional.map((l, i) => (
            <View key={`o${i}`} style={s.row}><Text>{lineCounts(l) ? "✓ " : "○ "}{l.labelEs}{l.qty > 1 ? ` × ${l.qty}` : ""}</Text><Text style={lineCounts(l) ? {} : s.muted}>{amount(l)}</Text></View>
          ))}
          <View style={s.total}><Text>{m.total}</Text><Text>{money(t.totalCents, d.currency)}</Text></View>
        </View>
        {d.notes ? <Text style={{ marginTop: 8, lineHeight: 1.4 }}>{d.notes}</Text> : null}
        {d.terms ? <Text style={s.small}>{d.terms}</Text> : null}
        <Text style={[s.small, { marginTop: 24 }]}>{d.legal || d.studio}</Text>
      </Page>
    </Document>
  );
}

export function renderQuotePdf(d: QuotePdfData): Promise<Buffer> {
  return renderToBuffer(<QuoteDoc d={d} />);
}
