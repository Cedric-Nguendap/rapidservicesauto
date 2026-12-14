import 'server-only';
import { and, asc, count, desc, eq, ilike, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { renderGoodsReceipt, renderPurchaseOrder, sellerSnapshot } from '@/modules/billing';
import { getVariantOptions } from '@/modules/catalog';
import { productVariants, products } from '@/modules/catalog/infra/schema';
import { users } from '@/modules/identity/infra/schema';
import { applyMovement } from '@/modules/inventory';
import { inventoryItems } from '@/modules/inventory/infra/schema';
import { recordAudit } from '@/platform/audit';
import { getDb, type Transaction } from '@/platform/db/client';
import { contains } from '@/platform/db/helpers';
import { AppError } from '@/platform/errors';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { nextNumber } from '@/platform/sequences';
import { AWAITING, checkReceipt, orderTotal, PO_STATUSES, remaining, statusAfterReceipt, suggestedQuantity, type PoStatus } from '../domain/purchasing';
import { goodsReceiptLines, goodsReceipts, purchaseOrderLines, purchaseOrders, supplierProducts, suppliers } from '../infra/schema';

type PurchaseOrder = typeof purchaseOrders.$inferSelect;

async function lockOrder(tx: Transaction, id: string): Promise<PurchaseOrder> {
  const [row] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)).for('update');
  if (!row) throw new AppError('NOT_FOUND', 'Bon de commande introuvable.');
  return row;
}

function assertStatus(po: PurchaseOrder, allowed: PoStatus[], action: string) {
  if (!allowed.includes(po.status)) throw new AppError('PRECONDITION_FAILED', `Bon de commande « ${PO_STATUSES[po.status].toLowerCase()} » : impossible de ${action}.`);
}

export interface DraftLine {
  variantId: string;
  quantity: number;
  /** Coût unitaire d'achat ; absent : dernier prix connu chez ce fournisseur. */
  unitCost: bigint | null;
}

/** Remplace les lignes d'un brouillon : désignation et SKU figés depuis le catalogue, coût par défaut = dernier prix d'achat. */
async function writeLines(tx: Transaction, po: Pick<PurchaseOrder, 'id' | 'supplierId'>, lines: DraftLine[]): Promise<bigint> {
  const errors: Record<string, string> = {};
  lines.forEach((l, n) => {
    if (!Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > 100_000) errors[`line-${n}`] = 'Quantité invalide';
    else if (l.unitCost !== null && (l.unitCost < 0n || l.unitCost > 100_000_000n)) errors[`line-${n}`] = 'Coût invalide';
  });
  if (new Set(lines.map((l) => l.variantId)).size !== lines.length) throw new AppError('VALIDATION_FAILED', 'Un même article apparaît deux fois.');
  if (Object.keys(errors).length) throw new AppError('VALIDATION_FAILED', `Ligne : ${Object.values(errors)[0]}.`, { fieldErrors: errors });
  const options = await getVariantOptions(lines.map((l) => l.variantId));
  const missing = lines.find((l) => !options.has(l.variantId));
  if (missing) throw new AppError('VALIDATION_FAILED', 'Article introuvable dans le catalogue.');
  const known = lines.length
    ? await tx.select({ variantId: supplierProducts.variantId, cost: supplierProducts.lastUnitCost }).from(supplierProducts)
      .where(and(eq(supplierProducts.supplierId, po.supplierId), inArray(supplierProducts.variantId, lines.map((l) => l.variantId))))
    : [];
  const costs = new Map(known.map((k) => [k.variantId, k.cost]));

  await tx.delete(purchaseOrderLines).where(eq(purchaseOrderLines.purchaseOrderId, po.id));
  const rows = lines.map((l, position) => {
    const option = options.get(l.variantId)!;
    return {
      purchaseOrderId: po.id, variantId: l.variantId, description: option.name, sku: option.sku, quantityOrdered: l.quantity,
      unitCost: l.unitCost ?? costs.get(l.variantId) ?? 0n, position,
    };
  });
  if (rows.length) await tx.insert(purchaseOrderLines).values(rows);
  const total = orderTotal(rows);
  await tx.update(purchaseOrders).set({ totalAmount: total }).where(eq(purchaseOrders.id, po.id));
  return total;
}

