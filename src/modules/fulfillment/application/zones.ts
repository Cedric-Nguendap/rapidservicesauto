import 'server-only';
import { asc, eq, inArray } from 'drizzle-orm';
import { recordAudit } from '@/platform/audit';
import { getDb, type Executor } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { deleteOrDeactivate, removalMessage, type RemovalOutcome } from '@/platform/db/removal';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { quoteShipping, validateRule, type RateRule, type RateRuleType, type ShippingQuote } from '../domain/rates';
import { deliveryRateRules, deliveryZones } from '../infra/schema';

export type Zone = typeof deliveryZones.$inferSelect & { rules: RateRule[] };

export async function listZones(options: { activeOnly?: boolean } = {}, executor: Executor = getDb()): Promise<Zone[]> {
  const zones = await executor.select().from(deliveryZones)
    .where(options.activeOnly ? eq(deliveryZones.isActive, true) : undefined)
    .orderBy(asc(deliveryZones.position), asc(deliveryZones.name));
  if (!zones.length) return [];
  const rules = await executor.select().from(deliveryRateRules)
    .where(inArray(deliveryRateRules.zoneId, zones.map((z) => z.id))).orderBy(asc(deliveryRateRules.createdAt));
  return zones.map((z) => ({ ...z, rules: rules.filter((r) => r.zoneId === z.id) }));
}

/** Frais de chaque zone active pour un panier donné ; `quote` est null si la zone ne le livre pas. */
export async function quoteZones(ctx: { amount: bigint; weightG: number }, executor: Executor = getDb()) {
  return (await listZones({ activeOnly: true }, executor)).map((z) => ({
    id: z.id, name: z.name, description: z.description, areas: z.areas, quote: quoteShipping(z.rules, ctx),
  }));
}

/** Tarif d'une zone donnée, relu dans la transaction de la commande. */
export async function quoteZone(executor: Executor, zoneId: string, ctx: { amount: bigint; weightG: number }): Promise<{ name: string; quote: ShippingQuote | null } | null> {
  const zone = (await listZones({ activeOnly: true }, executor)).find((z) => z.id === zoneId);
  return zone ? { name: zone.name, quote: quoteShipping(zone.rules, ctx) } : null;
}

export interface ZoneInput { id: string | null; name: string; description: string | null; areas: string | null; isActive: boolean; position: number }

export async function saveZone(actor: Actor, input: ZoneInput): Promise<string> {
  requirePermission(actor, 'deliveries.manage');
  const { id, ...values } = input;
  try {
    return await getDb().transaction(async (tx) => {
      const [before] = id ? await tx.select().from(deliveryZones).where(eq(deliveryZones.id, id)) : [];
      if (id && !before) throw new AppError('NOT_FOUND', 'Zone introuvable.');
      const [row] = id
        ? await tx.update(deliveryZones).set(values).where(eq(deliveryZones.id, id)).returning({ id: deliveryZones.id })
        : await tx.insert(deliveryZones).values(values).returning({ id: deliveryZones.id });
      await recordAudit(tx, { actor: toAuditActor(actor), action: id ? 'delivery_zone.updated' : 'delivery_zone.created', entityType: 'delivery_zone', entityId: row!.id, before, after: values });
      return row!.id;
    });
  } catch (error) {
    if ((error as { cause?: { code?: string } }).cause?.code === '23505' || (error as { code?: string }).code === '23505') {
      throw new AppError('CONFLICT', 'Une zone porte déjà ce nom.', { fieldErrors: { name: 'Nom déjà utilisé' } });
    }
    throw error;
  }
}

export interface RateRuleInput {
  id: string | null; zoneId: string; ruleType: RateRuleType; minWeightG: number | null; maxWeightG: number | null; minAmount: bigint | null; maxAmount: bigint | null;
  fee: bigint; freeAboveAmount: bigint | null; priority: number; isActive: boolean;
}

export async function saveRateRule(actor: Actor, input: RateRuleInput): Promise<string> {
  requirePermission(actor, 'deliveries.manage');
  const fieldErrors = validateRule(input);
  if (Object.keys(fieldErrors).length) throw new AppError('VALIDATION_FAILED', 'Vérifiez la règle de tarif.', { fieldErrors });
  const { id, ...values } = input;
  // Seuls les champs utiles au type de règle sont conservés.
  const clean = {
    ...values,
    minWeightG: values.ruleType === 'by_weight' ? values.minWeightG : null, maxWeightG: values.ruleType === 'by_weight' ? values.maxWeightG : null,
    minAmount: values.ruleType === 'by_order_amount' ? values.minAmount : null, maxAmount: values.ruleType === 'by_order_amount' ? values.maxAmount : null,
  };
  return getDb().transaction(async (tx) => {
    const [zone] = await tx.select({ id: deliveryZones.id }).from(deliveryZones).where(eq(deliveryZones.id, input.zoneId));
    if (!zone) throw new AppError('NOT_FOUND', 'Zone introuvable.');
    const [before] = id ? await tx.select().from(deliveryRateRules).where(eq(deliveryRateRules.id, id)) : [];
    if (id && before?.zoneId !== input.zoneId) throw new AppError('NOT_FOUND', 'Règle introuvable.');
    const [row] = id
      ? await tx.update(deliveryRateRules).set(clean).where(eq(deliveryRateRules.id, id)).returning({ id: deliveryRateRules.id })
      : await tx.insert(deliveryRateRules).values(clean).returning({ id: deliveryRateRules.id });
    await recordAudit(tx, { actor: toAuditActor(actor), action: id ? 'delivery_rate.updated' : 'delivery_rate.created', entityType: 'delivery_zone', entityId: input.zoneId, before, after: clean });
    return row!.id;
  });
}

export async function deleteRateRule(actor: Actor, id: string): Promise<void> {
  requirePermission(actor, 'deliveries.manage');
  await getDb().transaction(async (tx) => {
    const [row] = await tx.delete(deliveryRateRules).where(eq(deliveryRateRules.id, id)).returning();
    if (!row) throw new AppError('NOT_FOUND', 'Règle introuvable.');
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'delivery_rate.deleted', entityType: 'delivery_zone', entityId: row.zoneId, before: row });
  });
}

/** Supprime une zone jamais utilisée par une commande (avec ses tarifs) ; sinon la désactive (plus proposée au paiement). */
export async function deleteZone(actor: Actor, id: string): Promise<{ outcome: RemovalOutcome; message: string }> {
  requirePermission(actor, 'deliveries.manage');
  return getDb().transaction(async (tx) => {
    const [zone] = await tx.select().from(deliveryZones).where(eq(deliveryZones.id, id)).for('update');
    if (!zone) throw new AppError('NOT_FOUND', 'Zone introuvable.');
    const outcome = await deleteOrDeactivate(tx, deliveryZones, id);
    await recordAudit(tx, { actor: toAuditActor(actor), action: outcome === 'deleted' ? 'delivery_zone.deleted' : 'delivery_zone.deactivated', entityType: 'delivery_zone', entityId: id, before: { name: zone.name } });
    return { outcome, message: removalMessage(outcome, `Zone « ${zone.name} »`, 'des commandes y ont été livrées ; elle n’est plus proposée aux clients', true) };
  });
}
