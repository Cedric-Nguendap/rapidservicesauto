import 'server-only';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Document, Image, Page, StyleSheet, Text, View, renderToBuffer } from '@react-pdf/renderer';
import type { ReactNode } from 'react';
import { format, money } from '@/platform/money';
import type { BillToSnapshot, ReceiptSnapshot, SellerSnapshot } from '../domain/documents';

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

const rateText = (rateBps: number) => `${(rateBps / 100).toLocaleString('fr-FR')} %`;

/** TVA comprise dans un montant (avoir). */
const taxLine = (rateBps: number | null, tax: bigint) =>
  rateBps ? <Row label={`Dont TVA (${rateText(rateBps)})`} value={fcfa(tax)} /> : null;

interface TaxFields { grandTotal: bigint; taxRateBps: number | null; taxTotal: bigint; pricesIncludeTax: boolean }

/** En-têtes de prix : HT quand la TVA s'ajoute, TTC pour un document antérieur, sans mention sinon. */
const priceSuffix = (d: Pick<TaxFields, 'taxRateBps' | 'pricesIncludeTax'>) => (d.pricesIncludeTax ? ' TTC' : d.taxRateBps ? ' HT' : '');

/** Pied des totaux : Total HT, TVA et Total TTC ; « Total » seul sans TVA ; taxe extraite pour un document antérieur. */
function TaxTotals({ d }: { d: TaxFields }) {
  if (!d.taxRateBps) return <View style={s.grandTotal}><Text>Total</Text><Text>{fcfa(d.grandTotal)}</Text></View>;
  if (d.pricesIncludeTax) {
    return (
      <>
        <View style={s.grandTotal}><Text>Total TTC</Text><Text>{fcfa(d.grandTotal)}</Text></View>
        <Row label={`Dont taxe incluse (${rateText(d.taxRateBps)})`} value={fcfa(d.taxTotal)} />
      </>
    );
  }
  return (
    <>
      <Row label="Total HT" value={fcfa(d.grandTotal - d.taxTotal)} />
      <Row label={`TVA ${rateText(d.taxRateBps)}`} value={fcfa(d.taxTotal)} />
      <View style={s.grandTotal}><Text>Total TTC</Text><Text>{fcfa(d.grandTotal)}</Text></View>
    </>
  );
}

/* ---------- Reçu ---------- */

export interface ReceiptPdfData {
  number: string; issuedAt: Date; amount: bigint;
  snapshot: ReceiptSnapshot;
}

export function renderReceiptPdf(r: ReceiptPdfData): Promise<Buffer> {
  const { seller, balance } = r.snapshot;
  return renderToBuffer(
    <Shell title={balance && BigInt(balance.remaining) > 0n ? 'Reçu d’acompte' : 'Reçu de paiement'} number={r.number} issuedAt={r.issuedAt} seller={seller} footer={`${seller.legalName} · Ce reçu atteste un paiement ; il ne vaut pas facture.`}>
      <View style={s.parties}>
        <Seller seller={seller} />
        <View style={s.party}>
          <Text style={s.partyLabel}>Reçu de</Text>
          <Text style={s.bold}>{r.snapshot.payerName}</Text>
          {r.snapshot.orderNumber && <Text>Commande {r.snapshot.orderNumber}</Text>}
          {r.snapshot.invoiceNumber && <Text>Facture {r.snapshot.invoiceNumber}</Text>}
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
      <View style={s.totals}>
        {balance && <Row label={r.snapshot.invoiceNumber ? 'Montant de la facture' : 'Montant de la commande'} value={fcfa(BigInt(balance.total))} />}
        {balance && BigInt(balance.paidBefore) > 0n && <Row label="Déjà réglé" value={fcfa(BigInt(balance.paidBefore))} />}
        <View style={s.grandTotal}><Text>Montant reçu</Text><Text>{fcfa(r.amount)}</Text></View>
        {balance && <Row label="Reste à payer" value={fcfa(BigInt(balance.remaining))} bold />}
      </View>
      <Text style={s.note}>Paiement reçu le {dateFmt.format(r.issuedAt)}. Merci de votre confiance.</Text>
    </Shell>,
  );
}

/* ---------- Facture ---------- */