/** Nouveau bon de commande en brouillon, éventuellement prérempli. */
export async function createPurchaseOrder(actor: Actor, supplierId: string, lines: DraftLine[] = []): Promise<{ id: string; number: string }> {
  requirePermission(actor, 'purchasing.manage');
  return getDb().transaction(async (tx) => {
    const [supplier] = await tx.select({ id: suppliers.id, isActive: suppliers.isActive }).from(suppliers).where(eq(suppliers.id, supplierId));
    if (!supplier) throw new AppError('NOT_FOUND', 'Fournisseur introuvable.');
    if (!supplier.isActive) throw new AppError('PRECONDITION_FAILED', 'Ce fournisseur est désactivé.');
    const number = await nextNumber(tx, 'BC');
    const [po] = await tx.insert(purchaseOrders).values({ number, supplierId, createdBy: actor.userId }).returning();
    await writeLines(tx, po!, lines);
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'purchase_order.created', entityType: 'purchase_order', entityId: po!.id, after: { number } });
    return { id: po!.id, number };
  });
}

export interface DraftInput {
  expectedAt: string | null;
  notes: string | null;
  lines: DraftLine[];
}

export async function savePurchaseOrderDraft(actor: Actor, id: string, input: DraftInput): Promise<void> {
  requirePermission(actor, 'purchasing.manage');
  await getDb().transaction(async (tx) => {
    const po = await lockOrder(tx, id);
    assertStatus(po, ['draft'], 'modifier les lignes');
    await tx.update(purchaseOrders).set({ expectedAt: input.expectedAt, notes: input.notes }).where(eq(purchaseOrders.id, id));
    await writeLines(tx, po, input.lines);
  });
}

/** Le bon part chez le fournisseur : ses lignes ne changent plus, la marchandise est attendue. */
export async function sendPurchaseOrder(actor: Actor, id: string): Promise<void> {
  requirePermission(actor, 'purchasing.manage');
  await getDb().transaction(async (tx) => {
    const po = await lockOrder(tx, id);
    assertStatus(po, ['draft'], 'l’envoyer');
    const [lines] = await tx.select({ n: count() }).from(purchaseOrderLines).where(eq(purchaseOrderLines.purchaseOrderId, id));
    if (!lines?.n) throw new AppError('VALIDATION_FAILED', 'Ajoutez au moins un article avant d’envoyer le bon.');
    await tx.update(purchaseOrders).set({ status: 'sent', orderedAt: new Date() }).where(eq(purchaseOrders.id, id));
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'purchase_order.sent', entityType: 'purchase_order', entityId: id, after: { totalAmount: po.totalAmount.toString() } });
  });
}

/** Annulation : seulement tant que rien n'a été reçu. */
export async function cancelPurchaseOrder(actor: Actor, id: string, reason: string): Promise<void> {
  requirePermission(actor, 'purchasing.manage');
  if (!reason.trim()) throw new AppError('VALIDATION_FAILED', 'Indiquez le motif de l’annulation.', { fieldErrors: { reason: 'Motif obligatoire' } });
  await getDb().transaction(async (tx) => {
    const po = await lockOrder(tx, id);
    assertStatus(po, ['draft', 'sent'], 'l’annuler');
    await tx.update(purchaseOrders).set({ status: 'cancelled', closingNote: reason }).where(eq(purchaseOrders.id, id));
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'purchase_order.cancelled', entityType: 'purchase_order', entityId: id, reason });
  });
}

