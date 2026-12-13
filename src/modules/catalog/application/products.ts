import 'server-only';
import { and, asc, count, desc, eq, ilike, inArray, isNull, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { deleteMedia, publicMediaUrl, storeImage } from '@/modules/media';
import { mediaAssets } from '@/modules/media/infra/schema';
import { variantOffers } from '@/modules/pricing/infra/schema';
import { recordAudit } from '@/platform/audit';
import { getDb, type Transaction } from '@/platform/db/client';
import { contains, pgErrorCode, uniqueSlug } from '@/platform/db/helpers';
import { AppError } from '@/platform/errors';
import { cleanHtml } from '@/platform/html';
import { uuidv7 } from '@/platform/ids';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { normalizeReference, type Availability, type Axle, type Condition, type PublicationStatus } from '../domain/rules';
import {
  categories, productBrands, productCompatibilities, productImages, productOemReferences, productRelations, products, productVariants, type ProductSpec,
} from '../infra/schema';

export interface VariantInput {
  id: string | null; sku: string; barcode: string | null; label: string | null; price: bigint; salePrice: bigint | null;
  saleStartsAt: Date | null; saleEndsAt: Date | null; availability: Availability; leadTimeDays: number | null;
  lowStockThreshold: number | null; weightG: number | null;
}
export interface CompatibilityInput {
  makeId: string; modelId: string | null; engineId: string | null; yearFrom: number | null; yearTo: number | null; notes: string | null; verified: boolean;
}
export interface ProductInput {
  id: string | null; name: string; shortDescription: string | null; description: string | null; categoryId: string; brandId: string | null;
  condition: Condition; axle: Axle | null; isUniversal: boolean; warranty: string | null; specs: ProductSpec[]; status: PublicationStatus;
  isFeatured: boolean; newUntil: Date | null; variants: VariantInput[]; oemNumbers: string[]; compatibilities: CompatibilityInput[];
  relations: { relatedId: string; type: 'related' | 'complementary' | 'substitute' }[];
}

/** Index plein texte : nom et références avant marque et description. Recalculé à chaque enregistrement. */
export async function refreshSearch(tx: Transaction, productId: string) {
  await tx.execute(sql`
    update products p set search_vector =
      setweight(to_tsvector('french', unaccent(p.name)), 'A') ||
      setweight(to_tsvector('simple', coalesce((select string_agg(v.sku, ' ') from product_variants v where v.product_id = p.id), '')), 'A') ||
      setweight(to_tsvector('simple', coalesce((select string_agg(o.number || ' ' || o.normalized, ' ') from product_oem_references o where o.product_id = p.id), '')), 'A') ||
      setweight(to_tsvector('simple', unaccent(coalesce((select b.name from product_brands b where b.id = p.brand_id), ''))), 'B') ||
      setweight(to_tsvector('french', unaccent(coalesce((select string_agg(c.name, ' ') from categories c join categories leaf on leaf.id = p.category_id and c.id = any(leaf.path)), ''))), 'B') ||
      setweight(to_tsvector('french', unaccent(coalesce(p.short_description, '') || ' ' || regexp_replace(coalesce(p.description, ''), '<[^>]+>', ' ', 'g'))), 'D')
    where p.id = ${productId}`);
}

export async function saveProduct(actor: Actor, input: ProductInput): Promise<string> {
  requirePermission(actor, 'catalog.manage');
  if (!input.variants.length) throw new AppError('VALIDATION_FAILED', 'Un produit a au moins une référence (SKU).');
  const skus = input.variants.map((v) => v.sku.trim().toUpperCase());
  if (new Set(skus).size !== skus.length) throw new AppError('VALIDATION_FAILED', 'Le même SKU est saisi deux fois.');
  if (input.variants.length > 1 && input.variants.some((v) => !v.label)) {
    throw new AppError('VALIDATION_FAILED', 'Donnez un nom à chaque déclinaison (par ex. « 5 L »).');
  }
  for (const v of input.variants) {
    if (v.salePrice !== null && v.salePrice >= v.price) throw new AppError('VALIDATION_FAILED', `Le prix promotionnel de ${v.sku} doit être inférieur au prix normal.`);
  }
  try {
    return await getDb().transaction((tx) => writeProduct(tx, actor, input));
  } catch (error) {
    if (pgErrorCode(error) === '23505') throw new AppError('CONFLICT', 'Un de ces SKU est déjà utilisé par un autre produit.');
    throw error;
  }
}

export async function writeProduct(tx: Transaction, actor: Actor, input: ProductInput): Promise<string> {
  const id = input.id ?? uuidv7();
  const [before] = input.id ? await tx.select().from(products).where(eq(products.id, id)).for('update') : [];
  if (input.id && !before) throw new AppError('NOT_FOUND', 'Produit introuvable.');
  const values = {
    name: input.name, shortDescription: input.shortDescription, description: cleanHtml(input.description), categoryId: input.categoryId,
    brandId: input.brandId, condition: input.condition, axle: input.axle, isUniversal: input.isUniversal, warranty: input.warranty,
    specs: input.specs.filter((s) => s.label && s.value), status: input.status, isFeatured: input.isFeatured, newUntil: input.newUntil,
    publishedAt: before?.publishedAt ?? (input.status === 'published' ? new Date() : null),
  };
  if (before) await tx.update(products).set(values).where(eq(products.id, id));
  else await tx.insert(products).values({ id, slug: await uniqueSlug(tx, products, input.name), ...values });

  const previousVariants = await tx.select().from(productVariants).where(eq(productVariants.productId, id));
  const kept: string[] = [];
  for (const [position, { id: variantId, ...variant }] of input.variants.entries()) {
    const row = { ...variant, sku: variant.sku.trim().toUpperCase(), position, archivedAt: null };
    if (variantId && previousVariants.some((v) => v.id === variantId)) {
      await tx.update(productVariants).set(row).where(eq(productVariants.id, variantId));
      kept.push(variantId);
    } else {
      const [created] = await tx.insert(productVariants).values({ ...row, productId: id }).returning({ id: productVariants.id });
      kept.push(created!.id);
    }
  }
  // Une variante retirée est archivée, jamais supprimée : l'historique des commandes y fait référence.
  await tx.update(productVariants).set({ archivedAt: new Date() })
    .where(and(eq(productVariants.productId, id), notInArray(productVariants.id, kept), isNull(productVariants.archivedAt)));

  await tx.delete(productOemReferences).where(eq(productOemReferences.productId, id));
  const oem = [...new Map(input.oemNumbers.map((n) => [normalizeReference(n), n.trim()] as const)).entries()].filter(([n]) => n);
  if (oem.length) await tx.insert(productOemReferences).values(oem.map(([normalized, number]) => ({ productId: id, number, normalized })));

  await tx.delete(productCompatibilities).where(eq(productCompatibilities.productId, id));
  if (input.compatibilities.length) {
    await tx.insert(productCompatibilities).values(input.compatibilities.map(({ verified, ...c }) => ({
      ...c, productId: id, status: verified ? ('verified' as const) : ('unverified' as const), verifiedBy: verified ? actor.userId : null, verifiedAt: verified ? new Date() : null,
    })));
  }
  await tx.delete(productRelations).where(eq(productRelations.productId, id));
  const relations = input.relations.filter((r) => r.relatedId !== id);
  if (relations.length) await tx.insert(productRelations).values(relations.map((r) => ({ ...r, productId: id }))).onConflictDoNothing();

  await refreshSearch(tx, id);
  const prices = (list: { sku: string; price: bigint; salePrice: bigint | null }[]) => list.map((v) => ({ sku: v.sku, price: v.price.toString(), salePrice: v.salePrice?.toString() ?? null }));
  await recordAudit(tx, {
    actor: toAuditActor(actor), action: before ? 'product.updated' : 'product.created', entityType: 'product', entityId: id,
    before: before && { name: before.name, status: before.status, variants: prices(previousVariants.filter((v) => !v.archivedAt)) },
    after: { name: input.name, status: input.status, variants: prices(input.variants) },
  });
  return id;
}

export async function getProductForEdit(actor: Actor, id: string) {
  requirePermission(actor, 'catalog.read');
  const db = getDb();
  const [product] = await db.select().from(products).where(eq(products.id, id));
  if (!product) return null;
  const [variants, oem, compatibilities, relations, images] = await Promise.all([
    db.select().from(productVariants).where(and(eq(productVariants.productId, id), isNull(productVariants.archivedAt))).orderBy(asc(productVariants.position)),
    db.select().from(productOemReferences).where(eq(productOemReferences.productId, id)),
    db.select().from(productCompatibilities).where(eq(productCompatibilities.productId, id)),
    db.select({ relatedId: productRelations.relatedId, type: productRelations.type, name: products.name }).from(productRelations).innerJoin(products, eq(products.id, productRelations.relatedId)).where(eq(productRelations.productId, id)),
    listImages(id),
  ]);
  return { ...product, variants, oemNumbers: oem.map((o) => o.number), compatibilities, relations, images };
}

const listImages = async (productId: string) => {
  const rows = await getDb().select({ id: productImages.id, alt: productImages.alt, key: mediaAssets.objectKey }).from(productImages)
    .innerJoin(mediaAssets, eq(mediaAssets.id, productImages.mediaId)).where(eq(productImages.productId, productId)).orderBy(asc(productImages.position), asc(productImages.id));
  return rows.map((r) => ({ id: r.id, alt: r.alt, url: publicMediaUrl(r.key)! }));
};

export async function addProductImages(actor: Actor, productId: string, files: File[]) {
  requirePermission(actor, 'catalog.manage');
  const [product] = await getDb().select({ name: products.name, n: sql<number>`(select coalesce(max(position), -1) + 1 from product_images where product_id = "products"."id")::int` }).from(products).where(eq(products.id, productId));
  if (!product) throw new AppError('NOT_FOUND', 'Produit introuvable.');
  for (const [i, file] of files.entries()) {
    const media = await storeImage(file, 'produits', actor.userId);
    await getDb().insert(productImages).values({ productId, mediaId: media.id, alt: product.name, position: product.n + i });
  }
}

export async function updateProductImage(actor: Actor, imageId: string, action: 'first' | 'delete' | 'alt', alt?: string) {
  requirePermission(actor, 'catalog.manage');
  await getDb().transaction(async (tx) => {
    const [image] = await tx.select().from(productImages).where(eq(productImages.id, imageId));
    if (!image) throw new AppError('NOT_FOUND', 'Image introuvable.');
    if (action === 'alt') await tx.update(productImages).set({ alt: alt || image.alt }).where(eq(productImages.id, imageId));
    if (action === 'first') await tx.update(productImages).set({ position: sql`case when ${productImages.id} = ${imageId} then 0 else ${productImages.position} + 1 end` }).where(eq(productImages.productId, image.productId));
    if (action === 'delete') {
      await tx.delete(productImages).where(eq(productImages.id, imageId));
      await deleteMedia(image.mediaId, tx);
    }
  });
}

export async function listProducts(
  actor: Actor,
  { q, status, categoryId, page = 1, pageSize = 30 }: { q?: string; status?: PublicationStatus; categoryId?: string; page?: number; pageSize?: number },
) {
  requirePermission(actor, 'catalog.read');
  const where: SQL[] = [status ? eq(products.status, status) : sql`${products.status} <> 'archived'`];
  if (categoryId) where.push(sql`${products.categoryId} in (select id from categories where path @> array[${categoryId}]::uuid[])`);
  if (q) {
    where.push(or(
      ilike(products.name, contains(q)),
      sql`exists (select 1 from product_variants v where v.product_id = ${products.id} and (v.sku ilike ${contains(q)} or v.barcode = ${q}))`,
      sql`exists (select 1 from product_oem_references o where o.product_id = ${products.id} and o.normalized like ${contains(normalizeReference(q) || '-')})`,
    )!);
  }
  const db = getDb();
  const [rows, [total]] = await Promise.all([
    db.select({
      id: products.id, name: products.name, slug: products.slug, status: products.status, category: categories.name, brand: productBrands.name, updatedAt: products.updatedAt,
      sku: sql<string>`(select string_agg(v.sku, ', ' order by v.position) from product_variants v where v.product_id = "products"."id" and v.archived_at is null)`,
      minPrice: sql<string | null>`(select min(o.final_price)::text from variant_offers o where o.product_id = "products"."id")`,
      available: sql<number>`(select coalesce(sum(o.available), 0)::int from variant_offers o where o.product_id = "products"."id")`,
      imageKey: sql<string | null>`(select m.object_key from product_images i join media_assets m on m.id = i.media_id where i.product_id = "products"."id" order by i.position limit 1)`,
    })
      .from(products).innerJoin(categories, eq(categories.id, products.categoryId)).leftJoin(productBrands, eq(productBrands.id, products.brandId))
      .where(and(...where)).orderBy(desc(products.updatedAt)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ n: count() }).from(products).where(and(...where)),
  ]);
  return { rows: rows.map(({ imageKey, ...r }) => ({ ...r, imageUrl: publicMediaUrl(imageKey) })), total: total!.n, pageCount: Math.ceil(total!.n / pageSize) };
}