export interface InvoicePdfData {
  number: string; issuedAt: Date; reference: string | null; purchaseOrderNumber: string | null; seller: SellerSnapshot; billTo: BillToSnapshot;
  subtotal: bigint; discountTotal: bigint; shippingTotal: bigint; grandTotal: bigint; taxRateBps: number | null; taxTotal: bigint; pricesIncludeTax: boolean;
  legalMentions: string | null;
  lines: { description: string; sku: string | null; quantity: string; unitPrice: bigint; lineTotal: bigint }[];
  credited: bigint;
  /** Déjà réglé à la date d'impression (acomptes et paiements). */
  paid?: bigint;
}

const remainingOf = (inv: InvoicePdfData) => {
  const rest = inv.grandTotal - inv.credited - (inv.paid ?? 0n);
  return rest > 0n ? rest : 0n;
};

const qty = (q: string) => Number(q).toLocaleString('fr-FR', { maximumFractionDigits: 2 });

export function renderInvoicePdf(inv: InvoicePdfData): Promise<Buffer> {
  return renderToBuffer(
    <Shell title="Facture" number={inv.number} issuedAt={inv.issuedAt} seller={inv.seller}>
      <View style={s.parties}><Seller seller={inv.seller} /><BillTo billTo={inv.billTo} /></View>
      {inv.reference && <Text style={{ marginBottom: inv.purchaseOrderNumber ? 2 : 8 }}>Référence : <Text style={s.bold}>{inv.reference}</Text></Text>}
      {inv.purchaseOrderNumber && <Text style={{ marginBottom: 8 }}>Votre bon de commande : <Text style={s.bold}>{pdfText(inv.purchaseOrderNumber)}</Text></Text>}
      <View style={s.table}>
        <View style={s.th}>
          <Text style={{ flex: 4 }}>Désignation</Text><Text style={{ flex: 1, textAlign: 'right' }}>Qté</Text>
          <Text style={{ flex: 1.5, textAlign: 'right' }}>Prix unitaire{priceSuffix(inv)}</Text><Text style={{ flex: 1.5, textAlign: 'right' }}>Total{priceSuffix(inv)}</Text>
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
        <TaxTotals d={inv} />
        {inv.credited > 0n && <Row label="Avoirs émis" value={`-${fcfa(inv.credited)}`} />}
        {!!inv.paid && inv.paid > 0n && <Row label="Déjà réglé à ce jour" value={`-${fcfa(inv.paid)}`} />}
        {!!inv.paid && inv.paid > 0n && <Row label="Reste à payer" value={fcfa(remainingOf(inv))} bold />}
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
        <View style={s.th}><Text style={{ flex: 4 }}>Motif</Text><Text style={{ flex: 1.5, textAlign: 'right' }}>Montant{n.invoice.taxRateBps ? ' TTC' : ''}</Text></View>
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
  taxRateBps: number | null; taxTotal: bigint; pricesIncludeTax: boolean; notesToCustomer: string | null;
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
          <Text style={{ flex: 1.5, textAlign: 'right' }}>Prix unitaire{priceSuffix(q)}</Text><Text style={{ flex: 1.5, textAlign: 'right' }}>Total{priceSuffix(q)}</Text>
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
        <TaxTotals d={q} />
      </View>
      {q.notesToCustomer && <Text style={s.note}>{pdfText(q.notesToCustomer)}</Text>}
      <Text style={s.note}>Devis valable jusqu’au {dateFmt.format(q.validUntil)}. Les travaux ne commencent qu’après votre accord. Toute pièce ou opération supplémentaire fera l’objet d’un nouveau devis.</Text>
    </Shell>,
  );
}

/* ---------- Bon de commande fournisseur ---------- */

export interface PurchaseOrderPdfData {
  number: string; statusLabel: string; draft: boolean; issuedAt: Date; expectedAt: Date | null; buyer: SellerSnapshot;
  supplier: { name: string; contactName: string | null; phone: string | null; email: string | null; address: string | null; taxId: string | null; paymentTerms: string | null };
  lines: { sku: string; description: string; quantity: number; unitCost: bigint; lineTotal: bigint }[];
  total: bigint; notes: string | null; createdByName: string | null;
}

