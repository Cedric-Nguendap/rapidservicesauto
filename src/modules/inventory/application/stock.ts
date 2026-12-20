import 'server-only';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { productVariants, products } from '@/modules/catalog/infra/schema';
import { raiseAlert } from '@/platform/alerts';
import type { Transaction } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { enqueue } from '@/platform/jobs';
import { inventoryItems, stockLocations, stockMovements, stockReservations } from '../infra/schema';

export type MovementType = (typeof stockMovements.$inferInsert)['type'];
export type ReservationSource = 'order_item' | 'intervention_part';

export async function defaultLocationId(tx: Transaction): Promise<string> {
  const [row] = await tx.select({ id: stockLocations.id }).from(stockLocations).where(eq(stockLocations.isDefault, true));
  if (!row) throw new AppError('PRECONDITION_FAILED', 'Aucun emplacement de stock par défaut.');
  return row.id;
}

/** Alerte le gestionnaire au moment où un article passe sous son seuil (sans seuil : quand il est épuisé), pas à chaque sortie. */
async function alertLowStock(tx: Transaction, variantId: string, before: number, after: number) {
  if (after >= before) return;
  const [variant] = await tx.select({ threshold: productVariants.lowStockThreshold, sku: productVariants.sku, name: products.name }).from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId)).where(eq(productVariants.id, variantId));
  const threshold = variant?.threshold ?? 0;
  if (!variant || before <= threshold || after > threshold) return;
  await raiseAlert(tx, {
    kind: 'stock', permission: 'stock.manage', url: `/admin/stock/${variantId}`,
    title: after <= 0 ? `Rupture de stock · ${variant.name}` : `Stock bas · ${variant.name}`, body: `${variant.sku} · ${after} disponible(s)`,
  });
}

export interface MovementInput {
  variantId: string;
  type: MovementType;
  /** Signée : positive en entrée, négative en sortie. */
  quantity: number;
  unitCost?: bigint | null;
  reference?: string | null;
  reason?: string | null;
  performedBy?: string | null;
  /** Le même mouvement n'est jamais appliqué deux fois. */
  idempotencyKey: string;
}

/** Applique un mouvement de stock. Renvoie `false` s'il avait déjà été enregistré. */
export async function applyMovement(tx: Transaction, input: MovementInput, releaseReserved = 0): Promise<boolean> {
  if (!Number.isInteger(input.quantity) || input.quantity === 0) throw new AppError('VALIDATION_FAILED', 'Quantité invalide.');
  const locationId = await defaultLocationId(tx);
  await tx.insert(inventoryItems).values({ variantId: input.variantId, locationId }).onConflictDoNothing();
  // Le verrou de ligne sérialise les mouvements d'un même article avant le contrôle de doublon.
  const [item] = await tx.select().from(inventoryItems)
    .where(and(eq(inventoryItems.variantId, input.variantId), eq(inventoryItems.locationId, locationId))).for('update');
  const [done] = await tx.select({ id: stockMovements.id }).from(stockMovements).where(eq(stockMovements.idempotencyKey, input.idempotencyKey));
  if (done) return false;

  const onHand = item!.onHand + input.quantity;
  const reserved = item!.reserved - releaseReserved;
  if (onHand < 0 || reserved < 0 || reserved > onHand) {
    throw new AppError('CONFLICT', `Stock insuffisant : ${item!.onHand} en stock dont ${item!.reserved} réservé(s).`, { fieldErrors: { quantity: 'Stock insuffisant' } });
  }
  await tx.update(inventoryItems).set({ onHand, reserved }).where(eq(inventoryItems.id, item!.id));
  await tx.insert(stockMovements).values({
    variantId: input.variantId, locationId, type: input.type, quantity: input.quantity, onHandAfter: onHand,
    unitCost: input.unitCost ?? null, reference: input.reference ?? null, reason: input.reason ?? null,
    performedBy: input.performedBy ?? null, idempotencyKey: input.idempotencyKey,
  });
  await alertLowStock(tx, input.variantId, item!.onHand - item!.reserved, onHand - reserved);
  if (item!.onHand - item!.reserved <= 0 && onHand - reserved > 0) {
    await enqueue('inventory.back_in_stock', { variantId: input.variantId }, { tx });
  }
  return true;
}

