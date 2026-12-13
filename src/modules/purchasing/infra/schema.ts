import { sql } from 'drizzle-orm';
import { boolean, check, date, index, integer, pgEnum, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { productVariants } from '@/modules/catalog/infra/schema';
import { users } from '@/modules/identity/infra/schema';
import { amount, at, createdAt, id, updatedAt } from '@/platform/db/columns';

/** Fournisseurs de pièces. Désactivés plutôt que supprimés : leurs bons de commande restent consultables. */
export const suppliers = pgTable('suppliers', {
  id: id(),
  /** Code court saisi par l'équipe (« TOTAL-LBV »), unique. */
  code: text().notNull().unique(),
  name: text().notNull(),
  contactName: text(),
  phone: text(),
  email: text(),
  address: text(),
  taxId: text(),
  paymentTerms: text(),
  /** Délai de livraison habituel, en jours. */
  leadTimeDays: integer(),
  notes: text(),
  isActive: boolean().notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [check('suppliers_lead_time_chk', sql`${t.leadTimeDays} is null or ${t.leadTimeDays} >= 0`)]);

/** Articles déjà achetés chez un fournisseur : sa référence et le dernier prix d'achat (mis à jour à chaque réception). */
export const supplierProducts = pgTable('supplier_products', {
  supplierId: uuid().notNull().references(() => suppliers.id),
  variantId: uuid().notNull().references(() => productVariants.id),
  supplierSku: text(),
  lastUnitCost: amount(),
  lastReceivedAt: at(),
  isPreferred: boolean().notNull().default(false),
  updatedAt: updatedAt(),
}, (t) => [primaryKey({ columns: [t.supplierId, t.variantId] }), index('supplier_products_variant_idx').on(t.variantId)]);

export const PURCHASE_ORDER_STATUSES = ['draft', 'sent', 'partially_received', 'received', 'cancelled'] as const;
export const purchaseOrderStatus = pgEnum('purchase_order_status', PURCHASE_ORDER_STATUSES);

/** Bon de commande fournisseur : brouillon modifiable, puis envoyé (figé), réceptionné en une ou plusieurs fois. */
export const purchaseOrders = pgTable('purchase_orders', {
  id: id(),
  number: text().notNull().unique(),
  supplierId: uuid().notNull().references(() => suppliers.id),
  status: purchaseOrderStatus().notNull().default('draft'),
  orderedAt: at(),
  expectedAt: date(),
  /** Total HT/TTC tel que convenu avec le fournisseur (somme des lignes). */
  totalAmount: amount().notNull().default(sql`0`),
  notes: text(),
  /** Motif d'annulation, ou de clôture avec des quantités jamais livrées. */
  closingNote: text(),
  createdBy: uuid().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index('purchase_orders_supplier_idx').on(t.supplierId, t.createdAt), index('purchase_orders_status_idx').on(t.status)]);

export const purchaseOrderLines = pgTable('purchase_order_lines', {
  id: id(),
  purchaseOrderId: uuid().notNull().references(() => purchaseOrders.id, { onDelete: 'cascade' }),
  variantId: uuid().notNull().references(() => productVariants.id),
  /** Désignation et SKU figés à l'ajout. */
  description: text().notNull(),
  sku: text().notNull(),
  quantityOrdered: integer().notNull(),
  quantityReceived: integer().notNull().default(0),
  unitCost: amount().notNull(),
  position: integer().notNull(),
}, (t) => [
  index('purchase_order_lines_order_idx').on(t.purchaseOrderId, t.position),
  check('purchase_order_lines_qty_chk', sql`${t.quantityOrdered} > 0 and ${t.quantityReceived} >= 0 and ${t.quantityReceived} <= ${t.quantityOrdered}`),
  check('purchase_order_lines_cost_chk', sql`${t.unitCost} >= 0`),
]);

/** Bon de réception : ce qui est réellement arrivé, entré en stock au coût d'achat. */
export const goodsReceipts = pgTable('goods_receipts', {
  id: id(),
  number: text().notNull().unique(),
  purchaseOrderId: uuid().notNull().references(() => purchaseOrders.id),
  receivedBy: uuid().references(() => users.id),
  notes: text(),
  receivedAt: createdAt(),
}, (t) => [index('goods_receipts_order_idx').on(t.purchaseOrderId)]);

export const goodsReceiptLines = pgTable('goods_receipt_lines', {
  id: id(),
  goodsReceiptId: uuid().notNull().references(() => goodsReceipts.id),
  purchaseOrderLineId: uuid().notNull().references(() => purchaseOrderLines.id),
  variantId: uuid().notNull().references(() => productVariants.id),
  quantity: integer().notNull(),
  unitCost: amount().notNull(),
}, (t) => [
  index('goods_receipt_lines_receipt_idx').on(t.goodsReceiptId),
  check('goods_receipt_lines_qty_chk', sql`${t.quantity} > 0`),
  check('goods_receipt_lines_cost_chk', sql`${t.unitCost} >= 0`),
]);
