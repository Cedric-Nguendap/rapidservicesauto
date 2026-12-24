import 'server-only';
import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { getCategoryTree, type CategoryNode, discountPercent, normalizeReference } from '@/modules/catalog';
import {
  categories, productBrands, productCompatibilities, productImages, productOemReferences, productRelations, products, productVariants,
} from '@/modules/catalog/infra/schema';
import { mediaAssets } from '@/modules/media/infra/schema';
import { publicMediaUrl } from '@/modules/media';
import { variantOffers } from '@/modules/pricing/infra/schema';
import type { VehicleSelection } from '@/modules/vehicles';
import { vehicleEngines, vehicleMakes, vehicleModels } from '@/modules/vehicles/infra/schema';
import { getDb } from '@/platform/db/client';
import { contains } from '@/platform/db/helpers';
import { withVat } from '@/platform/money/tax';
import { getVatRateBps } from '@/platform/settings';
import { applyListing, toPrefixQuery, type AvailabilityBucket, type Compat, type ListingFilters, type ListingRow, type Sort } from '../domain/facets';

/**
 * Prix affichés en boutique : prix saisis (hors taxes) + TVA quand elle est activée.
 * Le panier et la commande repartent des prix hors taxes et ajoutent la TVA au total.
 */
const displayPrice = (amount: bigint, rateBps: number | null) => withVat(amount, rateBps);

export interface ProductCardData {
  id: string; slug: string; name: string; brand: string | null; condition: 'new' | 'used' | 'refurbished'; sku: string; oem: string | null;
  imageUrl: string | null; listPrice: bigint; finalPrice: bigint; discount: number; available: number; bucket: AvailabilityBucket;
  lowStock: boolean; isNew: boolean; compat: Compat; variantId: string; variantCount: number; leadTimeDays: number | null;
}

/** Compatibilité d'un produit avec le véhicule choisi : vérifiée seulement si une ligne VÉRIFIÉE couvre exactement le véhicule. */
export function compatSql(vehicle: VehicleSelection | null): SQL {
  if (!vehicle) return sql`null`;
  const { makeId, modelId, year, engineId } = vehicle;
  const base = sql`c.product_id = ${products.id} and c.make_id = ${makeId} and (c.model_id is null or c.model_id = ${modelId})`;
  const yearIn = year === null ? sql`true` : sql`coalesce(c.year_from, 0) <= ${year} and coalesce(c.year_to, 9999) >= ${year}`;
  const strict = sql`${base} and c.status = 'verified'
    and ${engineId ? sql`(c.engine_id is null or c.engine_id = ${engineId})` : sql`c.engine_id is null`}
    and ${year === null ? sql`c.year_from is null and c.year_to is null` : yearIn}`;
  const loose = sql`${base} and ${engineId ? sql`(c.engine_id is null or c.engine_id = ${engineId})` : sql`true`} and ${yearIn}`;
  return sql`case when ${products.isUniversal} then 'verified'
    when exists (select 1 from product_compatibilities c where ${strict}) then 'verified'
    when exists (select 1 from product_compatibilities c where ${loose}) then 'unverified' else 'none' end`;
}

const bucketSql = sql<AvailabilityBucket>`case when ${productVariants.availability} = 'stock' then (case when ${variantOffers.available} > 0 then 'stock' else 'out' end)
  when ${productVariants.availability} in ('on_order', 'preorder') then 'order' else 'out' end`;

/** Première variante (ordre d'affichage) de chaque produit publié. */
const firstVariant = sql`${productVariants.id} = (select v2.id from product_variants v2 where v2.product_id = ${products.id} and v2.archived_at is null order by v2.position limit 1)`;

export interface ListingQuery {
  q?: string;
  categoryId?: string | null;
  vehicle: VehicleSelection | null;
  filters: ListingFilters;
  sort: Sort;
  page: number;
  pageSize?: number;
  featured?: boolean;
  /** Uniquement les articles dont le prix final est inférieur au prix de base. */
  onSale?: boolean;
}