export interface VariantOption {
  id: string; productId: string; name: string; sku: string; price: string; available: number;
}

/** Recherche rapide d'articles pour les formulaires du personnel (commande, devis, atelier, achats). */
export async function searchVariants(actor: Actor, q: string, limit = 12): Promise<VariantOption[]> {
  requirePermission(actor, 'catalog.read', 'stock.read', 'quotes.manage', 'interventions.assigned', 'interventions.manage', 'orders.manage', 'purchasing.manage');
  const term = q.trim();
  if (term.length < 2) return [];
  return getDb()
    .select({
      id: productVariants.id, productId: products.id, sku: productVariants.sku,
      name: sql<string>`${products.name} || coalesce(' · ' || ${productVariants.label}, '')`,
      price: sql<string>`${variantOffers.finalPrice}::text`, available: variantOffers.available,
    })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .innerJoin(variantOffers, eq(variantOffers.variantId, productVariants.id))
    .where(and(isNull(productVariants.archivedAt), sql`${products.status} <> 'archived'`, or(
      ilike(products.name, contains(term)), ilike(productVariants.sku, contains(term)), eq(productVariants.barcode, term),
      sql`exists (select 1 from product_oem_references o where o.product_id = ${products.id} and o.normalized like ${contains(normalizeReference(term) || '-')})`,
    )))
    .orderBy(asc(products.name)).limit(limit);
}

export async function getVariantOptions(ids: string[]): Promise<Map<string, VariantOption>> {
  if (!ids.length) return new Map();
  const rows = await getDb()
    .select({
      id: productVariants.id, productId: products.id, sku: productVariants.sku,
      name: sql<string>`${products.name} || coalesce(' · ' || ${productVariants.label}, '')`,
      price: sql<string>`${variantOffers.finalPrice}::text`, available: variantOffers.available,
    })
    .from(productVariants).innerJoin(products, eq(products.id, productVariants.productId)).innerJoin(variantOffers, eq(variantOffers.variantId, productVariants.id))
    .where(inArray(productVariants.id, ids));
  return new Map(rows.map((r) => [r.id, r]));
}
