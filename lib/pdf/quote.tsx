import "server-only";
import path from "node:path";
import { Document, Page, Text, View, Image, StyleSheet, Font, renderToBuffer } from "@react-pdf/renderer";
import { lineCounts, quoteTotals } from "../pricing/quote";
import { quoteSections } from "../pricing/sections";
import { depositAmount, type DepositRule } from "../payments/schedule";
import { fmtFor } from "../format";
import { messages, fmt } from "@/messages/public";
import type { Locale } from "../i18n";
import type { LineKind } from "@/db/schema";

type Line = { kind: LineKind; labelEs: string; description?: string | null; qty: number; unitCents: number; optional: boolean; selected: boolean };
export type QuotePdfData = {
  studio: string; whatsapp: string; instagram: string;
  reference: string; quoteDate: Date | string; version: number; statusLabel: string | null;
  client: string; phone: string | null; venue: string | null; city: string | null; weddingDate: string; artists: string;
  currency: string; lines: Line[]; deposit: DepositRule; balanceMonths: number;
  validUntil: string | null; notes: string | null; terms: string | null;
  locale: Locale;
};

// Layout from the studio's quote design (816×1056 px letter page = 612×792 pt, so px × 0.75).
const C = { ink: "#211d1d", rose: "#996962", brown: "#64513d", rule: "#eae8e2", underline: "#c5bfaf" };
const ASSETS = path.join(process.cwd(), "lib/pdf/assets");
const asset = (f: string) => path.join(ASSETS, f);

Font.register({
  family: "Poppins",
  fonts: [
    { src: asset("Poppins-Light.ttf"), fontWeight: 300 },
    { src: asset("Poppins-Regular.ttf"), fontWeight: 400 },
    { src: asset("Poppins-Medium.ttf"), fontWeight: 500 },
  ],
});
Font.register({
  family: "Cormorant Garamond",
  fonts: [
    { src: asset("CormorantGaramond-Light.ttf"), fontWeight: 300 },
    { src: asset("CormorantGaramond-Regular.ttf"), fontWeight: 400 },
  ],
});
// names, places and amounts must never be split with a hyphen
Font.registerHyphenationCallback((word) => [word]);

