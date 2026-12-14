import 'server-only';
import type { DeliveryNotePdfData, GoodsReceiptPdfData, PurchaseOrderPdfData, QuotePdfData } from '../infra/pdf';
import { loadCreditNote, loadInvoice, loadReceipt, type DocumentKind } from './documents';

export type { DeliveryNotePdfData, GoodsReceiptPdfData, PurchaseOrderPdfData, QuotePdfData };

/** Moteur PDF chargé à la demande : les pages qui n'impriment rien ne l'embarquent pas. */
const pdfEngine = () => import('../infra/pdf');

/** Génère le PDF d'un document à la demande, à partir des données figées (rien n'est stocké). */
export async function renderDocument(kind: DocumentKind, id: string): Promise<{ filename: string; pdf: Buffer } | null> {
  const { renderCreditNotePdf, renderInvoicePdf, renderReceiptPdf } = await pdfEngine();
  if (kind === 'receipt') {
    const receipt = await loadReceipt(id);
    return receipt && { filename: `${receipt.number}.pdf`, pdf: await renderReceiptPdf(receipt) };
  }
  if (kind === 'invoice') {
    const invoice = await loadInvoice(id);
    if (!invoice) return null;
    return { filename: `${invoice.number}.pdf`, pdf: await renderInvoicePdf(invoice) };
  }
  const note = await loadCreditNote(id);
  return note && { filename: `${note.number}.pdf`, pdf: await renderCreditNotePdf(note) };
}

/** Devis : les données viennent du module des devis, la mise en page est commune aux documents. */
export async function renderQuote(data: QuotePdfData): Promise<Buffer> {
  return (await pdfEngine()).renderQuotePdf(data);
}

/** Bon de commande fournisseur : données du module des achats, mise en page commune aux documents. */
export async function renderPurchaseOrder(data: PurchaseOrderPdfData): Promise<Buffer> {
  return (await pdfEngine()).renderPurchaseOrderPdf(data);
}

/** Bon de livraison (ou de retrait) : données de la commande, mise en page commune aux documents. */
export async function renderDeliveryNote(data: DeliveryNotePdfData): Promise<Buffer> {
  return (await pdfEngine()).renderDeliveryNotePdf(data);
}

/** Bon de réception fournisseur : ce qui est réellement arrivé, mise en page commune aux documents. */
export async function renderGoodsReceipt(data: GoodsReceiptPdfData): Promise<Buffer> {
  return (await pdfEngine()).renderGoodsReceiptPdf(data);
}
