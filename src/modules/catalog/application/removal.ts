import 'server-only';
import { count, eq, inArray, sql } from 'drizzle-orm';
import { deleteMedia } from '@/modules/media';
import { recordAudit } from '@/platform/audit';
import { getDb } from '@/platform/db/client';
import { deleteOrArchive, type RemovalOutcome } from '@/platform/db/removal';
import { AppError } from '@/platform/errors';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { categories, productBrands, productImages, products, productVariants } from '../infra/schema';

const idList = (ids: string[]) => sql.join(ids.map((id) => sql`${id}`), sql`, `);

/**
 * Supprime un produit jamais vendu, acheté, devisé ni mouvementé en stock (avec ses variantes, paniers,
 * alertes et tarifs fournisseurs) ; sinon l'archive : retiré de la boutique et des listes, conservé dans l'historique.
 */
export async function deleteProduct(actor: Actor, id: string): Promise<{ outcome: RemovalOutcome; message: string }> {
  requirePermission(actor, 'catalog.manage');
  let mediaIds: string[] = [];
  const result = await getDb().transaction(async (tx) => {
    const [product] = await tx.select().from(products).where(eq(products.id, id)).for('update');
    if (!product) throw new AppError('NOT_FOUND', 'Produit introuvable.');
    const variantIds = (await tx.select({ id: productVariants.id }).from(productVariants).where(eq(productVariants.productId, id))).map((v) => v.id);
    mediaIds = (await tx.select({ id: productImages.mediaId }).from(productImages).where(eq(productImages.productId, id))).map((i) => i.id);
    const outcome = await deleteOrArchive(tx, async (sp) => {
      if (variantIds.length) {
        // Données « de passage » sans valeur d'historique : paniers, alertes de retour en stock, tarifs fournisseurs, fiches de stock vides.
        for (const table of ['cart_items', 'back_in_stock_alerts', 'supplier_products', 'inventory_items']) {
          await sp.execute(sql`delete from ${sql.identifier(table)} where variant_id in (${idList(variantIds)})`);
        }
        await sp.delete(productVariants).where(inArray(productVariants.id, variantIds));
      }
      await sp.delete(products).where(eq(products.id, id));
    }, async () => {
      await tx.update(products).set({ status: 'archived', isFeatured: false }).where(eq(products.id, id));
    });
    await recordAudit(tx, { actor: toAuditActor(actor), action: outcome === 'deleted' ? 'product.deleted' : 'product.archived', entityType: 'product', entityId: id, before: { name: product.name, status: product.status } });
    return {
      outcome,
      message: outcome === 'deleted'
        ? `Produit « ${product.name} » supprimé.`
        : `Produit « ${product.name} » archivé : il figure dans l’historique (commandes, stock ou achats). Il n’est plus visible en boutique ni dans les listes.`,
    };
  });
  // Photos d'un produit réellement supprimé : effacées du stockage (après validation de la suppression).
  if (result.outcome === 'deleted') for (const mediaId of mediaIds) await deleteMedia(mediaId);
  return result;
}

/** Supprime une catégorie vide. Une catégorie qui contient des produits ou des sous-catégories est refusée, avec le détail. */
export async function deleteCategory(actor: Actor, id: string): Promise<{ outcome: RemovalOutcome; message: string }> {
  requirePermission(actor, 'catalog.manage');
  return getDb().transaction(async (tx) => {
    const [category] = await tx.select().from(categories).where(eq(categories.id, id)).for('update');
    if (!category) throw new AppError('NOT_FOUND', 'Catégorie introuvable.');
    const [{ n: children } = { n: 0 }] = await tx.select({ n: count() }).from(categories).where(eq(categories.parentId, id));
    const [{ n: items } = { n: 0 }] = await tx.select({ n: count() }).from(products).where(eq(products.categoryId, id));
    if (children || items) {
      const parts = [items ? `${items} produit${items > 1 ? 's' : ''} (archivés compris)` : null, children ? `${children} sous-catégorie${children > 1 ? 's' : ''}` : null].filter(Boolean);
      throw new AppError('CONFLICT', `« ${category.name} » contient ${parts.join(' et ')} : déplacez-les d’abord, ou masquez la catégorie (décochez « Active »).`);
    }
    await tx.delete(categories).where(eq(categories.id, id));
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'category.deleted', entityType: 'category', entityId: id, before: { name: category.name } });
    return { outcome: 'deleted' as const, message: `Catégorie « ${category.name} » supprimée.` };
  });
}

/** Supprime une marque sans produit ; sinon la masque (elle reste affichée sur les produits existants). */
export async function deleteBrand(actor: Actor, id: string): Promise<{ outcome: RemovalOutcome; message: string }> {
  requirePermission(actor, 'catalog.manage');
  return getDb().transaction(async (tx) => {
    const [brand] = await tx.select().from(productBrands).where(eq(productBrands.id, id)).for('update');
    if (!brand) throw new AppError('NOT_FOUND', 'Marque introuvable.');
    const outcome = await deleteOrArchive(tx, async (sp) => { await sp.delete(productBrands).where(eq(productBrands.id, id)); },
      async () => { await tx.update(productBrands).set({ isActive: false }).where(eq(productBrands.id, id)); });
    await recordAudit(tx, { actor: toAuditActor(actor), action: outcome === 'deleted' ? 'brand.deleted' : 'brand.archived', entityType: 'brand', entityId: id, before: { name: brand.name } });
    return { outcome, message: outcome === 'deleted' ? `Marque « ${brand.name} » supprimée.` : `Marque « ${brand.name} » désactivée : des produits l’utilisent encore.` };
  });
}
