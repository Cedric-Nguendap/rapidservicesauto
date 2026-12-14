import 'server-only';
import { and, asc, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { productVariants, products } from '@/modules/catalog/infra/schema';
import { recordAudit } from '@/platform/audit';
import { getDb } from '@/platform/db/client';
import { contains, pgErrorCode } from '@/platform/db/helpers';
import { deleteOrArchive, type RemovalOutcome } from '@/platform/db/removal';
import { AppError } from '@/platform/errors';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { normalizeCode } from '../domain/purchasing';
import { purchaseOrders, supplierProducts, suppliers } from '../infra/schema';

export interface SupplierInput {
  id: string | null;
  code: string;
  name: string;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  taxId: string | null;
  paymentTerms: string | null;
  leadTimeDays: number | null;
  notes: string | null;
  isActive: boolean;
}

/** Crée ou modifie un fournisseur. Le code est unique (comparaison en majuscules). */
export async function saveSupplier(actor: Actor, input: SupplierInput): Promise<string> {
  requirePermission(actor, 'purchasing.manage');
  const code = normalizeCode(input.code);
  if (!code) throw new AppError('VALIDATION_FAILED', 'Code fournisseur obligatoire.', { fieldErrors: { code: 'Lettres et chiffres' } });
  const values = { ...input, code, name: input.name.trim() };
  try {
    return await getDb().transaction(async (tx) => {
      let id = input.id;
      if (id) {
        const [before] = await tx.select().from(suppliers).where(eq(suppliers.id, id)).for('update');
        if (!before) throw new AppError('NOT_FOUND', 'Fournisseur introuvable.');
        const { id: _, ...changes } = values;
        await tx.update(suppliers).set(changes).where(eq(suppliers.id, id));
        await recordAudit(tx, { actor: toAuditActor(actor), action: 'supplier.updated', entityType: 'supplier', entityId: id, before: { name: before.name, isActive: before.isActive }, after: { name: values.name, isActive: values.isActive } });
      } else {
        const { id: _, ...insert } = values;
        const [row] = await tx.insert(suppliers).values(insert).returning({ id: suppliers.id });
        id = row!.id;
        await recordAudit(tx, { actor: toAuditActor(actor), action: 'supplier.created', entityType: 'supplier', entityId: id, after: { code, name: values.name } });
      }
      return id;
    });
  } catch (error) {
    if (pgErrorCode(error) === '23505') throw new AppError('CONFLICT', `Le code ${code} est déjà utilisé.`, { fieldErrors: { code: 'Déjà utilisé' } });
    throw error;
  }
}

export async function listSuppliers(actor: Actor, { q, includeInactive = false }: { q?: string; includeInactive?: boolean } = {}) {
  requirePermission(actor, 'purchasing.read', 'purchasing.manage');
  const term = q?.trim();
  return getDb().select({
    id: suppliers.id, code: suppliers.code, name: suppliers.name, phone: suppliers.phone, email: suppliers.email, isActive: suppliers.isActive,
    leadTimeDays: suppliers.leadTimeDays,
    openOrders: sql<number>`(select count(*) from purchase_orders o where o.supplier_id = ${suppliers.id} and o.status in ('draft', 'sent', 'partially_received'))::int`,
  }).from(suppliers)
    .where(and(includeInactive ? undefined : eq(suppliers.isActive, true), term ? or(ilike(suppliers.name, contains(term)), ilike(suppliers.code, contains(term))) : undefined))
    .orderBy(asc(suppliers.name));
}

/** Fiche fournisseur : coordonnées, articles déjà achetés (dernier prix), derniers bons de commande. */
export async function getSupplier(actor: Actor, id: string) {
  requirePermission(actor, 'purchasing.read', 'purchasing.manage');
  const db = getDb();
  const [supplier] = await db.select().from(suppliers).where(eq(suppliers.id, id));
  if (!supplier) return null;
  const items = await db.select({
    variantId: supplierProducts.variantId, supplierSku: supplierProducts.supplierSku, lastUnitCost: supplierProducts.lastUnitCost,
    lastReceivedAt: supplierProducts.lastReceivedAt, isPreferred: supplierProducts.isPreferred, sku: productVariants.sku,
    name: sql<string>`${products.name} || coalesce(' · ' || ${productVariants.label}, '')`,
  }).from(supplierProducts).innerJoin(productVariants, eq(productVariants.id, supplierProducts.variantId)).innerJoin(products, eq(products.id, productVariants.productId))
    .where(eq(supplierProducts.supplierId, id)).orderBy(asc(products.name));
  const orders = await db.select({
    id: purchaseOrders.id, number: purchaseOrders.number, status: purchaseOrders.status, totalAmount: purchaseOrders.totalAmount, createdAt: purchaseOrders.createdAt,
  }).from(purchaseOrders).where(eq(purchaseOrders.supplierId, id)).orderBy(desc(purchaseOrders.createdAt)).limit(20);
  return { ...supplier, items, orders };
}

/** Fournisseur habituel d'un article : celui qui sert en priorité les propositions de réapprovisionnement. */
export async function setPreferredSupplier(actor: Actor, supplierId: string, variantId: string): Promise<void> {
  requirePermission(actor, 'purchasing.manage');
  await getDb().transaction(async (tx) => {
    const [link] = await tx.select().from(supplierProducts).where(and(eq(supplierProducts.supplierId, supplierId), eq(supplierProducts.variantId, variantId))).for('update');
    if (!link) throw new AppError('NOT_FOUND', 'Cet article n’a jamais été acheté chez ce fournisseur.');
    await tx.update(supplierProducts).set({ isPreferred: false }).where(eq(supplierProducts.variantId, variantId));
    await tx.update(supplierProducts).set({ isPreferred: true }).where(and(eq(supplierProducts.supplierId, supplierId), eq(supplierProducts.variantId, variantId)));
  });
}

/**
 * Supprime un fournisseur sans bon de commande (ses tarifs mémorisés avec) ; sinon le désactive :
 * plus proposé pour les nouveaux bons, historique des achats conservé.
 */
export async function deleteSupplier(actor: Actor, id: string): Promise<{ outcome: RemovalOutcome; message: string }> {
  requirePermission(actor, 'purchasing.manage');
  return getDb().transaction(async (tx) => {
    const [supplier] = await tx.select().from(suppliers).where(eq(suppliers.id, id)).for('update');
    if (!supplier) throw new AppError('NOT_FOUND', 'Fournisseur introuvable.');
    const outcome = await deleteOrArchive(tx, async (sp) => {
      await sp.delete(supplierProducts).where(eq(supplierProducts.supplierId, id));
      await sp.delete(suppliers).where(eq(suppliers.id, id));
    }, async () => {
      await tx.update(suppliers).set({ isActive: false }).where(eq(suppliers.id, id));
    });
    await recordAudit(tx, { actor: toAuditActor(actor), action: outcome === 'deleted' ? 'supplier.deleted' : 'supplier.archived', entityType: 'supplier', entityId: id, before: { code: supplier.code, name: supplier.name } });
    return {
      outcome,
      message: outcome === 'deleted' ? `Fournisseur « ${supplier.name} » supprimé.` : `Fournisseur « ${supplier.name} » désactivé : ses bons de commande restent dans l’historique.`,
    };
  });
}
