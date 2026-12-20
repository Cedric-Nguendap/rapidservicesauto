import 'server-only';
import { and, asc, count, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { productVariants, products } from '@/modules/catalog/infra/schema';
import { users } from '@/modules/identity/infra/schema';
import { notify } from '@/modules/notifications';
import { recordAudit } from '@/platform/audit';
import { getEnv } from '@/platform/config/env';
import { getDb, type Executor } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { uuidv7 } from '@/platform/ids';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { nextNumber } from '@/platform/sequences';
import { backInStockAlerts, inventoryCountLines, inventoryCounts, inventoryItems, stockMovements } from '../infra/schema';
import { applyMovement, defaultLocationId, type MovementType } from './stock';

export type StockFilter = 'low' | 'out' | 'all';
const onHand = sql<number>`coalesce(sum(${inventoryItems.onHand}), 0)::int`;
const reserved = sql<number>`coalesce(sum(${inventoryItems.reserved}), 0)::int`;
const likeTerm = (q: string) => `%${q.replace(/[%_\\]/g, '\\$&')}%`;

export async function listStock(actor: Actor, { q, filter = 'all', page = 1, pageSize = 30 }: { q?: string; filter?: StockFilter; page?: number; pageSize?: number }) {
  requirePermission(actor, 'stock.read');
  const where: SQL[] = [isNull(productVariants.archivedAt), sql`${products.status} <> 'archived'`, eq(productVariants.availability, 'stock')];
  if (q) where.push(or(ilike(products.name, likeTerm(q)), ilike(productVariants.sku, likeTerm(q)), eq(productVariants.barcode, q))!);
  const having =
    filter === 'out' ? sql`${onHand} - ${reserved} <= 0`
    : filter === 'low' ? sql`${productVariants.lowStockThreshold} is not null and ${onHand} - ${reserved} <= ${productVariants.lowStockThreshold}`
    : undefined;
  // Fabrique : un constructeur Drizzle est modifiable, réutiliser le même ferait porter la limite de page au comptage.
  const base = () => getDb()
    .select({
      variantId: productVariants.id, productId: products.id, name: products.name, label: productVariants.label, sku: productVariants.sku,
      threshold: productVariants.lowStockThreshold, onHand: onHand.as('on_hand_total'), reserved: reserved.as('reserved_total'),
    })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .leftJoin(inventoryItems, eq(inventoryItems.variantId, productVariants.id))
    .where(and(...where)).groupBy(productVariants.id, products.id).having(having);
  const [rows, [total]] = await Promise.all([
    base().orderBy(sql`${onHand} - ${reserved}`, asc(products.name)).limit(pageSize).offset((page - 1) * pageSize),
    getDb().select({ n: count() }).from(base().as('stock')),
  ]);
  return { rows: rows.map((r) => ({ ...r, available: r.onHand - r.reserved })), total: total!.n, pageCount: Math.ceil(total!.n / pageSize) };
}

export async function getStockItem(actor: Actor, variantId: string) {
  requirePermission(actor, 'stock.read');
  const db = getDb();
  const [variant] = await db
    .select({ variantId: productVariants.id, productId: products.id, name: products.name, label: productVariants.label, sku: productVariants.sku, threshold: productVariants.lowStockThreshold })
    .from(productVariants).innerJoin(products, eq(products.id, productVariants.productId)).where(eq(productVariants.id, variantId));
  if (!variant) return null;
  const [[stock], movements] = await Promise.all([
    db.select({ onHand, reserved }).from(inventoryItems).where(eq(inventoryItems.variantId, variantId)),
    listMovements(actor, { variantId }),
  ]);
  return { ...variant, ...stock!, available: stock!.onHand - stock!.reserved, movements };
}

export async function listMovements(actor: Actor, { variantId, type, page = 1, pageSize = 50 }: { variantId?: string; type?: MovementType; page?: number; pageSize?: number }) {
  requirePermission(actor, 'stock.read');
  return getDb()
    .select({
      id: stockMovements.id, createdAt: stockMovements.createdAt, type: stockMovements.type, quantity: stockMovements.quantity,
      onHandAfter: stockMovements.onHandAfter, reference: stockMovements.reference, reason: stockMovements.reason,
      name: products.name, sku: productVariants.sku, variantId: productVariants.id, by: users.name,
    })
    .from(stockMovements)
    .innerJoin(productVariants, eq(productVariants.id, stockMovements.variantId))
    .innerJoin(products, eq(products.id, productVariants.productId))
    .leftJoin(users, eq(users.id, stockMovements.performedBy))
    .where(and(variantId ? eq(stockMovements.variantId, variantId) : undefined, type ? eq(stockMovements.type, type) : undefined))
    .orderBy(desc(stockMovements.id)).limit(pageSize).offset((page - 1) * pageSize);
}

/** Entrée ou sortie manuelle, toujours motivée. */
export async function adjustStock(
  actor: Actor,
  input: { variantId: string; quantity: number; type: 'initial' | 'adjustment' | 'supplier_return'; reason: string; unitCost: bigint | null; requestId: string },
  executor: Executor = getDb(),
) {
  requirePermission(actor, 'stock.manage');
  await executor.transaction(async (tx) => {
    const applied = await applyMovement(tx, { ...input, performedBy: actor.userId, idempotencyKey: `manual:${input.requestId}` });
    if (applied) await recordAudit(tx, { actor: toAuditActor(actor), action: 'stock.adjusted', entityType: 'product_variant', entityId: input.variantId, after: { quantity: input.quantity, type: input.type }, reason: input.reason });
  });
}

/* ---------- Inventaires ---------- */

export async function listCounts(actor: Actor) {
  requirePermission(actor, 'stock.read');
  return getDb()
    .select({
      id: inventoryCounts.id, number: inventoryCounts.number, status: inventoryCounts.status, createdAt: inventoryCounts.createdAt, validatedAt: inventoryCounts.validatedAt,
      by: users.name, lines: count(inventoryCountLines.id), counted: count(inventoryCountLines.counted),
    })
    .from(inventoryCounts).leftJoin(users, eq(users.id, inventoryCounts.startedBy)).leftJoin(inventoryCountLines, eq(inventoryCountLines.countId, inventoryCounts.id))
    .groupBy(inventoryCounts.id, users.name).orderBy(desc(inventoryCounts.createdAt)).limit(50);
}

export async function startCount(actor: Actor, categoryId: string | null): Promise<string> {
  requirePermission(actor, 'stock.manage');
  return getDb().transaction(async (tx) => {
    const locationId = await defaultLocationId(tx);
    const variants = await tx.select({ id: productVariants.id, onHand })
      .from(productVariants).innerJoin(products, eq(products.id, productVariants.productId))
      .leftJoin(inventoryItems, eq(inventoryItems.variantId, productVariants.id))
      .where(and(isNull(productVariants.archivedAt), eq(productVariants.availability, 'stock'), sql`${products.status} <> 'archived'`,
        categoryId ? sql`${products.categoryId} in (select id from categories where path @> array[${categoryId}]::uuid[])` : undefined))
      .groupBy(productVariants.id);
    if (!variants.length) throw new AppError('VALIDATION_FAILED', 'Aucun article à compter dans cette sélection.');
    const countId = uuidv7();
    await tx.insert(inventoryCounts).values({ id: countId, number: await nextNumber(tx, 'INV'), locationId, startedBy: actor.userId });
    await tx.insert(inventoryCountLines).values(variants.map((v) => ({ countId, variantId: v.id, expected: v.onHand })));
    return countId;
  });
}

export async function getCount(actor: Actor, id: string) {
  requirePermission(actor, 'stock.read');
  const [header] = await getDb().select().from(inventoryCounts).where(eq(inventoryCounts.id, id));
  if (!header) return null;
  const lines = await getDb()
    .select({ id: inventoryCountLines.id, variantId: inventoryCountLines.variantId, expected: inventoryCountLines.expected, counted: inventoryCountLines.counted, name: products.name, label: productVariants.label, sku: productVariants.sku })
    .from(inventoryCountLines).innerJoin(productVariants, eq(productVariants.id, inventoryCountLines.variantId)).innerJoin(products, eq(products.id, productVariants.productId))
    .where(eq(inventoryCountLines.countId, id)).orderBy(asc(products.name), asc(productVariants.sku));
  return { ...header, lines };
}

export async function saveCount(actor: Actor, id: string, counted: Record<string, number | null>, finish: boolean) {
  requirePermission(actor, 'stock.manage');
  await getDb().transaction(async (tx) => {
    const [header] = await tx.select().from(inventoryCounts).where(eq(inventoryCounts.id, id)).for('update');
    if (header?.status !== 'counting') throw new AppError('CONFLICT', 'Cet inventaire est déjà clôturé.');
    for (const [lineId, value] of Object.entries(counted)) {
      await tx.update(inventoryCountLines).set({ counted: value }).where(and(eq(inventoryCountLines.id, lineId), eq(inventoryCountLines.countId, id)));
    }
    if (!finish) return;
    const lines = await tx.select().from(inventoryCountLines).where(eq(inventoryCountLines.countId, id)).orderBy(inventoryCountLines.variantId);
    if (lines.some((l) => l.counted === null)) throw new AppError('VALIDATION_FAILED', 'Toutes les lignes doivent être comptées avant la validation.');
    for (const line of lines) {
      // Écart appliqué en delta : les ventes faites pendant le comptage restent prises en compte.
      const delta = line.counted! - line.expected;
      if (delta) await applyMovement(tx, { variantId: line.variantId, type: 'count_correction', quantity: delta, reference: header.number, performedBy: actor.userId, idempotencyKey: `count:${line.id}` });
    }
    await tx.update(inventoryCounts).set({ status: 'validated', validatedBy: actor.userId, validatedAt: new Date() }).where(eq(inventoryCounts.id, id));
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'inventory_count.validated', entityType: 'inventory_count', entityId: header.number });
  });
}