export async function searchCatalog({ q, categoryId, vehicle, filters, sort, page, pageSize = 24, featured, onSale }: ListingQuery) {
  const where: SQL[] = [eq(products.status, 'published'), firstVariant];
  if (onSale) where.push(sql`${variantOffers.finalPrice} < ${variantOffers.listPrice}`);
  if (categoryId) where.push(sql`${products.categoryId} in (select id from categories where path @> array[${categoryId}]::uuid[] and is_active)`);
  if (featured) where.push(eq(products.isFeatured, true));
  const tsquery = q ? toPrefixQuery(q) : null;
  let rank: SQL<number> = sql<number>`0`;
  if (q && tsquery) {
    const ref = normalizeReference(q);
    const exactRef = ref.length >= 3
      ? sql`exists (select 1 from product_variants v where v.product_id = ${products.id} and replace(replace(v.sku, '-', ''), ' ', '') like ${contains(ref)})
         or exists (select 1 from product_oem_references o where o.product_id = ${products.id} and o.normalized like ${contains(ref)})`
      : sql`false`;
    where.push(sql`(${products.searchVector} @@ to_tsquery('french', ${tsquery}) or ${exactRef})`);
    rank = sql<number>`ts_rank(${products.searchVector}, to_tsquery('french', ${tsquery})) + case when ${exactRef} then 1 else 0 end`;
  } else if (q) {
    return { cards: [], total: 0, pageCount: 0, facets: applyListing([], filters, sort).facets };
  }
  if (vehicle) where.push(sql`(${compatSql(vehicle)}) <> 'none'`);
  // Filtre et tri sur le prix affiché (TTC quand la TVA est activée), arrondi comme `withVat`.
  const rate = (await getVatRateBps()) ?? 0;

  const rows = await getDb()
    .select({
      id: products.id, brand: productBrands.slug, brandName: productBrands.name, condition: products.condition, axle: products.axle,
      bucket: bucketSql, compat: sql<Compat>`${compatSql(vehicle)}`, price: sql<number>`round(${variantOffers.finalPrice} * (10000 + ${rate})::numeric / 10000)::float8`,
      rank: sql<number>`(${rank})::float8`, createdAt: sql<number>`extract(epoch from ${products.publishedAt})::float8`,
    })
    .from(products)
    .innerJoin(productVariants, eq(productVariants.productId, products.id))
    .innerJoin(variantOffers, eq(variantOffers.variantId, productVariants.id))
    .leftJoin(productBrands, eq(productBrands.id, products.brandId))
    .where(and(...where))
    .limit(5000);

  const { results, facets } = applyListing(rows as ListingRow[], filters, sort);
  const pageRows = results.slice((page - 1) * pageSize, page * pageSize);
  const cards = await getProductCards(pageRows.map((r) => r.id), vehicle);
  return { cards, total: results.length, pageCount: Math.ceil(results.length / pageSize), facets };
}

/** Données des cartes produit, dans l'ordre demandé. */
export async function getProductCards(ids: string[], vehicle: VehicleSelection | null): Promise<ProductCardData[]> {
  if (!ids.length) return [];
  const rate = await getVatRateBps();
  const rows = await getDb()
    .select({
      id: products.id, slug: products.slug, name: products.name, brand: productBrands.name, condition: products.condition, newUntil: products.newUntil,
      sku: productVariants.sku, variantId: productVariants.id, threshold: productVariants.lowStockThreshold, leadTimeDays: productVariants.leadTimeDays,
      listPrice: variantOffers.listPrice, finalPrice: variantOffers.finalPrice, available: variantOffers.available, bucket: bucketSql,
      compat: sql<Compat>`${compatSql(vehicle)}`,
      oem: sql<string | null>`(select o.number from product_oem_references o where o.product_id = "products"."id" order by o.number limit 1)`,
      imageKey: sql<string | null>`(select m.object_key from product_images i join media_assets m on m.id = i.media_id where i.product_id = "products"."id" order by i.position limit 1)`,
      variantCount: sql<number>`(select count(*)::int from product_variants v where v.product_id = "products"."id" and v.archived_at is null)`,
    })
    .from(products)
    .innerJoin(productVariants, and(eq(productVariants.productId, products.id), firstVariant))
    .innerJoin(variantOffers, eq(variantOffers.variantId, productVariants.id))
    .leftJoin(productBrands, eq(productBrands.id, products.brandId))
    .where(inArray(products.id, ids));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => {
    const r = byId.get(id);
    if (!r) return [];
    return [{
      id: r.id, slug: r.slug, name: r.name, brand: r.brand, condition: r.condition, sku: r.sku, oem: r.oem, imageUrl: publicMediaUrl(r.imageKey),
      listPrice: displayPrice(r.listPrice, rate), finalPrice: displayPrice(r.finalPrice, rate), discount: discountPercent(r.listPrice, r.finalPrice), available: r.available, bucket: r.bucket,
      lowStock: r.bucket === 'stock' && r.threshold !== null && r.available <= r.threshold, isNew: !!r.newUntil && r.newUntil > new Date(),
      compat: r.compat, variantId: r.variantId, variantCount: r.variantCount, leadTimeDays: r.leadTimeDays,
    }];
  });
}

export async function getCategoryBySlug(slug: string) {
  const tree = await getCategoryTree();
  const walk = (nodes: CategoryNode[], trail: CategoryNode[]): { node: CategoryNode; trail: CategoryNode[] } | null => {
    for (const node of nodes) {
      if (node.slug === slug) return { node, trail };
      const found = walk(node.children, [...trail, node]);
      if (found) return found;
    }
    return null;
  };
  return walk(tree, []);
}