export function renderPurchaseOrderPdf(po: PurchaseOrderPdfData): Promise<Buffer> {
  const sp = po.supplier;
  return renderToBuffer(
    <Shell title={po.draft ? 'Bon de commande (brouillon)' : 'Bon de commande'} number={po.number} issuedAt={po.issuedAt} seller={po.buyer}
      issuedLabel={po.draft ? 'Préparé le' : 'Commandé le'} footer={`${po.buyer.legalName} · Bon de commande ${po.number}`}>
      <View style={s.parties}>
        <View style={s.party}>
          <Text style={s.partyLabel}>Acheteur</Text>
          <Text style={s.bold}>{pdfText(po.buyer.legalName)}</Text>
          {po.buyer.address && <Text>{pdfText(po.buyer.address)}</Text>}
          {(po.buyer.phone || po.buyer.email) && <Text>{[po.buyer.phone, po.buyer.email].filter(Boolean).join(' · ')}</Text>}
          {po.buyer.taxId && <Text>NIF : {po.buyer.taxId}</Text>}
          {po.createdByName && <Text>Contact : {pdfText(po.createdByName)}</Text>}
        </View>
        <View style={s.party}>
          <Text style={s.partyLabel}>Fournisseur</Text>
          <Text style={s.bold}>{pdfText(sp.name)}</Text>
          {sp.contactName && <Text>À l’attention de {pdfText(sp.contactName)}</Text>}
          {sp.address && <Text>{pdfText(sp.address)}</Text>}
          {(sp.phone || sp.email) && <Text>{[sp.phone, sp.email].filter(Boolean).join(' · ')}</Text>}
          {sp.taxId && <Text>NIF : {sp.taxId}</Text>}
        </View>
      </View>
      <View style={[s.parties, { marginTop: -6 }]}>
        <Text style={{ flex: 1 }}><Text style={s.bold}>Livraison souhaitée : </Text>{po.expectedAt ? dateFmt.format(po.expectedAt) : 'dès que possible'}</Text>
        <Text style={{ flex: 1 }}><Text style={s.bold}>Paiement : </Text>{pdfText(sp.paymentTerms ?? 'selon nos conditions habituelles')}</Text>
      </View>
      <View style={s.table}>
        <View style={s.th}>
          <Text style={{ flex: 1.6 }}>Référence</Text><Text style={{ flex: 4 }}>Désignation</Text><Text style={{ flex: 0.8, textAlign: 'right' }}>Qté</Text>
          <Text style={{ flex: 1.5, textAlign: 'right' }}>Prix unitaire</Text><Text style={{ flex: 1.5, textAlign: 'right' }}>Total</Text>
        </View>
        {po.lines.map((l, i) => (
          <View key={i} style={s.tr} wrap={false}>
            <Text style={[{ flex: 1.6, fontFamily: 'Courier' }]}>{pdfText(l.sku)}</Text>
            <Text style={{ flex: 4 }}>{pdfText(l.description)}</Text>
            <Text style={{ flex: 0.8, textAlign: 'right' }}>{l.quantity.toLocaleString('fr-FR').replace(/[  ]/g, ' ')}</Text>
            <Text style={{ flex: 1.5, textAlign: 'right' }}>{fcfa(l.unitCost)}</Text>
            <Text style={{ flex: 1.5, textAlign: 'right' }}>{fcfa(l.lineTotal)}</Text>
          </View>
        ))}
      </View>
      <View style={s.totals}>
        <Row label={`${po.lines.length} article${po.lines.length > 1 ? 's' : ''}`} value={`${po.lines.reduce((n, l) => n + l.quantity, 0)} unité(s)`} />
        <View style={s.grandTotal}><Text>Total du bon</Text><Text>{fcfa(po.total)}</Text></View>
      </View>
      {po.notes && <Text style={s.note}>{pdfText(po.notes)}</Text>}
      <Text style={s.note}>Merci de rappeler le numéro {po.number} sur le bon de livraison et la facture. Toute différence de quantité, de référence ou de prix doit nous être signalée avant l’expédition.</Text>
      {po.draft && <Text style={s.note}>Document de travail : ce bon n’a pas encore été envoyé au fournisseur ({po.statusLabel.toLowerCase()}).</Text>}
    </Shell>,
  );
}

/* ---------- Bon de livraison / bon de retrait ---------- */

export interface DeliveryNotePdfData {
  orderNumber: string; method: 'delivery' | 'pickup'; placedAt: Date; seller: SellerSnapshot;
  customer: { name: string; phone: string; email: string | null };
  address: { recipientName: string; phone: string; city: string; district: string | null; street: string | null; landmark: string | null; additionalInfo: string | null; zoneName: string } | null;
  driver: string | null; departedAt: Date | null; deliveredAt: Date | null; proof: string | null;
  lines: { sku: string; description: string; quantity: number }[];
  amountDue: bigint; paymentLabel: string; customerNote: string | null;
}