/** Supprime un bon de commande encore en brouillon (jamais envoyé au fournisseur). Au-delà : annulation motivée. */
export async function deletePurchaseOrderDraft(actor: Actor, id: string): Promise<{ number: string; supplierId: string }> {
  requirePermission(actor, 'purchasing.manage');
  return getDb().transaction(async (tx) => {
    const po = await lockOrder(tx, id);
    assertStatus(po, ['draft'], 'le supprimer (seul un brouillon peut l’être ; sinon, annulez-le)');
    await tx.delete(purchaseOrderLines).where(eq(purchaseOrderLines.purchaseOrderId, id));
    await tx.delete(purchaseOrders).where(eq(purchaseOrders.id, id));
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'purchase_order.deleted', entityType: 'purchase_order', entityId: id, before: { number: po.number } });
    return { number: po.number, supplierId: po.supplierId };
  });
}

/** Clôture d'un bon reçu en partie : le reste ne sera jamais livré (motif tracé). */
export async function closePurchaseOrder(actor: Actor, id: string, reason: string): Promise<void> {
  requirePermission(actor, 'purchasing.manage');
  if (!reason.trim()) throw new AppError('VALIDATION_FAILED', 'Indiquez pourquoi le reste ne sera pas livré.', { fieldErrors: { reason: 'Motif obligatoire' } });
  await getDb().transaction(async (tx) => {
    const po = await lockOrder(tx, id);
    assertStatus(po, ['partially_received'], 'le clôturer');
    await tx.update(purchaseOrders).set({ status: 'received', closingNote: reason }).where(eq(purchaseOrders.id, id));
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'purchase_order.closed', entityType: 'purchase_order', entityId: id, reason });
  });
}

/**
 * Réception (totale ou partielle) : bon de réception, entrée en stock au coût d'achat (mouvement unique par ligne reçue),
 * dernier prix d'achat mémorisé chez le fournisseur.
 */
export async function receivePurchaseOrder(
  actor: Actor, id: string, input: { quantities: Map<string, number>; notes: string | null },
): Promise<{ id: string; number: string }> {
  requirePermission(actor, 'purchasing.manage');
  return getDb().transaction(async (tx) => {
    const po = await lockOrder(tx, id);
    assertStatus(po, AWAITING, 'réceptionner');
    const lines = await tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.purchaseOrderId, id)).orderBy(asc(purchaseOrderLines.variantId));
    const { errors, problem } = checkReceipt(lines, input.quantities);
    if (problem) throw new AppError('VALIDATION_FAILED', problem, { fieldErrors: errors });

    const number = await nextNumber(tx, 'BR');
    const [receipt] = await tx.insert(goodsReceipts).values({ number, purchaseOrderId: id, receivedBy: actor.userId, notes: input.notes }).returning({ id: goodsReceipts.id });
    const now = new Date();
    // Ordre fixe des articles (par identifiant) : pas d'interblocage avec les ventes simultanées.
    for (const line of lines) {
      const quantity = input.quantities.get(line.id) ?? 0;
      if (quantity === 0) continue;
      const [received] = await tx.insert(goodsReceiptLines).values({
        goodsReceiptId: receipt!.id, purchaseOrderLineId: line.id, variantId: line.variantId, quantity, unitCost: line.unitCost,
      }).returning({ id: goodsReceiptLines.id });
      await applyMovement(tx, {
        variantId: line.variantId, type: 'purchase_receipt', quantity, unitCost: line.unitCost, reference: number,
        reason: `Bon de commande ${po.number}`, performedBy: actor.userId, idempotencyKey: `goods_receipt_line:${received!.id}`,
      });
      line.quantityReceived += quantity;
      await tx.update(purchaseOrderLines).set({ quantityReceived: line.quantityReceived }).where(eq(purchaseOrderLines.id, line.id));
      await tx.insert(supplierProducts).values({ supplierId: po.supplierId, variantId: line.variantId, lastUnitCost: line.unitCost, lastReceivedAt: now })
        .onConflictDoUpdate({ target: [supplierProducts.supplierId, supplierProducts.variantId], set: { lastUnitCost: line.unitCost, lastReceivedAt: now } });
    }
    const status = statusAfterReceipt(lines);
    await tx.update(purchaseOrders).set({ status }).where(eq(purchaseOrders.id, id));
    await recordAudit(tx, {
      actor: toAuditActor(actor), action: 'purchase_order.received', entityType: 'purchase_order', entityId: id,
      before: { status: po.status }, after: { status, receipt: number },
    });
    return { id: receipt!.id, number };
  });
}

