import 'server-only';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Document, Image, Page, StyleSheet, Text, View, renderToBuffer } from '@react-pdf/renderer';
import type { ReactNode } from 'react';
import { format, money } from '@/platform/money';
import type { BillToSnapshot, SellerSnapshot } from '../domain/documents';

/**
 * Mise en page commune des reçus, factures et avoirs (direction « Atelier de précision » :
 * bleu nuit, bleu de marque, filet jaune). Polices standard PDF : seuls les caractères
 * Latin-1 sont garantis, d'où `pdfText`.
 */
const C = { navy: '#04183f', blue: '#0646b8', yellow: '#ffd21c', steel100: '#eef1f5', steel300: '#c5cdd9', steel500: '#5f6b7e', steel900: '#0e1726' };

const s = StyleSheet.create({
  page: { paddingTop: 36, paddingBottom: 56, paddingHorizontal: 40, fontFamily: 'Helvetica', fontSize: 9.5, color: C.steel900 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  logo: { width: 120, height: 60, objectFit: 'contain' },
  titleBox: { alignItems: 'flex-end' },
  title: { fontFamily: 'Helvetica-Bold', fontSize: 20, color: C.navy, textTransform: 'uppercase', letterSpacing: 1 },
  number: { fontFamily: 'Courier-Bold', fontSize: 11, color: C.blue, marginTop: 4 },
  muted: { color: C.steel500 },
  rule: { height: 3, backgroundColor: C.yellow, marginVertical: 14 },
  parties: { flexDirection: 'row', gap: 16, marginBottom: 16 },
  party: { flex: 1, padding: 10, backgroundColor: C.steel100 },
  partyLabel: { fontFamily: 'Helvetica-Bold', fontSize: 7.5, color: C.steel500, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 4 },
  bold: { fontFamily: 'Helvetica-Bold' },
  table: { borderTopWidth: 1, borderColor: C.steel300 },
  th: { flexDirection: 'row', backgroundColor: C.navy, color: '#ffffff', fontFamily: 'Helvetica-Bold', fontSize: 8, paddingVertical: 5, paddingHorizontal: 6, textTransform: 'uppercase' },
  tr: { flexDirection: 'row', paddingVertical: 5, paddingHorizontal: 6, borderBottomWidth: 0.5, borderColor: C.steel300 },
  totals: { marginTop: 10, marginLeft: 'auto', width: 230 },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 },
  grandTotal: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, paddingHorizontal: 8, marginTop: 4, backgroundColor: C.navy, color: '#ffffff', fontFamily: 'Helvetica-Bold', fontSize: 11 },
  note: { marginTop: 18, fontSize: 8.5, color: C.steel500, lineHeight: 1.4 },
  footer: { position: 'absolute', bottom: 24, left: 40, right: 40, flexDirection: 'row', justifyContent: 'space-between', fontSize: 7.5, color: C.steel500, borderTopWidth: 0.5, borderColor: C.steel300, paddingTop: 6 },
});

/** Logo lu une fois ; passé en mémoire (un chemin Windows n'est pas reconnu par react-pdf). */
let logo: { data: Buffer; format: 'png' } | null | undefined;
function brandLogo() {
  if (logo === undefined) {
    try {
      logo = { data: readFileSync(path.join(process.cwd(), 'public', 'brand', 'logo-rsa-document.png')), format: 'png' };
    } catch {
      logo = null; // Document sans logo plutôt qu'en erreur.
    }
  }
  return logo;
}

/** Remplace les caractères absents des polices standard (espaces fines, signe moins typographique). */
export const pdfText = (value: string) => value.replace(/[  ]/g, ' ').replace(/−/g, '-');
const fcfa = (amount: bigint) => pdfText(format(money(amount)));
const dateFmt = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Africa/Libreville' });
const dateTimeFmt = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Africa/Libreville' });

function Seller({ seller }: { seller: SellerSnapshot }) {
  return (
    <View style={s.party}>
      <Text style={s.partyLabel}>Émis par</Text>
      <Text style={s.bold}>{seller.legalName}</Text>
      {seller.address && <Text>{seller.address}</Text>}
      {(seller.phone || seller.email) && <Text>{[seller.phone, seller.email].filter(Boolean).join(' · ')}</Text>}
      {seller.taxId && <Text>NIF : {seller.taxId}</Text>}
      {seller.tradeRegister && <Text>RCCM : {seller.tradeRegister}</Text>}
    </View>
  );
}