const box = { borderWidth: 0.75, borderColor: C.steel300, padding: 10, flex: 1, minHeight: 78 } as const;

export function renderDeliveryNotePdf(n: DeliveryNotePdfData): Promise<Buffer> {
  const delivery = n.method === 'delivery';
  const title = delivery ? 'Bon de livraison' : 'Bon de retrait';
  const a = n.address;
  return renderToBuffer(
    <Shell title={title} number={n.orderNumber} issuedAt={n.departedAt ?? new Date()} seller={n.seller} issuedLabel={n.departedAt ? 'Départ le' : 'Édité le'}
      footer={`${n.seller.legalName} · ${title} de la commande ${n.orderNumber}`}>
      <View style={s.parties}>
        <View style={s.party}>
          <Text style={s.partyLabel}>Client</Text>
          <Text style={s.bold}>{pdfText(n.customer.name)}</Text>
          <Text>{[n.customer.phone, n.customer.email].filter(Boolean).join(' · ')}</Text>
          <Text>Commande du {dateFmt.format(n.placedAt)}</Text>
        </View>
        <View style={s.party}>
          <Text style={s.partyLabel}>{delivery ? 'Adresse de livraison' : 'Retrait'}</Text>
          {delivery && a ? (
            <>
              <Text style={s.bold}>{pdfText(a.recipientName)} · {a.phone}</Text>
              <Text>{pdfText([a.street, a.district, a.city].filter(Boolean).join(', '))}</Text>
              {a.landmark && <Text>Repère : {pdfText(a.landmark)}</Text>}
              {a.additionalInfo && <Text>{pdfText(a.additionalInfo)}</Text>}
              <Text style={s.muted}>Zone : {pdfText(a.zoneName)}</Text>
            </>
          ) : (
            <>
              <Text style={s.bold}>Au comptoir</Text>
              {n.seller.address && <Text>{pdfText(n.seller.address)}</Text>}
            </>
          )}
          {n.driver && <Text>Livreur : {pdfText(n.driver)}</Text>}
        </View>
      </View>
      <View style={s.table}>
        <View style={s.th}>
          <Text style={{ flex: 1.6 }}>Référence</Text><Text style={{ flex: 4.4 }}>Désignation</Text>
          <Text style={{ flex: 1, textAlign: 'right' }}>Qté</Text><Text style={{ flex: 1.2, textAlign: 'center' }}>Reçu</Text>
        </View>
        {n.lines.map((l, i) => (
          <View key={i} style={s.tr} wrap={false}>
            <Text style={{ flex: 1.6, fontFamily: 'Courier' }}>{pdfText(l.sku)}</Text>
            <Text style={{ flex: 4.4 }}>{pdfText(l.description)}</Text>
            <Text style={[{ flex: 1, textAlign: 'right' }, s.bold]}>{l.quantity}</Text>
            <View style={{ flex: 1.2, alignItems: 'center' }}><View style={{ width: 10, height: 10, borderWidth: 0.75, borderColor: C.steel500 }} /></View>
          </View>
        ))}
      </View>
      <View style={s.totals}>
        <Row label="Nombre d’articles" value={String(n.lines.reduce((t, l) => t + l.quantity, 0))} />
        <View style={s.grandTotal}><Text>{n.amountDue > 0n ? 'À encaisser' : 'Paiement'}</Text><Text>{n.amountDue > 0n ? fcfa(n.amountDue) : pdfText(n.paymentLabel)}</Text></View>
      </View>
      {n.customerNote && <Text style={s.note}>Note du client : {pdfText(n.customerNote)}</Text>}
      {n.deliveredAt ? (
        <Text style={[s.note, { color: C.navy }]}>
          {delivery ? 'Livrée' : 'Remise'} le {dateTimeFmt.format(n.deliveredAt)}{n.proof === 'code' ? ' — code de remise vérifié.' : '.'}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 16, marginTop: 18 }} wrap={false}>
        <View style={box}>
          <Text style={s.partyLabel}>{delivery ? 'Livreur' : 'Remis par'}</Text>
          <Text style={s.muted}>Nom, date et signature</Text>
        </View>
        <View style={box}>
          <Text style={s.partyLabel}>Client — marchandise reçue conforme</Text>
          <Text style={s.muted}>Nom, date et signature. Réserves éventuelles :</Text>
        </View>
      </View>
      <Text style={s.note}>Vérifiez les pièces à la réception. Toute réserve (colis abîmé, article manquant) doit être notée ci-dessus. Les retours suivent les conditions générales de vente.</Text>
    </Shell>,
  );
}