/* ---------- Consultation ---------- */

export const PO_VIEWS = { en_cours: 'En cours', recus: 'Reçus', annules: 'Annulés', tous: 'Tous' } as const;
export type PoView = keyof typeof PO_VIEWS;
const VIEW_STATUSES: Record<PoView, PoStatus[] | null> = {
  en_cours: ['draft', 'sent', 'partially_received'], recus: ['received'], annules: ['cancelled'], tous: null,
};

export async function listPurchaseOrders(actor: Actor, { view = 'en_cours', q, page = 1, pageSize = 30 }: { view?: PoView; q?: string; page?: number; pageSize?: number }) {
  requirePermission(actor, 'purchasing.read', 'purchasing.manage');
  const statuses = VIEW_STATUSES[view];
  const term = q?.trim();
  const where = and(
    statuses ? inArray(purchaseOrders.status, statuses) : undefined,
    term ? or(ilike(purchaseOrders.number, contains(term)), ilike(suppliers.name, contains(term)), ilike(suppliers.code, contains(term))) : undefined,
  );
  const db = getDb();
  const [rows, [total]] = await Promise.all([
    db.select({
      id: purchaseOrders.id, number: purchaseOrders.number, status: purchaseOrders.status, totalAmount: purchaseOrders.totalAmount, orderedAt: purchaseOrders.orderedAt,
      expectedAt: purchaseOrders.expectedAt, createdAt: purchaseOrders.createdAt, supplierId: suppliers.id, supplierName: suppliers.name,
    }).from(purchaseOrders).innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId)).where(where)
      .orderBy(desc(purchaseOrders.createdAt)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ n: count() }).from(purchaseOrders).innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId)).where(where),
  ]);
  return { rows, total: total?.n ?? 0, pageCount: Math.ceil((total?.n ?? 0) / pageSize) };
}

export async function getPurchaseOrder(actor: Actor, id: string) {
  requirePermission(actor, 'purchasing.read', 'purchasing.manage');
  const db = getDb();
  const [row] = await db.select({ po: purchaseOrders, supplier: suppliers, createdByName: users.name }).from(purchaseOrders)
    .innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId)).leftJoin(users, eq(users.id, purchaseOrders.createdBy)).where(eq(purchaseOrders.id, id));
  if (!row) return null;
  const lines = await db.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.purchaseOrderId, id)).orderBy(asc(purchaseOrderLines.position));
  const receipts = await db.select({ r: goodsReceipts, by: users.name }).from(goodsReceipts).leftJoin(users, eq(users.id, goodsReceipts.receivedBy))
    .where(eq(goodsReceipts.purchaseOrderId, id)).orderBy(asc(goodsReceipts.receivedAt));
  const receiptLines = receipts.length
    ? await db.select().from(goodsReceiptLines).where(inArray(goodsReceiptLines.goodsReceiptId, receipts.map((r) => r.r.id)))
    : [];
  const describe = new Map(lines.map((l) => [l.id, l.description]));
  return {
    ...row.po, supplier: row.supplier, createdByName: row.createdByName,
    lines: lines.map((l) => ({ ...l, remaining: remaining(l), lineTotal: BigInt(l.quantityOrdered) * l.unitCost })),
    receipts: receipts.map(({ r, by }) => ({
      ...r, receivedByName: by,
      lines: receiptLines.filter((l) => l.goodsReceiptId === r.id).map((l) => ({ ...l, description: describe.get(l.purchaseOrderLineId) ?? '' })),
    })),
  };
}

