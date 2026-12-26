import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgEnum, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { productVariants } from '@/modules/catalog/infra/schema';
import { customers, customerVehicles } from '@/modules/customers/infra/schema';
import { deliveryZones } from '@/modules/fulfillment/infra/schema';
import { users } from '@/modules/identity/infra/schema';
import { stockLocations } from '@/modules/inventory/infra/schema';
import { coupons } from '@/modules/pricing/infra/schema';
import { amount, at, createdAt, id, updatedAt } from '@/platform/db/columns';
import { DELIVERY_STATUSES, FULFILLMENT_METHODS, ORDER_PAYMENT_METHODS, ORDER_PAYMENT_STATUSES, ORDER_STATUSES } from '../domain/order-status';

export const cartStatus = pgEnum('cart_status', ['active', 'converted', 'merged']);

/** Panier d'un client connecté ou d'un visiteur (jeton du cookie, stocké haché). Aucun prix stocké. */
export const carts = pgTable(
  'carts',
  {
    id: id(),
    customerId: uuid().references(() => customers.id),
    tokenHash: text().unique(),
    couponCode: text(),
    status: cartStatus().notNull().default('active'),
    lastActivityAt: at().notNull().defaultNow(),
    reminderSentAt: at(),
    createdAt: createdAt(),
  },
  (t) => [index('carts_customer_idx').on(t.customerId).where(sql`${t.status} = 'active'`), index('carts_activity_idx').on(t.lastActivityAt)],
);

export const cartItems = pgTable(
  'cart_items',
  {
    id: id(),
    cartId: uuid().notNull().references(() => carts.id, { onDelete: 'cascade' }),
    variantId: uuid().notNull().references(() => productVariants.id),
    quantity: integer().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique().on(t.cartId, t.variantId), check('cart_items_quantity_check', sql`${t.quantity} between 1 and 999`)],
);

export const orderStatus = pgEnum('order_status', ORDER_STATUSES);
export const orderPaymentStatus = pgEnum('order_payment_status', ORDER_PAYMENT_STATUSES);
export const fulfillmentMethod = pgEnum('fulfillment_method', FULFILLMENT_METHODS);
export const orderPaymentMethod = pgEnum('order_payment_method', ORDER_PAYMENT_METHODS);
export const orderSource = pgEnum('order_source', ['web', 'backoffice']);

/** Adresse de livraison figée au moment de la commande. */
export interface ShippingAddress {
  recipientName: string; phone: string; city: string; district: string | null; landmark: string | null; street: string | null;
  additionalInfo: string | null; zoneName: string;
}

/**
 * Commande. Les montants et les coordonnées sont des instantanés : modifier un prix ou une fiche
 * client ne change jamais une commande passée. Les prix des lignes sont hors taxes ; `taxIncluded` est la TVA
 * contenue dans `grandTotal` (ajoutée au total). Commandes antérieures (`pricesIncludeTax`) : prix TTC, taxe informative.
 */
export const orders = pgTable(
  'orders',
  {
    id: id(),
    number: text().notNull().unique(),
    customerId: uuid().notNull().references(() => customers.id),
    status: orderStatus().notNull(),
    paymentStatus: orderPaymentStatus().notNull().default('unpaid'),
    contactName: text().notNull(),
    contactPhone: text().notNull(),
    contactEmail: text(),
    fulfillmentMethod: fulfillmentMethod().notNull(),
    pickupLocationId: uuid().references(() => stockLocations.id),
    shippingAddress: jsonb().$type<ShippingAddress>(),
    deliveryZoneId: uuid().references(() => deliveryZones.id),
    paymentMethod: orderPaymentMethod().notNull(),
    currency: text().notNull().default('XAF'),
    subtotal: amount().notNull(),
    discountTotal: amount().notNull().default(sql`0`),
    shippingTotal: amount().notNull().default(sql`0`),
    grandTotal: amount().notNull(),
    taxIncluded: amount().notNull().default(sql`0`),
    /** Taux de TVA figé à la commande (points de base). Null : pas de TVA. */
    taxRateBps: integer(),
    /** Vrai pour les commandes passées avant la TVA ajoutée : prix TTC. */
    pricesIncludeTax: boolean().notNull().default(false),
    amountPaid: amount().notNull().default(sql`0`),
    amountRefunded: amount().notNull().default(sql`0`),
    couponId: uuid().references(() => coupons.id),
    couponCode: text(),
    customerNote: text(),
    /** Numéro du bon de commande remis par le client (professionnels), repris sur la facture. */
    purchaseOrderNumber: text(),
    source: orderSource().notNull().default('web'),
    /** Au-delà, une commande non payée est annulée et son stock libéré. Null : pas d'expiration automatique. */
    reservedUntil: at(),
    placedAt: at().notNull().defaultNow(),
    paidAt: at(),
    completedAt: at(),
    cancelledAt: at(),
    cancelReason: text(),
    createdBy: uuid().references(() => users.id),
    version: integer().notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('orders_total_check', sql`${t.grandTotal} = ${t.subtotal} - ${t.discountTotal} + ${t.shippingTotal} + case when ${t.pricesIncludeTax} then 0 else ${t.taxIncluded} end`),
    check('orders_amounts_check', sql`${t.subtotal} >= 0 and ${t.discountTotal} >= 0 and ${t.shippingTotal} >= 0 and ${t.grandTotal} >= 0`),
    index('orders_customer_idx').on(t.customerId, t.placedAt),
    index('orders_status_idx').on(t.status, t.placedAt),
    index('orders_expiry_idx').on(t.reservedUntil).where(sql`${t.status} in ('pending_payment', 'confirmed') and ${t.paymentStatus} = 'unpaid'`),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: id(),
    orderId: uuid().notNull().references(() => orders.id),
    variantId: uuid().notNull().references(() => productVariants.id),
    productId: uuid().notNull(),
    productName: text().notNull(),
    variantLabel: text(),
    sku: text().notNull(),
    /** Disponibilité au moment de la commande : seuls les articles en stock sont réservés tout de suite. */
    availability: text().notNull(),
    listPrice: amount().notNull(),
    unitPrice: amount().notNull(),
    quantity: integer().notNull(),
    lineTotal: amount().notNull(),
    customerVehicleId: uuid().references(() => customerVehicles.id),
    qtyReturned: integer().notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index('order_items_order_idx').on(t.orderId), check('order_items_quantity_check', sql`${t.quantity} > 0`)],
);