function BillTo({ billTo, label = 'Client' }: { billTo: BillToSnapshot; label?: string }) {
  return (
    <View style={s.party}>
      <Text style={s.partyLabel}>{label}</Text>
      <Text style={s.bold}>{billTo.companyName ?? billTo.name}</Text>
      {billTo.companyName && <Text>À l’attention de {billTo.name}</Text>}
      {billTo.address && <Text>{billTo.address}</Text>}
      {(billTo.phone || billTo.email) && <Text>{[billTo.phone, billTo.email].filter(Boolean).join(' · ')}</Text>}
      {billTo.taxId && <Text>NIF : {billTo.taxId}</Text>}
      {billTo.tradeRegister && <Text>RCCM : {billTo.tradeRegister}</Text>}
    </View>
  );
}

function Shell({ title, number, issuedAt, seller, children, footer, issuedLabel = 'Émis le' }: { title: string; number: string; issuedAt: Date; seller: SellerSnapshot; children: ReactNode; footer?: string; issuedLabel?: string }) {
  return (
    <Document title={`${title} ${number}`} author={seller.legalName} language="fr">
      <Page size="A4" style={s.page}>
        <View style={s.header}>
          {/* eslint-disable-next-line jsx-a11y/alt-text -- composant PDF (react-pdf), sans attribut alt */}
          {brandLogo() ? <Image style={s.logo} src={brandLogo()!} /> : <Text style={s.title}>Rapide Services Auto</Text>}
          <View style={s.titleBox}>
            <Text style={s.title}>{title}</Text>
            <Text style={s.number}>{number}</Text>
            <Text style={s.muted}>{issuedLabel} {dateTimeFmt.format(issuedAt)}</Text>
          </View>
        </View>
        <View style={s.rule} />
        {children}
        <View style={s.footer} fixed>
          <Text>{pdfText(footer ?? seller.legalName)}</Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} / ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}

const Row = ({ label, value, bold }: { label: string; value: string; bold?: boolean }) => (
  <View style={s.totalRow}><Text style={bold ? s.bold : undefined}>{label}</Text><Text style={bold ? s.bold : undefined}>{value}</Text></View>
);

const taxLine = (rateBps: number | null, tax: bigint) =>
  rateBps ? <Row label={`Dont taxe incluse (${(rateBps / 100).toLocaleString('fr-FR')} %)`} value={fcfa(tax)} /> : null;

/* ---------- Reçu ---------- */

export interface ReceiptPdfData {
  number: string; issuedAt: Date; amount: bigint;
  snapshot: { seller: SellerSnapshot; payerName: string; orderNumber: string | null; methodLabel: string; providerReference: string | null; paymentReference: string };
}

export function renderReceiptPdf(r: ReceiptPdfData): Promise<Buffer> {
  const { seller } = r.snapshot;
  return renderToBuffer(
    <Shell title="Reçu de paiement" number={r.number} issuedAt={r.issuedAt} seller={seller} footer={`${seller.legalName} · Ce reçu atteste un paiement ; il ne vaut pas facture.`}>
      <View style={s.parties}>
        <Seller seller={seller} />
        <View style={s.party}>
          <Text style={s.partyLabel}>Reçu de</Text>
          <Text style={s.bold}>{r.snapshot.payerName}</Text>
          {r.snapshot.orderNumber && <Text>Commande {r.snapshot.orderNumber}</Text>}
        </View>
      </View>
      <View style={s.table}>
        <View style={s.th}><Text style={{ flex: 2 }}>Paiement</Text><Text style={{ flex: 2 }}>Moyen</Text><Text style={{ flex: 1, textAlign: 'right' }}>Montant</Text></View>
        <View style={s.tr}>
          <Text style={{ flex: 2 }}>{r.snapshot.paymentReference}{r.snapshot.providerReference ? `\nRéf. opérateur : ${r.snapshot.providerReference}` : ''}</Text>
          <Text style={{ flex: 2 }}>{r.snapshot.methodLabel}</Text>
          <Text style={{ flex: 1, textAlign: 'right' }}>{fcfa(r.amount)}</Text>
        </View>
      </View>
      <View style={s.totals}><View style={s.grandTotal}><Text>Montant reçu</Text><Text>{fcfa(r.amount)}</Text></View></View>
      <Text style={s.note}>Paiement reçu le {dateFmt.format(r.issuedAt)}. Merci de votre confiance.</Text>
    </Shell>,
  );
}