/* ---------- Bon de réception fournisseur ---------- */

export interface GoodsReceiptPdfData {
  number: string; receivedAt: Date; receivedByName: string | null; buyer: SellerSnapshot;
  purchaseOrderNumber: string; supplierName: string; notes: string | null;
  lines: { sku: string; description: string; ordered: number; received: number; remaining: number; unitCost: bigint }[];
}

export function renderGoodsReceiptPdf(g: GoodsReceiptPdfData): Promise<Buffer> {
  const total = g.lines.reduce((t, l) => t + BigInt(l.received) * l.unitCost, 0n);
  return renderToBuffer(
    <Shell title="Bon de réception" number={g.number} issuedAt={g.receivedAt} seller={g.buyer} issuedLabel="Reçu le"
      footer={`${g.buyer.legalName} · Bon de réception ${g.number} · Bon de commande ${g.purchaseOrderNumber}`}>
      <View style={s.parties}>
        <View style={s.party}>
          <Text style={s.partyLabel}>Fournisseur</Text>
          <Text style={s.bold}>{pdfText(g.supplierName)}</Text>
          <Text>Bon de commande {g.purchaseOrderNumber}</Text>
        </View>
        <View style={s.party}>
          <Text style={s.partyLabel}>Réceptionné par</Text>
          <Text style={s.bold}>{pdfText(g.buyer.legalName)}</Text>
          {g.receivedByName && <Text>{pdfText(g.receivedByName)}</Text>}
          <Text>{dateTimeFmt.format(g.receivedAt)}</Text>
        </View>
      </View>
      <View style={s.table}>
        <View style={s.th}>
          <Text style={{ flex: 1.5 }}>Référence</Text><Text style={{ flex: 3.6 }}>Désignation</Text>
          <Text style={{ flex: 1, textAlign: 'right' }}>Commandé</Text><Text style={{ flex: 1, textAlign: 'right' }}>Reçu</Text>
          <Text style={{ flex: 1, textAlign: 'right' }}>Reste</Text><Text style={{ flex: 1.5, textAlign: 'right' }}>Valeur</Text>
        </View>
        {g.lines.map((l, i) => (
          <View key={i} style={s.tr} wrap={false}>
            <Text style={{ flex: 1.5, fontFamily: 'Courier' }}>{pdfText(l.sku)}</Text>
            <Text style={{ flex: 3.6 }}>{pdfText(l.description)}</Text>
            <Text style={{ flex: 1, textAlign: 'right' }}>{l.ordered}</Text>
            <Text style={[{ flex: 1, textAlign: 'right' }, s.bold]}>{l.received}</Text>
            <Text style={[{ flex: 1, textAlign: 'right' }, l.remaining > 0 ? { color: C.blue } : s.muted]}>{l.remaining}</Text>
            <Text style={{ flex: 1.5, textAlign: 'right' }}>{fcfa(BigInt(l.received) * l.unitCost)}</Text>
          </View>
        ))}
      </View>
      <View style={s.totals}>
        <Row label="Unités reçues" value={String(g.lines.reduce((t, l) => t + l.received, 0))} />
        <View style={s.grandTotal}><Text>Valeur entrée en stock</Text><Text>{fcfa(total)}</Text></View>
      </View>
      {g.notes && <Text style={s.note}>Remarque : {pdfText(g.notes)}</Text>}
      <Text style={s.note}>Quantités comptées à l’arrivée et entrées en stock au coût d’achat du bon de commande. « Reste » : quantité encore attendue du fournisseur.</Text>
      <View style={{ flexDirection: 'row', gap: 16, marginTop: 18 }} wrap={false}>
        <View style={box}><Text style={s.partyLabel}>Livreur du fournisseur</Text><Text style={s.muted}>Nom, date et signature</Text></View>
        <View style={box}><Text style={s.partyLabel}>Réception RSA</Text><Text style={s.muted}>Nom, date et signature</Text></View>
      </View>
    </Shell>,
  );
}
