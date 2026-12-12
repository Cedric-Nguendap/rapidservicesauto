import 'server-only';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { getVariantOptions } from '@/modules/catalog';
import { applyMovement, availableQuantities, consumeReservations, releaseReservations, reserveStock } from '@/modules/inventory';
import { recordAudit } from '@/platform/audit';
import { getDb, type Transaction } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { interventionParts, interventions } from '../infra/schema';
import { assertOpen, isManager, lockIntervention } from './access';

type Part = typeof interventionParts.$inferSelect;
type Intervention = typeof interventions.$inferSelect;
const SOURCE = 'intervention_part' as const;

export const PART_STATUSES = { planned: 'À réserver', reserved: 'Réservée', consumed: 'Posée', returned: 'Rendue au stock', cancelled: 'Annulée' } as const;

/** Verrouille l'intervention puis la pièce (toujours dans cet ordre : pas d'interblocage). */
async function lockPart(tx: Transaction, actor: Actor, partId: string): Promise<{ part: Part; intervention: Intervention }> {
  const [found] = await tx.select({ interventionId: interventionParts.interventionId }).from(interventionParts).where(eq(interventionParts.id, partId));
  if (!found) throw new AppError('NOT_FOUND', 'Pièce introuvable.');
  const intervention = await lockIntervention(tx, actor, found.interventionId);
  const [part] = await tx.select().from(interventionParts).where(eq(interventionParts.id, partId)).for('update');
  return { part: part!, intervention };
}

/** Réserve si le stock le permet ; sinon la pièce reste « à réserver » (à commander). */
async function tryReserve(tx: Transaction, part: Pick<Part, 'id' | 'variantId' | 'quantity'>): Promise<'reserved' | 'planned'> {
  if (!part.variantId) return 'planned';
  const available = (await availableQuantities(tx, [part.variantId])).get(part.variantId) ?? 0;
  if (available < part.quantity) return 'planned';
  await reserveStock(tx, SOURCE, [{ variantId: part.variantId, quantity: part.quantity, sourceId: part.id }]);
  await tx.update(interventionParts).set({ status: 'reserved' }).where(eq(interventionParts.id, part.id));
  return 'reserved';
}

export interface PartInput {
  variantId: string | null;
  quantity: number;
  /** Pièce hors catalogue : désignation et prix saisis par le responsable. */
  description?: string | null;
  unitPrice?: bigint | null;
}

/** Ajoute une pièce ; un article du catalogue est réservé tout de suite si le stock le permet. */
export async function addPart(actor: Actor, interventionId: string, input: PartInput): Promise<'reserved' | 'planned'> {
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 999) throw new AppError('VALIDATION_FAILED', 'Quantité invalide.', { fieldErrors: { quantity: 'Entre 1 et 999' } });
  const variant = input.variantId ? (await getVariantOptions([input.variantId])).get(input.variantId) : null;
  if (input.variantId && !variant) throw new AppError('VALIDATION_FAILED', 'Article introuvable dans le catalogue.');
  if (!variant) {
    requirePermission(actor, 'interventions.manage');
    if (!input.description?.trim() || input.unitPrice == null || input.unitPrice < 0n) {
      throw new AppError('VALIDATION_FAILED', 'Pièce hors catalogue : désignation et prix obligatoires.', { fieldErrors: { description: 'Obligatoire' } });
    }
  }
  return getDb().transaction(async (tx) => {
    const intervention = await lockIntervention(tx, actor, interventionId);
    assertOpen(intervention);
    const [part] = await tx.insert(interventionParts).values({
      interventionId, variantId: variant?.id ?? null, description: variant?.name ?? input.description!.trim(), sku: variant?.sku ?? null,
      quantity: input.quantity, unitPrice: variant ? BigInt(variant.price) : input.unitPrice!, addedBy: actor.userId,
    }).returning();
    const status = await tryReserve(tx, part!);
    await recordAudit(tx, {
      actor: toAuditActor(actor), action: 'intervention.part_added', entityType: 'intervention', entityId: interventionId,
      after: { partId: part!.id, variantId: part!.variantId, quantity: part!.quantity, status },
    });
    return status;
  });
}

/** Pièces des lignes « pièce » d'un devis accepté, au prix convenu avec le client. */
export async function partsFromQuote(
  tx: Transaction, interventionId: string, lines: { lineType: string; description: string; quantity: string; unitPrice: bigint; variantId: string | null }[], by: string | null,
) {
  const variants = await getVariantOptions(lines.flatMap((l) => (l.lineType === 'part' && l.variantId ? [l.variantId] : [])));
  for (const l of lines.filter((x) => x.lineType === 'part')) {
    const variant = l.variantId ? variants.get(l.variantId) : undefined;
    const [part] = await tx.insert(interventionParts).values({
      interventionId, variantId: variant?.id ?? null, description: l.description, sku: variant?.sku ?? null,
      // Le stock se compte à l'unité : une quantité décimale du devis est arrondie à l'unité supérieure.
      quantity: Math.max(1, Math.ceil(Number(l.quantity))), unitPrice: l.unitPrice, addedBy: by,
    }).returning();
    await tryReserve(tx, part!);
  }
}