const s = StyleSheet.create({
  page: { paddingTop: 48, paddingHorizontal: 60, paddingBottom: 60, fontFamily: "Poppins", fontWeight: 300, fontSize: 9, lineHeight: 1.6, color: C.ink },
  logoRow: { alignItems: "center" },
  logo: { width: 112.5, height: 50.25 },
  head: { marginTop: 36, flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", paddingBottom: 10.5, borderBottomWidth: 0.75, borderBottomColor: C.rose },
  title: { fontFamily: "Cormorant Garamond", fontWeight: 300, fontSize: 30, lineHeight: 1, color: C.rose },
  ref: { fontSize: 8.25, color: C.brown, textAlign: "right" },
  info: { marginTop: 21, flexDirection: "row", gap: 36 },
  infoCol: { flex: 1, gap: 4.5 },
  infoRow: { flexDirection: "row" },
  infoLabel: { width: 51, color: C.brown },
  infoValue: { flex: 1 },
  servicesHead: { marginTop: 36, flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between" },
  h2: { fontFamily: "Cormorant Garamond", fontWeight: 400, fontSize: 18, lineHeight: 1.1 },
  artists: { flexDirection: "row", color: C.brown },
  artistsValue: { minWidth: 150, borderBottomWidth: 0.75, borderBottomColor: C.underline, color: C.ink, paddingLeft: 2 },
  lines: { marginTop: 15 },
  line: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 18, paddingBottom: 10.5, marginBottom: 12, borderBottomWidth: 0.75, borderBottomColor: C.rule },
  lineLast: { borderBottomWidth: 0, marginBottom: 0, paddingBottom: 0 },
  lineName: { fontWeight: 500 },
  muted: { color: C.brown },
  struck: { color: C.underline },
  amount: { textAlign: "right" },
  section: { marginBottom: 15 },
  sectionHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", paddingBottom: 6, marginBottom: 9, borderBottomWidth: 0.75, borderBottomColor: C.rose },
  sectionTitle: { fontSize: 7.5, fontWeight: 500, letterSpacing: 1.5, color: C.brown },
  sectionTotal: { fontWeight: 500 },
  subLine: { paddingLeft: 12 },
  description: { marginTop: 2, fontSize: 7.5, lineHeight: 1.45, color: C.brown },
  totals: { marginTop: 21, paddingTop: 12, borderTopWidth: 0.75, borderTopColor: C.rose, alignItems: "flex-end", gap: 4.5 },
  totalRow: { flexDirection: "row", alignItems: "flex-end", gap: 24 },
  totalLabel: { fontSize: 7.5, fontWeight: 500, letterSpacing: 1.5, color: C.brown, paddingBottom: 1 },
  totalValue: { fontFamily: "Cormorant Garamond", fontWeight: 400, fontSize: 22.5, lineHeight: 1, color: C.rose },
  schedule: { flexDirection: "row", gap: 24, fontSize: 8.25, color: C.brown },
  notes: { marginTop: 21 },
  spacer: { flexGrow: 1, minHeight: 21 },
  terms: { gap: 4.5, fontSize: 7.5, lineHeight: 1.55, color: C.brown },
  footer: { position: "absolute", bottom: 30, left: 60, right: 60, textAlign: "center", fontSize: 6.75, fontWeight: 500, letterSpacing: 0.95, color: C.rose },
});

/** Always two decimals, and a real minus sign for discounts: −$1,500.00 */
function amount(cents: number, currency: string) {
  const v = new Intl.NumberFormat("es-MX", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(cents) / 100);
  return cents < 0 ? `−${v}` : v;
}

function phone(e164: string | null) {
  if (!e164) return null;
  const m = /^\+52(\d{2})(\d{4})(\d{4})$/.exec(e164);
  return m ? `+52 ${m[1]} ${m[2]} ${m[3]}` : e164;
}

function QuoteDoc({ d }: { d: QuotePdfData }) {
  const { pdf: m, sections: titles } = messages(d.locale);
  const t = quoteTotals(d.lines);
  const deposit = depositAmount(t.totalCents, d.deposit);
  const pct = (cents: number) => (d.deposit.type === "percent" && t.totalCents > 0 ? ` ${Math.round((cents * 100) / t.totalCents)}%` : "");
  const sections = quoteSections(d.lines);
  const lineAmount = (l: Line) => {
    const cents = l.qty * l.unitCents;
    return amount(l.kind === "discount" ? -Math.abs(cents) : cents, d.currency);
  };
  const detail = (l: Line) => (l.qty > 1 ? `${l.qty} × ${amount(Math.abs(l.unitCents), d.currency)}` : null);
  const info = (label: string, value: string | null) => (
    <View style={s.infoRow}><Text style={s.infoLabel}>{label}</Text><Text style={s.infoValue}>{value || m.tbd}</Text></View>
  );
  const ref = [d.reference, `v${d.version}`, fmtFor(d.quoteDate, "short", d.locale), d.statusLabel].filter(Boolean).join(" · ");
  const ig = d.instagram.replace(/^@/, "");
  return (
    <Document title={fmt(m.docTitle, { client: d.client })} author={d.studio} language={d.locale}>
      <Page size="LETTER" style={s.page}>
        {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf's Image has no alt; the document title names the studio */}
        <View style={s.logoRow}><Image src={asset("logo.png")} style={s.logo} /></View>

        <View style={s.head}>
          <Text style={s.title}>{m.title}</Text>
          <Text style={s.ref}>{ref}</Text>
        </View>

        <View style={s.info}>
          <View style={s.infoCol}>
            {info(m.bride, d.client)}
            {d.phone && info(m.phone, phone(d.phone))}
          </View>
          <View style={s.infoCol}>
            {info(m.venue, d.venue)}
            {info(m.city, d.city)}
            {info(m.date, fmtFor(d.weddingDate, "short", d.locale))}
          </View>
        </View>

        <View style={s.servicesHead}>
          <Text style={s.h2}>{m.services}</Text>
          <View style={s.artists}><Text>{m.artists}: </Text><Text style={s.artistsValue}>{d.artists}</Text></View>
        </View>

        <View style={s.lines}>
          {sections.map((sec) => (
            <View key={sec.section} style={s.section}>
              {sec.section !== "discounts" && (
                <View style={s.sectionHead} wrap={false} minPresenceAhead={36}>
                  <Text style={s.sectionTitle}>{titles[sec.section].toUpperCase()}</Text>
                  <Text style={s.sectionTotal}>{amount(sec.subtotalCents, d.currency)}</Text>
                </View>
              )}
              {sec.lines.map((l, i) => (
                <View key={i} style={[s.line, sec.section !== "discounts" ? s.subLine : {}, i === sec.lines.length - 1 ? s.lineLast : {}]} wrap={false}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.lineName}>{l.labelEs}</Text>
                    {l.description ? <Text style={s.description}>{l.description}</Text> : null}
                    {(detail(l) || l.optional) && <Text style={s.muted}>{[detail(l), l.optional ? `${m.optional} · ${lineCounts(l) ? m.included : m.notIncluded}` : null].filter(Boolean).join(" · ")}</Text>}
                  </View>
                  <Text style={[s.amount, lineCounts(l) ? {} : s.struck]}>{lineAmount(l)}</Text>
                </View>
              ))}
            </View>
          ))}
        </View>

        <View style={s.totals} wrap={false}>
          <View style={s.totalRow}>
            <Text style={s.totalLabel}>{m.total}</Text>
            <Text style={s.totalValue}>{amount(t.totalCents, d.currency)}</Text>
          </View>
          {deposit > 0 && (
            <View style={s.schedule}>
              <Text>{m.deposit}{pct(deposit)} · {amount(deposit, d.currency)}</Text>
              {t.totalCents - deposit > 0 && <Text>{m.balance}{pct(t.totalCents - deposit)} · {amount(t.totalCents - deposit, d.currency)}</Text>}
            </View>
          )}
        </View>

        {d.notes ? <Text style={s.notes}>{d.notes}</Text> : null}

        <View style={s.spacer} />

        <View style={s.terms} wrap={false}>
          <Text>{[d.validUntil ? fmt(m.validUntil, { date: fmtFor(d.validUntil, "short", d.locale) }) : null, fmt(m.balanceDue, { months: d.balanceMonths })].filter(Boolean).join(" ")}</Text>
          {d.terms ? <Text>{d.terms}</Text> : null}
        </View>

        <Text style={s.footer} fixed>{[phone(d.whatsapp), ig ? `@${ig.toUpperCase()}` : null, m.tagline].filter(Boolean).join(" · ")}</Text>
      </Page>
    </Document>
  );
}

export function renderQuotePdf(d: QuotePdfData): Promise<Buffer> {
  return renderToBuffer(<QuoteDoc d={d} />);
}
