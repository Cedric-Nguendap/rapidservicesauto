import 'server-only';
import { renderDeliveryNote, sellerSnapshot } from '@/modules/billing';
import type { Actor } from '@/platform/rbac';
import { paymentLabel } from '../domain/order-status';
import { getOrderForStaff } from './queries';

/**
 * Bon de livraison (ou de retrait au comptoir) d'une commande, à imprimer et faire signer à la remise.
 * Accès : personnel des commandes, ou livreur à qui la livraison est affectée (mêmes règles que la fiche).
 * Généré à la demande depuis la commande : rien n'est stocké. Pas de prix, seulement le montant à encaisser.
 */
export async function renderOrderDeliveryNote(actor: Actor, orderId: string): Promise<{ filename: string; pdf: Buffer } | null> {
  const order = await getOrderForStaff(actor, orderId);
  if (!order || order.status === 'pending_payment' || order.status === 'cancelled') return null;
  const pdf = await renderDeliveryNote({
    orderNumber: order.number,
    method: order.fulfillmentMethod,
    placedAt: order.placedAt,
    seller: await sellerSnapshot(),
    customer: { name: order.contactName, phone: order.contactPhone, email: order.contactEmail },
    address: order.fulfillmentMethod === 'delivery' ? order.shippingAddress : null,
    driver: order.delivery?.driver ?? null,
    departedAt: order.delivery?.departedAt ?? null,
    deliveredAt: order.delivery?.deliveredAt ?? (order.status === 'completed' ? order.updatedAt : null),
    proof: order.delivery?.proofType ?? null,
    lines: order.items.map((i) => ({ sku: i.sku, description: i.variantLabel ? `${i.productName} — ${i.variantLabel}` : i.productName, quantity: i.quantity })),
    amountDue: order.paymentStatus === 'unpaid' && order.paymentMethod !== 'on_account' ? order.grandTotal - order.amountPaid : 0n,
    paymentLabel: order.paymentMethod === 'on_account' && order.paymentStatus === 'unpaid' ? 'Vente à crédit (facture)' : paymentLabel(order),
    customerNote: order.customerNote,
  });
  const prefix = order.fulfillmentMethod === 'delivery' ? 'BL' : 'BR';
  return { filename: `${prefix}-${order.number}.pdf`, pdf };
}