/* ---------- Alertes de retour en stock ---------- */

export async function subscribeBackInStock(input: { variantId: string; email: string | null; phone: string | null; customerId: string | null }) {
  if (!input.email && !input.phone) throw new AppError('VALIDATION_FAILED', 'Indiquez un téléphone ou un e-mail.', { fieldErrors: { contact: 'Téléphone ou e-mail obligatoire' } });
  const db = getDb();
  const [existing] = await db.select({ id: backInStockAlerts.id }).from(backInStockAlerts)
    .where(and(eq(backInStockAlerts.variantId, input.variantId), isNull(backInStockAlerts.notifiedAt), input.email ? eq(backInStockAlerts.email, input.email) : eq(backInStockAlerts.phone, input.phone!)));
  if (!existing) await db.insert(backInStockAlerts).values(input);
}

/** Tâche : prévient une seule fois chaque personne inscrite. */
export async function notifyBackInStock(variantId: string) {
  await getDb().transaction(async (tx) => {
    const [variant] = await tx.select({ name: products.name, slug: products.slug, status: products.status }).from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId)).where(eq(productVariants.id, variantId));
    if (variant?.status !== 'published') return;
    const alerts = await tx.select().from(backInStockAlerts).where(and(eq(backInStockAlerts.variantId, variantId), isNull(backInStockAlerts.notifiedAt))).for('update', { skipLocked: true });
    for (const alert of alerts) {
      await notify(tx, {
        event: 'stock.back', to: { email: alert.email, phone: alert.email ? null : alert.phone, customerId: alert.customerId },
        data: { product: variant.name, url: `${getEnv().APP_URL}/produits/${variant.slug}` }, dedupeKey: alert.id,
      });
    }
    if (alerts.length) await tx.update(backInStockAlerts).set({ notifiedAt: new Date() }).where(inArray(backInStockAlerts.id, alerts.map((a) => a.id)));
  });
}
