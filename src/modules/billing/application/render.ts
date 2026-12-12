import 'server-only';
import type { QuotePdfData } from '../infra/pdf';
import { loadCreditNote, loadInvoice, loadReceipt, type DocumentKind } from './documents';

export type { QuotePdfData };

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