/** PDF du bon de commande, à transmettre au fournisseur. Généré à la demande, rien n'est stocké. */
export async function renderPurchaseOrderPdf(actor: Actor, id: string): Promise<{ filename: string; pdf: Buffer } | null> {
  const po = await getPurchaseOrder(actor, id);
  if (!po) return null;
  const sp = po.supplier;
  const pdf = await renderPurchaseOrder({
    number: po.number, statusLabel: PO_STATUSES[po.status], draft: po.status === 'draft', issuedAt: po.orderedAt ?? po.createdAt,
    expectedAt: po.expectedAt ? new Date(`${po.expectedAt}T12:00:00Z`) : null, buyer: await sellerSnapshot(),
    supplier: { name: sp.name, contactName: sp.contactName, phone: sp.phone, email: sp.email, address: sp.address, taxId: sp.taxId, paymentTerms: sp.paymentTerms },
    lines: po.lines.map((l) => ({ sku: l.sku, description: l.description, quantity: l.quantityOrdered, unitCost: l.unitCost, lineTotal: l.lineTotal })),
    total: po.totalAmount, notes: po.notes, createdByName: po.createdByName,
  });
  return { filename: `${po.number}.pdf`, pdf };
}

/**
 * PDF d'un bon de réception : quantités reçues, reste attendu après cette réception, valeur entrée en stock.
 * Mêmes droits que le bon de commande.
 */
export async function renderGoodsReceiptPdf(actor: Actor, receiptId: string): Promise<{ filename: string; pdf: Buffer } | null> {
  requirePermission(actor, 'purchasing.read', 'purchasing.manage');
  const [head] = await getDb().select({ purchaseOrderId: goodsReceipts.purchaseOrderId }).from(goodsReceipts).where(eq(goodsReceipts.id, receiptId));
  if (!head) return null;
  const po = await getPurchaseOrder(actor, head.purchaseOrderId);
  const receipt = po?.receipts.find((r) => r.id === receiptId);
  if (!po || !receipt) return null;
  // Reste attendu juste après cette réception : commandé moins tout ce qui a été reçu jusqu'à elle (incluse).
  const upTo = po.receipts.filter((r) => r.receivedAt <= receipt.receivedAt);
  const receivedUpTo = (lineId: string) => upTo.flatMap((r) => r.lines).filter((l) => l.purchaseOrderLineId === lineId).reduce((t, l) => t + l.quantity, 0);
  const pdf = await renderGoodsReceipt({
    number: receipt.number, receivedAt: receipt.receivedAt, receivedByName: receipt.receivedByName, buyer: await sellerSnapshot(),
    purchaseOrderNumber: po.number, supplierName: po.supplier.name, notes: receipt.notes,
    lines: receipt.lines.map((l) => {
      const line = po.lines.find((p) => p.id === l.purchaseOrderLineId)!;
      return { sku: line.sku, description: line.description, ordered: line.quantityOrdered, received: l.quantity, remaining: line.quantityOrdered - receivedUpTo(line.id), unitCost: l.unitCost };
    }),
  });
  return { filename: `${receipt.number}.pdf`, pdf };
}

/** Bons envoyés qui attendent de la marchandise (compteur du menu). */
export async function countAwaitingPurchaseOrders(): Promise<number> {
  const [row] = await getDb().select({ n: count() }).from(purchaseOrders).where(inArray(purchaseOrders.status, AWAITING));
  return row?.n ?? 0;
}

/* ---------- Réapprovisionnement ---------- */

/**
 * Articles sous leur seuil d'alerte, avec ce qui est déjà commandé et non reçu, groupés par fournisseur habituel
 * (sinon le dernier fournisseur qui l'a livré). Les articles jamais achetés sont listés à part.
 */