/* ---------- Facture ---------- */

export interface InvoicePdfData {
  number: string; issuedAt: Date; reference: string | null; seller: SellerSnapshot; billTo: BillToSnapshot;
  subtotal: bigint; discountTotal: bigint; shippingTotal: bigint; grandTotal: bigint; taxRateBps: number | null; taxTotal: bigint; legalMentions: string | null;
  lines: { description: string; sku: string | null; quantity: string; unitPrice: bigint; lineTotal: bigint }[];
  credited: bigint;
}

const qty = (q: string) => Number(q).toLocaleString('fr-FR', { maximumFractionDigits: 2 });

export function renderInvoicePdf(inv: InvoicePdfData): Promise<Buffer> {
  return renderToBuffer(
    <Shell title="Facture" number={inv.number} issuedAt={inv.issuedAt} seller={inv.seller}>
      <View style={s.parties}><Seller seller={inv.seller} /><BillTo billTo={inv.billTo} /></View>
      {inv.reference && <Text style={{ marginBottom: 8 }}>Référence : <Text style={s.bold}>{inv.reference}</Text></Text>}
      <View style={s.table}>
        <View style={s.th}>
          <Text style={{ flex: 4 }}>Désignation</Text><Text style={{ flex: 1, textAlign: 'right' }}>Qté</Text>
          <Text style={{ flex: 1.5, textAlign: 'right' }}>Prix unitaire TTC</Text><Text style={{ flex: 1.5, textAlign: 'right' }}>Total TTC</Text>
        </View>
        {inv.lines.map((l, i) => (
          <View key={i} style={s.tr} wrap={false}>
            <Text style={{ flex: 4 }}>{pdfText(l.description)}{l.sku ? <Text style={s.muted}>{`\nRéf. ${l.sku}`}</Text> : null}</Text>
            <Text style={{ flex: 1, textAlign: 'right' }}>{qty(l.quantity)}</Text>
            <Text style={{ flex: 1.5, textAlign: 'right' }}>{fcfa(l.unitPrice)}</Text>
            <Text style={{ flex: 1.5, textAlign: 'right' }}>{fcfa(l.lineTotal)}</Text>
          </View>
        ))}
      </View>
      <View style={s.totals}>
        <Row label="Sous-total" value={fcfa(inv.subtotal)} />
        {inv.discountTotal > 0n && <Row label="Remise" value={`-${fcfa(inv.discountTotal)}`} />}
        {inv.shippingTotal > 0n && <Row label="Livraison" value={fcfa(inv.shippingTotal)} />}
        <View style={s.grandTotal}><Text>Total TTC</Text><Text>{fcfa(inv.grandTotal)}</Text></View>
        {taxLine(inv.taxRateBps, inv.taxTotal)}
        {inv.credited > 0n && <Row label="Avoirs émis" value={`-${fcfa(inv.credited)}`} />}
      </View>
      {inv.legalMentions && <Text style={s.note}>{pdfText(inv.legalMentions)}</Text>}
    </Shell>,
  );
}

/* ---------- Avoir ---------- */

export interface CreditNotePdfData {
  number: string; issuedAt: Date; reason: string; amount: bigint; taxTotal: bigint;
  invoice: { number: string; issuedAt: Date; seller: SellerSnapshot; billTo: BillToSnapshot; taxRateBps: number | null; legalMentions: string | null };
}

export function renderCreditNotePdf(n: CreditNotePdfData): Promise<Buffer> {
  return renderToBuffer(
    <Shell title="Avoir" number={n.number} issuedAt={n.issuedAt} seller={n.invoice.seller}>
      <View style={s.parties}><Seller seller={n.invoice.seller} /><BillTo billTo={n.invoice.billTo} /></View>
      <Text style={{ marginBottom: 8 }}>Sur la facture <Text style={s.bold}>{n.invoice.number}</Text> du {dateFmt.format(n.invoice.issuedAt)}</Text>
      <View style={s.table}>
        <View style={s.th}><Text style={{ flex: 4 }}>Motif</Text><Text style={{ flex: 1.5, textAlign: 'right' }}>Montant TTC</Text></View>
        <View style={s.tr}><Text style={{ flex: 4 }}>{pdfText(n.reason)}</Text><Text style={{ flex: 1.5, textAlign: 'right' }}>-{fcfa(n.amount)}</Text></View>
      </View>
      <View style={s.totals}>
        <View style={s.grandTotal}><Text>Total de l’avoir</Text><Text>-{fcfa(n.amount)}</Text></View>
        {taxLine(n.invoice.taxRateBps, n.taxTotal)}
      </View>
      {n.invoice.legalMentions && <Text style={s.note}>{pdfText(n.invoice.legalMentions)}</Text>}
    </Shell>,
  );
}

