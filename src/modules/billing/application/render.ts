import 'server-only';
import { renderCreditNotePdf, renderInvoicePdf, renderReceiptPdf } from '../infra/pdf';
import { loadCreditNote, loadInvoice, loadReceipt, type DocumentKind } from './documents';

/** Génère le PDF d'un document à la demande, à partir des données figées (rien n'est stocké). */
export async function renderDocument(kind: DocumentKind, id: string): Promise<{ filename: string; pdf: Buffer } | null> {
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
