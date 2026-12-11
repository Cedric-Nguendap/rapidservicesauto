import { sql } from 'drizzle-orm';
import {
  boolean, check, customType, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, uuid, type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { mediaAssets } from '@/modules/media/infra/schema';
import { vehicleEngines, vehicleMakes, vehicleModels } from '@/modules/vehicles/infra/schema';
import { amount, at, createdAt, id, updatedAt } from '@/platform/db/columns';

const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

export const productCondition = pgEnum('product_condition', ['new', 'used', 'refurbished']);
export const publicationStatus = pgEnum('publication_status', ['draft', 'published', 'archived']);
export const availabilityMode = pgEnum('availability_mode', ['stock', 'on_order', 'preorder', 'unavailable']);
export const axlePosition = pgEnum('axle_position', ['front', 'rear']);
export const relationType = pgEnum('relation_type', ['related', 'complementary', 'substitute']);
export const compatibilityStatus = pgEnum('compatibility_status', ['verified', 'unverified']);

export const categories = pgTable(
  'categories',
  {
    id: id(),
    parentId: uuid().references((): AnyPgColumn => categories.id),
    /** Ancêtres puis la catégorie elle-même : permet de filtrer toute une branche sans récursion. */
    path: uuid().array().notNull(),
    name: text().notNull(),
    slug: text().notNull().unique(),
    description: text(),
    icon: text(),
    position: integer().notNull().default(0),
    isActive: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('categories_path_idx').using('gin', t.path)],
);

export const productBrands = pgTable('product_brands', {
  id: id(),
  name: text().notNull(),
  slug: text().notNull().unique(),
  isActive: boolean().notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export interface ProductSpec {
  label: string;
  value: string;
}

export const products = pgTable(
  'products',
  {
    id: id(),
    name: text().notNull(),
    slug: text().notNull().unique(),
    shortDescription: text(),
    /** HTML assaini à l'enregistrement. */
    description: text(),
    categoryId: uuid().notNull().references(() => categories.id),
    brandId: uuid().references(() => productBrands.id),
    condition: productCondition().notNull().default('new'),
    axle: axlePosition(),
    /** Convient à tous les véhicules (huile, accessoire…) : jamais « à confirmer ». */
    isUniversal: boolean().notNull().default(false),
    warranty: text(),
    specs: jsonb().$type<ProductSpec[]>().notNull().default([]),
    status: publicationStatus().notNull().default('draft'),
    isFeatured: boolean().notNull().default(false),
    newUntil: at(),
    searchVector: tsvector().notNull().default(sql`''::tsvector`),
    publishedAt: at(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('products_search_idx').using('gin', t.searchVector),
    index('products_category_idx').on(t.categoryId, t.status),
    index('products_brand_idx').on(t.brandId),
    index('products_name_trgm_idx').using('gin', sql`${t.name} gin_trgm_ops`),
  ],
);

export const productVariants = pgTable(
  'product_variants',
  {
    id: id(),
    productId: uuid().notNull().references(() => products.id),
    /** Toujours en majuscules. */
    sku: text().notNull().unique(),
    barcode: text(),
    /** Déclinaison affichée (« 5 L », « Gauche »). Vide pour un produit sans déclinaison. */
    label: text(),
    position: integer().notNull().default(0),
    price: amount().notNull(),
    salePrice: amount(),
    saleStartsAt: at(),
    saleEndsAt: at(),
    availability: availabilityMode().notNull().default('stock'),
    leadTimeDays: integer(),
    lowStockThreshold: integer(),
    weightG: integer(),
    archivedAt: at(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('product_variants_price_check', sql`${t.price} >= 0`),
    check('product_variants_sale_check', sql`${t.salePrice} is null or (${t.salePrice} >= 0 and ${t.salePrice} < ${t.price})`),
    index('product_variants_product_idx').on(t.productId),
    index('product_variants_sku_trgm_idx').using('gin', sql`${t.sku} gin_trgm_ops`),
  ],
);

export const productOemReferences = pgTable(
  'product_oem_references',
  {
    id: id(),
    productId: uuid().notNull().references(() => products.id, { onDelete: 'cascade' }),
    number: text().notNull(),
    /** Sans espace ni tiret, en majuscules. */
    normalized: text().notNull(),
  },
  (t) => [index('product_oem_product_idx').on(t.productId), index('product_oem_trgm_idx').using('gin', sql`${t.normalized} gin_trgm_ops`)],
);

export const productImages = pgTable(
  'product_images',
  {
    id: id(),
    productId: uuid().notNull().references(() => products.id, { onDelete: 'cascade' }),
    mediaId: uuid().notNull().references(() => mediaAssets.id),
    alt: text().notNull(),
    position: integer().notNull().default(0),
  },
  (t) => [index('product_images_product_idx').on(t.productId, t.position)],
);

export const productRelations = pgTable(
  'product_relations',
  {
    productId: uuid().notNull().references(() => products.id, { onDelete: 'cascade' }),
    relatedId: uuid().notNull().references(() => products.id, { onDelete: 'cascade' }),
    type: relationType().notNull(),
  },
  (t) => [primaryKey({ columns: [t.productId, t.relatedId, t.type] })],
);

export const productCompatibilities = pgTable(
  'product_compatibilities',
  {
    id: id(),
    productId: uuid().notNull().references(() => products.id, { onDelete: 'cascade' }),
    makeId: uuid().notNull().references(() => vehicleMakes.id),
    modelId: uuid().references(() => vehicleModels.id),
    engineId: uuid().references(() => vehicleEngines.id),
    yearFrom: integer(),
    yearTo: integer(),
    notes: text(),
    status: compatibilityStatus().notNull().default('unverified'),
    verifiedBy: uuid(),
    verifiedAt: at(),
  },
  (t) => [index('product_compat_vehicle_idx').on(t.makeId, t.modelId, t.engineId), index('product_compat_product_idx').on(t.productId)],
);

export const catalogImports = pgTable('catalog_imports', {
  id: id(),
  type: text().notNull(),
  fileName: text().notNull(),
  /** Lignes validées en attente de confirmation ; vidé après l'import. */
  rows: jsonb().$type<unknown[]>().notNull(),
  errors: jsonb().$type<{ line: number; message: string }[]>().notNull(),
  totalRows: integer().notNull(),
  createdBy: uuid(),
  committedAt: at(),
  createdAt: createdAt(),
});