export interface CompatibilityLine {
  vehicle: string; years: string; notes: string | null; verified: boolean;
}

export async function getProductPage(slug: string, vehicle: VehicleSelection | null) {
  const db = getDb();
  const [product] = await db
    .select({ product: products, brand: productBrands.name, compat: sql<Compat>`${compatSql(vehicle)}` })
    .from(products).leftJoin(productBrands, eq(productBrands.id, products.brandId))
    .where(and(eq(products.slug, slug), eq(products.status, 'published')));
  if (!product) return null;
  const id = product.product.id;
  const [variants, images, oem, compat, trail] = await Promise.all([
    db.select({
      id: productVariants.id, sku: productVariants.sku, label: productVariants.label, availability: productVariants.availability, leadTimeDays: productVariants.leadTimeDays,
      threshold: productVariants.lowStockThreshold, weightG: productVariants.weightG, listPrice: variantOffers.listPrice, finalPrice: variantOffers.finalPrice, available: variantOffers.available,
      saleEndsAt: productVariants.saleEndsAt, salePrice: productVariants.salePrice, bucket: bucketSql,
    }).from(productVariants).innerJoin(variantOffers, eq(variantOffers.variantId, productVariants.id))
      .where(and(eq(productVariants.productId, id), isNull(productVariants.archivedAt))).orderBy(asc(productVariants.position)),
    db.select({ alt: productImages.alt, key: mediaAssets.objectKey, width: mediaAssets.width, height: mediaAssets.height }).from(productImages)
      .innerJoin(mediaAssets, eq(mediaAssets.id, productImages.mediaId)).where(eq(productImages.productId, id)).orderBy(asc(productImages.position)),
    db.select({ number: productOemReferences.number }).from(productOemReferences).where(eq(productOemReferences.productId, id)),
    db.select({
      make: vehicleMakes.name, model: vehicleModels.name, engine: vehicleEngines.label, yearFrom: productCompatibilities.yearFrom, yearTo: productCompatibilities.yearTo,
      notes: productCompatibilities.notes, status: productCompatibilities.status,
    }).from(productCompatibilities).innerJoin(vehicleMakes, eq(vehicleMakes.id, productCompatibilities.makeId))
      .leftJoin(vehicleModels, eq(vehicleModels.id, productCompatibilities.modelId)).leftJoin(vehicleEngines, eq(vehicleEngines.id, productCompatibilities.engineId))
      .where(eq(productCompatibilities.productId, id)).orderBy(asc(vehicleMakes.name), asc(vehicleModels.name)),
    db.select({ id: categories.id, name: categories.name, slug: categories.slug }).from(categories)
      .where(sql`${categories.id} in (select unnest(path) from categories where id = ${product.product.categoryId})`).orderBy(sql`array_length(${categories.path}, 1)`),
  ]);
  if (!variants.length) return null;
  const rate = await getVatRateBps();
  const related = await db.select({ id: productRelations.relatedId }).from(productRelations)
    .innerJoin(products, eq(products.id, productRelations.relatedId)).where(and(eq(productRelations.productId, id), eq(products.status, 'published'))).limit(4);
  const relatedIds = related.length ? related.map((r) => r.id) : (await db.select({ id: products.id }).from(products)
    .where(and(eq(products.categoryId, product.product.categoryId), eq(products.status, 'published'), sql`${products.id} <> ${id}`)).orderBy(sql`random()`).limit(4)).map((r) => r.id);

  return {
    ...product.product,
    /** TVA comprise dans les prix affichés (null : TVA désactivée). */
    vatRateBps: rate,
    brand: product.brand,
    compat: product.compat,
    trail,
    oem: oem.map((o) => o.number),
    images: images.map((i) => ({ alt: i.alt, url: publicMediaUrl(i.key)!, width: i.width, height: i.height })),
    variants: variants.map((v) => ({
      ...v, listPrice: displayPrice(v.listPrice, rate), finalPrice: displayPrice(v.finalPrice, rate), salePrice: v.salePrice === null ? null : displayPrice(v.salePrice, rate),
      discount: discountPercent(v.listPrice, v.finalPrice), lowStock: v.bucket === 'stock' && v.threshold !== null && v.available <= v.threshold })),
    compatibilities: compat.map((c): CompatibilityLine => ({
      vehicle: [c.make, c.model ?? 'tous modèles', c.engine].filter(Boolean).join(' '),
      years: c.yearFrom || c.yearTo ? `${c.yearFrom ?? '…'} – ${c.yearTo ?? 'aujourd’hui'}` : 'toutes années', notes: c.notes, verified: c.status === 'verified',
    })),
    related: await getProductCards(relatedIds, vehicle),
  };
}
