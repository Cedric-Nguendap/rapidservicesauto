import { documentOwner, renderDocument, type DocumentKind } from '@/modules/billing';
import { getOrCreateCustomerForUser } from '@/modules/customers';
import { getActor, getSessionUser } from '@/modules/identity/session';
import { canAccessInterventionDocuments } from '@/modules/interventions';
import { renderGoodsReceiptPdf, renderPurchaseOrderPdf } from '@/modules/purchasing';
import { renderQuoteRevision } from '@/modules/quotes';
import { canAccessOrderDocuments, renderOrderDeliveryNote } from '@/modules/sales';
import { can, type Permission } from '@/platform/rbac';

const KINDS: Record<string, { kind: DocumentKind; staff: Permission[] }> = {
  recu: { kind: 'receipt', staff: ['payments.read', 'orders.read'] },
  facture: { kind: 'invoice', staff: ['invoices.read'] },
  avoir: { kind: 'credit_note', staff: ['invoices.read'] },
};
const UUID = /^[0-9a-f-]{36}$/i;
const notFound = () => new Response('Document introuvable.', { status: 404, headers: { 'Cache-Control': 'no-store' } });

/**
 * PDF des reçus, factures, avoirs, devis, bons de commande et de réception fournisseurs, bons de livraison,
 * générés à la demande.
 * Accès : personnel autorisé, client propriétaire de la commande, de l'intervention ou du devis, ou lien signé (`?t=`).
 * Toute autre demande reçoit 404, sans révéler si le document existe.
 */
export async function GET(request: Request, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind: slug, id } = await params;
  if (slug === 'devis') return quote(request, id);
  if (slug === 'bon-de-commande') return purchaseOrder(request, id);
  if (slug === 'bon-de-livraison') return deliveryNote(request, id);
  if (slug === 'bon-de-reception') return goodsReceipt(request, id);
  const config = KINDS[slug];
  if (!config || !UUID.test(id)) return notFound();
  const owner = await documentOwner(config.kind, id);
  if (!owner) return notFound();

  const actor = await getActor();
  let allowed = actor.isStaff && can(actor, ...config.staff);
  if (!allowed && (owner.orderId || owner.interventionId)) {
    const user = await getSessionUser();
    const access = { customerId: user && !user.isStaff ? (await getOrCreateCustomerForUser(user)).id : null, token: new URL(request.url).searchParams.get('t') };
    allowed = owner.orderId
      ? await canAccessOrderDocuments(owner.orderId, access)
      : await canAccessInterventionDocuments(owner.interventionId!, access);
  }
  if (!allowed) return notFound();

  const doc = await renderDocument(config.kind, id);
  return doc ? pdfResponse(doc) : notFound();
}

/** Devis : `id` désigne une version. Le personnel voit aussi les brouillons ; le client, les versions envoyées. */
async function quote(request: Request, revisionId: string) {
  if (!UUID.test(revisionId)) return notFound();
  const actor = await getActor();
  const staff = actor.isStaff && can(actor, 'quotes.read');
  const user = staff ? null : await getSessionUser();
  const customerId = user && !user.isStaff ? (await getOrCreateCustomerForUser(user)).id : null;
  const doc = await renderQuoteRevision(revisionId, { staff, customerId, token: new URL(request.url).searchParams.get('t') });
  return doc ? pdfResponse(doc) : notFound();
}

/** Bon de commande fournisseur : réservé au personnel des achats. `?telecharger=1` force l'enregistrement du fichier. */
async function purchaseOrder(request: Request, id: string) {
  if (!UUID.test(id)) return notFound();
  const actor = await getActor();
  if (!actor.isStaff || !can(actor, 'purchasing.read', 'purchasing.manage')) return notFound();
  const doc = await renderPurchaseOrderPdf(actor, id);
  return doc ? pdfResponse(doc, new URL(request.url).searchParams.has('telecharger')) : notFound();
}

/** Bon de réception fournisseur : personnel des achats. */
async function goodsReceipt(request: Request, id: string) {
  if (!UUID.test(id)) return notFound();
  const actor = await getActor();
  if (!actor.isStaff || !can(actor, 'purchasing.read', 'purchasing.manage')) return notFound();
  const doc = await renderGoodsReceiptPdf(actor, id);
  return doc ? pdfResponse(doc, new URL(request.url).searchParams.has('telecharger')) : notFound();
}

/** Bon de livraison ou de retrait d'une commande (`id` = commande) : personnel des commandes ou livreur affecté. */
async function deliveryNote(request: Request, orderId: string) {
  if (!UUID.test(orderId)) return notFound();
  const actor = await getActor();
  if (!actor.isStaff || !can(actor, 'orders.read', 'deliveries.assigned')) return notFound();
  const doc = await renderOrderDeliveryNote(actor, orderId);
  return doc ? pdfResponse(doc, new URL(request.url).searchParams.has('telecharger')) : notFound();
}

function pdfResponse(doc: { filename: string; pdf: Buffer }, download = false) {
  return new Response(new Uint8Array(doc.pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${doc.filename}"`,
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}