/* ---------- Devis ---------- */

export interface QuotePdfData {
  number: string; revisionNumber: number; issuedAt: Date; validUntil: Date; draft: boolean; seller: SellerSnapshot;
  customer: { name: string; phone: string | null; email: string | null }; vehicle: string | null;
  lines: { typeLabel: string; description: string; quantity: string; unitPrice: bigint; lineTotal: bigint }[];
  subtotalLabor: bigint; subtotalParts: bigint; subtotalFees: bigint; discountTotal: bigint; grandTotal: bigint;
  taxRateBps: number | null; taxTotal: bigint; notesToCustomer: string | null;
}

export function renderQuotePdf(q: QuotePdfData): Promise<Buffer> {
  const number = q.revisionNumber > 1 ? `${q.number} · v${q.revisionNumber}` : q.number;
  return renderToBuffer(
    <Shell title={q.draft ? 'Devis (brouillon)' : 'Devis'} number={number} issuedAt={q.issuedAt} seller={q.seller} issuedLabel="Établi le"
      footer={`${q.seller.legalName} · Devis valable jusqu’au ${dateFmt.format(q.validUntil)}. Il ne vaut pas facture.`}>
      <View style={s.parties}>
        <Seller seller={q.seller} />
        <View style={s.party}>
          <Text style={s.partyLabel}>Client</Text>
          <Text style={s.bold}>{pdfText(q.customer.name)}</Text>
          {(q.customer.phone || q.customer.email) && <Text>{[q.customer.phone, q.customer.email].filter(Boolean).join(' · ')}</Text>}
          {q.vehicle && <Text>Véhicule : {pdfText(q.vehicle)}</Text>}
        </View>
      </View>
      <View style={s.table}>
        <View style={s.th}>
          <Text style={{ flex: 1.2 }}>Type</Text><Text style={{ flex: 4 }}>Désignation</Text><Text style={{ flex: 1, textAlign: 'right' }}>Qté</Text>
          <Text style={{ flex: 1.5, textAlign: 'right' }}>Prix unitaire TTC</Text><Text style={{ flex: 1.5, textAlign: 'right' }}>Total TTC</Text>
        </View>
        {q.lines.map((l, i) => (
          <View key={i} style={s.tr} wrap={false}>
            <Text style={[{ flex: 1.2 }, s.muted]}>{l.typeLabel}</Text>
            <Text style={{ flex: 4 }}>{pdfText(l.description)}</Text>
            <Text style={{ flex: 1, textAlign: 'right' }}>{qty(l.quantity)}</Text>
            <Text style={{ flex: 1.5, textAlign: 'right' }}>{fcfa(l.unitPrice)}</Text>
            <Text style={{ flex: 1.5, textAlign: 'right' }}>{l.lineTotal < 0n ? `-${fcfa(-l.lineTotal)}` : fcfa(l.lineTotal)}</Text>
          </View>
        ))}
      </View>
      <View style={s.totals}>
        {q.subtotalLabor > 0n && <Row label="Main-d’œuvre" value={fcfa(q.subtotalLabor)} />}
        {q.subtotalParts > 0n && <Row label="Pièces" value={fcfa(q.subtotalParts)} />}
        {q.subtotalFees > 0n && <Row label="Frais" value={fcfa(q.subtotalFees)} />}
        {q.discountTotal > 0n && <Row label="Remise" value={`-${fcfa(q.discountTotal)}`} />}
        <View style={s.grandTotal}><Text>Total TTC</Text><Text>{fcfa(q.grandTotal)}</Text></View>
        {taxLine(q.taxRateBps, q.taxTotal)}
      </View>
      {q.notesToCustomer && <Text style={s.note}>{pdfText(q.notesToCustomer)}</Text>}
      <Text style={s.note}>Devis valable jusqu’au {dateFmt.format(q.validUntil)}. Les travaux ne commencent qu’après votre accord. Toute pièce ou opération supplémentaire fera l’objet d’un nouveau devis.</Text>
    </Shell>,
  );
}
