import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, pgEnum, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { productVariants } from '@/modules/catalog/infra/schema';
import { amount, at, createdAt, id, updatedAt } from '@/platform/db/columns';

export const stockLocations = pgTable('stock_locations', {
  id: id(),
  code: text().notNull().unique(),
  name: text().notNull(),
  isDefault: boolean().notNull().default(false),
  isActive: boolean().notNull().default(true),
  createdAt: createdAt(),
});

export const inventoryItems = pgTable(
  'inventory_items',
  {
    id: id(),
    variantId: uuid().notNull().references(() => productVariants.id),
    locationId: uuid().notNull().references(() => stockLocations.id),
    onHand: integer().notNull().default(0),
    reserved: integer().notNull().default(0),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique().on(t.variantId, t.locationId),
    check('inventory_on_hand_check', sql`${t.onHand} >= 0`),
    check('inventory_reserved_check', sql`${t.reserved} >= 0 and ${t.reserved} <= ${t.onHand}`),
  ],
);

export const movementType = pgEnum('stock_movement_type', [
  'initial', 'purchase_receipt', 'sale', 'intervention', 'customer_return', 'supplier_return', 'adjustment', 'count_correction',
]);

/** En ajout seul : seule voie de modification du stock physique (§9.4, §23-7). */
export const stockMovements = pgTable(
  'stock_movements',
  {
    id: bigint({ mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
    variantId: uuid().notNull().references(() => productVariants.id),
    locationId: uuid().notNull().references(() => stockLocations.id),
    type: movementType().notNull(),
    quantity: integer().notNull(),
    onHandAfter: integer().notNull(),
    unitCost: amount(),
    /** Document d'origine, lisible (« CMD-2026-000012 »). */
    reference: text(),
    reason: text(),
    performedBy: uuid(),
    idempotencyKey: text().notNull().unique(),
    createdAt: createdAt(),
  },
  (t) => [index('stock_movements_variant_idx').on(t.variantId, t.id), check('stock_movements_quantity_check', sql`${t.quantity} <> 0`)],
);

export const reservationStatus = pgEnum('reservation_status', ['active', 'consumed', 'released']);

export const stockReservations = pgTable(
  'stock_reservations',
  {
    id: id(),
    variantId: uuid().notNull().references(() => productVariants.id),
    locationId: uuid().notNull().references(() => stockLocations.id),
    quantity: integer().notNull(),
    sourceType: text().notNull(),
    /** Ligne de commande ou pièce d'intervention. */
    sourceId: uuid().notNull(),
    status: reservationStatus().notNull().default('active'),
    createdAt: createdAt(),
    closedAt: at(),
  },
  (t) => [
    index('stock_reservations_source_idx').on(t.sourceType, t.sourceId),
    check('stock_reservations_quantity_check', sql`${t.quantity} > 0`),
  ],
);

export const countStatus = pgEnum('inventory_count_status', ['counting', 'validated', 'cancelled']);

export const inventoryCounts = pgTable('inventory_counts', {
  id: id(),
  number: text().notNull().unique(),
  locationId: uuid().notNull().references(() => stockLocations.id),
  status: countStatus().notNull().default('counting'),
  startedBy: uuid(),
  validatedBy: uuid(),
  validatedAt: at(),
  createdAt: createdAt(),
});

export const inventoryCountLines = pgTable(
  'inventory_count_lines',
  {
    id: id(),
    countId: uuid().notNull().references(() => inventoryCounts.id, { onDelete: 'cascade' }),
    variantId: uuid().notNull().references(() => productVariants.id),
    expected: integer().notNull(),
    counted: integer(),
  },
  (t) => [unique().on(t.countId, t.variantId)],
);

/** Demandes « M'alerter du retour en stock ». */
export const backInStockAlerts = pgTable(
  'back_in_stock_alerts',
  {
    id: id(),
    variantId: uuid().notNull().references(() => productVariants.id),
    email: text(),
    phone: text(),
    customerId: uuid(),
    notifiedAt: at(),
    createdAt: createdAt(),
  },
  (t) => [index('back_in_stock_variant_idx').on(t.variantId).where(sql`${t.notifiedAt} is null`)],
);
