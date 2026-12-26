import 'server-only';
import { asc, eq } from 'drizzle-orm';
import { issueInvoice, type InvoiceLineInput } from '@/modules/billing';
import { getBillingIdentity } from '@/modules/customers';
import { getDb, type Transaction } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { type Actor } from '@/platform/rbac';
import { safeEqual } from '@/platform/security/tokens';
import { orderItems, orders, type ShippingAddress } from '../infra/schema';
import { orderAccessToken, orderUrl } from './checkout';

const formatAddress = (a: ShippingAddress | null) =>
  a ? [a.street, a.landmark, a.district, a.city].filter(Boolean).join(', ') : null;

export type InvoicedOrder = typeof orders.$inferSelect;

/**
 * Émet la facture d'une commande dans la transaction appelante : lignes, remise et livraison reprises de la commande
 * (instantanés). Commune à la facture demandée par le personnel et à celle d'une vente à crédit remise au client.
 */
export async function issueOrderInvoice(tx: Transaction, actor: Actor, order: InvoicedOrder): Promise<{ id: string; number: string }> {
  const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id)).orderBy(asc(orderItems.createdAt));
  const identity = await getBillingIdentity(tx, order.customerId);
  const lines: InvoiceLineInput[] = items.map((i) => ({
    lineType: 'part', description: i.variantLabel ? `${i.productName} — ${i.variantLabel}` : i.productName, sku: i.sku,
    quantity: String(i.quantity), unitPrice: i.unitPrice, lineTotal: i.lineTotal, revenueCategory: 'parts',
  }));
  if (order.discountTotal > 0n) {
    lines.push({ lineType: 'discount', description: order.couponCode ? `Remise (code ${order.couponCode})` : 'Remise', sku: null, quantity: '1', unitPrice: -order.discountTotal, lineTotal: -order.discountTotal, revenueCategory: 'parts' });
  }
  if (order.shippingTotal > 0n) {
    lines.push({ lineType: 'shipping', description: `Livraison${order.shippingAddress ? ` (${order.shippingAddress.zoneName})` : ''}`, sku: null, quantity: '1', unitPrice: order.shippingTotal, lineTotal: order.shippingTotal, revenueCategory: 'shipping' });
  }
  return issueInvoice(tx, actor, {
    type: 'parts_sale', customerId: order.customerId, orderId: order.id, reference: order.number, purchaseOrderNumber: order.purchaseOrderNumber,
    billTo: {
      name: identity?.name ?? order.contactName, companyName: identity?.companyName ?? null, taxId: identity?.taxId ?? null, tradeRegister: identity?.tradeRegister ?? null,
      phone: order.contactPhone, email: order.contactEmail, address: formatAddress(order.shippingAddress),
    },
    lines, subtotal: order.subtotal, discountTotal: order.discountTotal, shippingTotal: order.shippingTotal, grandTotal: order.grandTotal,
    tax: { rateBps: order.taxRateBps, pricesIncludeTax: order.pricesIncludeTax },
    notifyTo: { email: order.contactEmail, phone: order.contactPhone, url: orderUrl(order.number, order.id) },
  });
}

/** Facture demandée par le personnel : commande payée, ou vente à crédit (facturée d'office à la remise). */
export async function invoiceOrder(actor: Actor, orderId: string): Promise<string> {
  return getDb().transaction(async (tx) => {
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    if (!order) throw new AppError('NOT_FOUND', 'Commande introuvable.');
    if (order.status === 'cancelled') throw new AppError('CONFLICT', 'Une commande annulée ne se facture pas.');
    const credit = order.paymentMethod === 'on_account' && order.status === 'completed';
    if (!credit && order.paymentStatus !== 'paid' && order.paymentStatus !== 'partially_refunded') throw new AppError('CONFLICT', 'La commande doit être payée avant d’être facturée.');
    return (await issueOrderInvoice(tx, actor, order)).id;
  });
}

/** Documents d'une commande vus par son client (compte propriétaire ou lien signé). */
export async function canAccessOrderDocuments(orderId: string, access: { customerId: string | null; token: string | null }): Promise<boolean> {
  if (access.token && safeEqual(orderAccessToken(orderId), access.token)) return true;
  if (!access.customerId) return false;
  const [row] = await getDb().select({ customerId: orders.customerId }).from(orders).where(eq(orders.id, orderId));
  return row?.customerId === access.customerId;
}