export interface ReservationLine {
  variantId: string;
  quantity: number;
  sourceId: string;
}

/**
 * Réserve tout ou rien. La mise à jour conditionnelle empêche la survente, et l'ordre fixe
 * des articles évite les interblocages entre commandes simultanées.
 */
export async function reserveStock(tx: Transaction, sourceType: ReservationSource, lines: ReservationLine[]): Promise<void> {
  const locationId = await defaultLocationId(tx);
  const missing: string[] = [];
  for (const line of [...lines].sort((a, b) => a.variantId.localeCompare(b.variantId))) {
    const [row] = await tx.update(inventoryItems)
      .set({ reserved: sql`${inventoryItems.reserved} + ${line.quantity}` })
      .where(and(eq(inventoryItems.variantId, line.variantId), eq(inventoryItems.locationId, locationId), sql`${inventoryItems.onHand} - ${inventoryItems.reserved} >= ${line.quantity}`))
      .returning({ available: sql<number>`${inventoryItems.onHand} - ${inventoryItems.reserved}` });
    if (!row) {
      missing.push(line.variantId);
      continue;
    }
    await tx.insert(stockReservations).values({ ...line, locationId, sourceType });
    await alertLowStock(tx, line.variantId, row.available + line.quantity, row.available);
  }
  if (missing.length) {
    const names = await tx.select({ name: products.name }).from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId)).where(inArray(productVariants.id, missing));
    throw new AppError('CONFLICT', `Stock insuffisant pour : ${names.map((n) => n.name).join(', ')}.`, { variantIds: missing });
  }
}

const activeReservations = (tx: Transaction, sourceType: ReservationSource, sourceIds: string[]) =>
  sourceIds.length
    ? tx.select().from(stockReservations)
        .where(and(eq(stockReservations.sourceType, sourceType), inArray(stockReservations.sourceId, sourceIds), eq(stockReservations.status, 'active')))
        .orderBy(stockReservations.variantId).for('update')
    : Promise.resolve([]);

export async function releaseReservations(tx: Transaction, sourceType: ReservationSource, sourceIds: string[]): Promise<number> {
  const rows = await activeReservations(tx, sourceType, sourceIds);
  for (const row of rows) {
    await tx.update(inventoryItems).set({ reserved: sql`${inventoryItems.reserved} - ${row.quantity}` })
      .where(and(eq(inventoryItems.variantId, row.variantId), eq(inventoryItems.locationId, row.locationId)));
    await tx.update(stockReservations).set({ status: 'released', closedAt: new Date() }).where(eq(stockReservations.id, row.id));
  }
  return rows.length;
}

/** Transforme les réservations en sorties de stock. Renvoie les lignes effectivement sorties. */
export async function consumeReservations(
  tx: Transaction, sourceType: ReservationSource, sourceIds: string[],
  meta: { type: 'sale' | 'intervention'; reference: string; performedBy?: string | null },
): Promise<Set<string>> {
  const rows = await activeReservations(tx, sourceType, sourceIds);
  for (const row of rows) {
    await applyMovement(tx, { ...meta, variantId: row.variantId, quantity: -row.quantity, idempotencyKey: `${sourceType}:${row.sourceId}:out` }, row.quantity);
    await tx.update(stockReservations).set({ status: 'consumed', closedAt: new Date() }).where(eq(stockReservations.id, row.id));
  }
  return new Set(rows.map((r) => r.sourceId));
}

export async function availableQuantities(tx: Transaction, variantIds: string[]): Promise<Map<string, number>> {
  if (!variantIds.length) return new Map();
  const rows = await tx
    .select({ variantId: inventoryItems.variantId, available: sql<number>`sum(${inventoryItems.onHand} - ${inventoryItems.reserved})::int` })
    .from(inventoryItems).where(inArray(inventoryItems.variantId, variantIds)).groupBy(inventoryItems.variantId);
  return new Map(rows.map((r) => [r.variantId, r.available]));
}