export async function reorderSuggestions(actor: Actor) {
  requirePermission(actor, 'purchasing.read', 'purchasing.manage');
  const db = getDb();
  const onHand = sql<number>`coalesce(sum(${inventoryItems.onHand}), 0)::int`;
  const reserved = sql<number>`coalesce(sum(${inventoryItems.reserved}), 0)::int`;
  const low = await db.select({
    variantId: productVariants.id, sku: productVariants.sku, threshold: productVariants.lowStockThreshold,
    name: sql<string>`${products.name} || coalesce(' · ' || ${productVariants.label}, '')`, onHand, reserved,
  }).from(productVariants).innerJoin(products, eq(products.id, productVariants.productId)).leftJoin(inventoryItems, eq(inventoryItems.variantId, productVariants.id))
    .where(and(isNull(productVariants.archivedAt), sql`${products.status} <> 'archived'`, eq(productVariants.availability, 'stock'), isNotNull(productVariants.lowStockThreshold)))
    .groupBy(productVariants.id, products.id)
    .having(sql`${onHand} - ${reserved} <= ${productVariants.lowStockThreshold}`)
    .orderBy(asc(products.name));
  if (!low.length) return { groups: [], unassigned: [] };
  const ids = low.map((l) => l.variantId);
  const incoming = await db.select({ variantId: purchaseOrderLines.variantId, qty: sql<number>`sum(${purchaseOrderLines.quantityOrdered} - ${purchaseOrderLines.quantityReceived})::int` })
    .from(purchaseOrderLines).innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId))
    .where(and(inArray(purchaseOrderLines.variantId, ids), inArray(purchaseOrders.status, ['draft', ...AWAITING]))).groupBy(purchaseOrderLines.variantId);
  const links = await db.select({ variantId: supplierProducts.variantId, supplierId: supplierProducts.supplierId, supplierName: suppliers.name, cost: supplierProducts.lastUnitCost })
    .from(supplierProducts).innerJoin(suppliers, eq(suppliers.id, supplierProducts.supplierId))
    .where(and(inArray(supplierProducts.variantId, ids), eq(suppliers.isActive, true)))
    .orderBy(desc(supplierProducts.isPreferred), sql`${supplierProducts.lastReceivedAt} desc nulls last`);
  const incomingBy = new Map(incoming.map((i) => [i.variantId, i.qty]));

  const items = low.map((l) => {
    const available = l.onHand - l.reserved;
    const pending = incomingBy.get(l.variantId) ?? 0;
    const supplier = links.find((k) => k.variantId === l.variantId) ?? null;
    return {
      variantId: l.variantId, sku: l.sku, name: l.name, available, threshold: l.threshold!, incoming: pending,
      suggested: suggestedQuantity({ available, threshold: l.threshold!, incoming: pending }), supplier, lastUnitCost: supplier?.cost ?? null,
    };
  });
  const groups = new Map<string, { supplierId: string; supplierName: string; items: typeof items }>();
  for (const item of items.filter((i) => i.supplier)) {
    const key = item.supplier!.supplierId;
    if (!groups.has(key)) groups.set(key, { supplierId: key, supplierName: item.supplier!.supplierName, items: [] });
    groups.get(key)!.items.push(item);
  }
  return { groups: [...groups.values()], unassigned: items.filter((i) => !i.supplier) };
}

/** Brouillon de bon de commande à partir des propositions d'un fournisseur (quantités proposées > 0). */
export async function draftFromSuggestions(actor: Actor, supplierId: string): Promise<{ id: string; number: string }> {
  const { groups } = await reorderSuggestions(actor);
  const lines = (groups.find((g) => g.supplierId === supplierId)?.items ?? []).filter((i) => i.suggested > 0)
    .map((i) => ({ variantId: i.variantId, quantity: i.suggested, unitCost: null }));
  if (!lines.length) throw new AppError('PRECONDITION_FAILED', 'Rien à commander chez ce fournisseur : les quantités sont déjà en commande.');
  return createPurchaseOrder(actor, supplierId, lines);
}