export const orderStatusHistory = pgTable(
  'order_status_history',
  {
    id: id(),
    orderId: uuid().notNull().references(() => orders.id),
    fromStatus: orderStatus(),
    toStatus: orderStatus().notNull(),
    actorType: text().notNull(),
    changedBy: uuid().references(() => users.id),
    reason: text(),
    createdAt: createdAt(),
  },
  (t) => [index('order_status_history_order_idx').on(t.orderId, t.createdAt)],
);

export const deliveryStatus = pgEnum('delivery_status', DELIVERY_STATUSES);

export const deliveries = pgTable(
  'deliveries',
  {
    id: id(),
    orderId: uuid().notNull().unique().references(() => orders.id),
    zoneId: uuid().references(() => deliveryZones.id),
    driverUserId: uuid().references(() => users.id),
    status: deliveryStatus().notNull().default('pending'),
    departedAt: at(),
    deliveredAt: at(),
    proofType: text(),
    failureReason: text(),
    attemptCount: integer().notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('deliveries_driver_idx').on(t.driverUserId, t.status), index('deliveries_status_idx').on(t.status)],
);

export const deliveryStatusHistory = pgTable(
  'delivery_status_history',
  {
    id: id(),
    deliveryId: uuid().notNull().references(() => deliveries.id),
    fromStatus: deliveryStatus(),
    toStatus: deliveryStatus().notNull(),
    changedBy: uuid().references(() => users.id),
    note: text(),
    createdAt: createdAt(),
  },
  (t) => [index('delivery_status_history_delivery_idx').on(t.deliveryId)],
);

export const RETURN_STATUSES = ['requested', 'approved', 'rejected', 'received', 'refunded', 'closed'] as const;
export const returnStatus = pgEnum('return_status', RETURN_STATUSES);

/** Demande de retour d'articles d'une commande remise : décision, réception (remise en stock), remboursement. */
export const returnRequests = pgTable(
  'return_requests',
  {
    id: id(),
    number: text().notNull().unique(),
    orderId: uuid().notNull().references(() => orders.id),
    customerId: uuid().notNull().references(() => customers.id),
    status: returnStatus().notNull().default('requested'),
    reason: text().notNull(),
    /** Réponse au client : motif de refus, solution retenue (échange, avoir…). */
    resolution: text(),
    refundAmount: amount(),
    requestedBy: uuid().references(() => users.id),
    handledBy: uuid().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('return_requests_order_idx').on(t.orderId), index('return_requests_status_idx').on(t.status, t.createdAt)],
);

export const returnRequestLines = pgTable(
  'return_request_lines',
  {
    id: id(),
    returnRequestId: uuid().notNull().references(() => returnRequests.id),
    orderItemId: uuid().notNull().references(() => orderItems.id),
    quantity: integer().notNull(),
    /** Remis en stock à la réception (pièce revendable) ; sinon mis au rebut. */
    restock: integer().notNull().default(0),
  },
  (t) => [
    unique().on(t.returnRequestId, t.orderItemId),
    check('return_lines_qty_check', sql`${t.quantity} > 0 and ${t.restock} >= 0 and ${t.restock} <= ${t.quantity}`),
  ],
);