/** Nouvelle tentative de réservation (après une réception de marchandise). */
export async function reservePart(actor: Actor, partId: string): Promise<void> {
  await getDb().transaction(async (tx) => {
    const { part, intervention } = await lockPart(tx, actor, partId);
    assertOpen(intervention);
    if (part.status !== 'planned' || !part.variantId) throw new AppError('PRECONDITION_FAILED', 'Cette pièce n’est pas à réserver.');
    if ((await tryReserve(tx, part)) === 'planned') throw new AppError('CONFLICT', 'Stock insuffisant : la pièce reste à commander.');
  });
}

/** La pièce est posée : sortie de stock unique, quel que soit le nombre de clics ou de réessais. */
export async function consumePart(actor: Actor, partId: string): Promise<void> {
  await getDb().transaction(async (tx) => {
    const { part, intervention } = await lockPart(tx, actor, partId);
    assertOpen(intervention);
    if (part.status === 'consumed') return;
    if (part.status !== 'planned' && part.status !== 'reserved') throw new AppError('PRECONDITION_FAILED', 'Cette pièce ne peut plus être posée.');
    if (part.variantId) {
      if (part.status === 'planned' && (await tryReserve(tx, part)) === 'planned') {
        throw new AppError('CONFLICT', 'Stock insuffisant : réceptionnez la pièce avant de la poser.');
      }
      await consumeReservations(tx, SOURCE, [part.id], { type: 'intervention', reference: intervention.number, performedBy: actor.userId });
    }
    await tx.update(interventionParts).set({ status: 'consumed', consumedBy: actor.userId, consumedAt: new Date() }).where(eq(interventionParts.id, part.id));
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'intervention.part_consumed', entityType: 'intervention', entityId: intervention.id, after: { partId, quantity: part.quantity } });
  });
}

/** Pièce sortie mais non utilisée : elle revient en stock (mouvement d'entrée unique). */
export async function returnPart(actor: Actor, partId: string, reason: string | null): Promise<void> {
  await getDb().transaction(async (tx) => {
    const { part, intervention } = await lockPart(tx, actor, partId);
    assertOpen(intervention);
    if (part.status !== 'consumed') throw new AppError('PRECONDITION_FAILED', 'Seule une pièce posée peut être rendue au stock.');
    if (part.variantId) {
      await applyMovement(tx, {
        variantId: part.variantId, type: 'intervention', quantity: part.quantity, reference: intervention.number,
        reason: reason ?? 'Pièce non utilisée', performedBy: actor.userId, idempotencyKey: `${SOURCE}:${part.id}:return`,
      });
    }
    await tx.update(interventionParts).set({ status: 'returned' }).where(eq(interventionParts.id, part.id));
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'intervention.part_returned', entityType: 'intervention', entityId: intervention.id, after: { partId }, reason: reason ?? undefined });
  });
}

/** Retire une pièce non posée ; sa réservation est libérée. */
export async function cancelPart(actor: Actor, partId: string): Promise<void> {
  await getDb().transaction(async (tx) => {
    const { part, intervention } = await lockPart(tx, actor, partId);
    assertOpen(intervention);
    if (part.status !== 'planned' && part.status !== 'reserved') throw new AppError('PRECONDITION_FAILED', 'Une pièce posée se rend au stock, elle ne s’annule pas.');
    if (!isManager(actor) && part.addedBy !== actor.userId) throw new AppError('FORBIDDEN', 'Seul le responsable retire une pièce ajoutée par un autre.');
    if (part.status === 'reserved') await releaseReservations(tx, SOURCE, [part.id]);
    await tx.update(interventionParts).set({ status: 'cancelled' }).where(eq(interventionParts.id, part.id));
  });
}

/** Annulation de l'intervention : toutes les pièces non posées sont libérées. */
export async function releaseAllParts(tx: Transaction, interventionId: string): Promise<void> {
  const open = await tx.select({ id: interventionParts.id }).from(interventionParts)
    .where(and(eq(interventionParts.interventionId, interventionId), inArray(interventionParts.status, ['planned', 'reserved'])));
  if (!open.length) return;
  await releaseReservations(tx, SOURCE, open.map((p) => p.id));
  await tx.update(interventionParts).set({ status: 'cancelled' }).where(inArray(interventionParts.id, open.map((p) => p.id)));
}

/** Pièces encore en suspens (ni posées, ni annulées) : elles bloquent la fin des travaux. */
export async function pendingParts(tx: Transaction, interventionId: string): Promise<number> {
  const rows = await tx.select({ id: interventionParts.id }).from(interventionParts)
    .where(and(eq(interventionParts.interventionId, interventionId), inArray(interventionParts.status, ['planned', 'reserved'])));
  return rows.length;
}

export const listParts = (interventionId: string) =>
  getDb().select().from(interventionParts).where(eq(interventionParts.interventionId, interventionId)).orderBy(asc(interventionParts.createdAt));
