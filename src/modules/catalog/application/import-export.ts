import 'server-only';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { applyMovement } from '@/modules/inventory';
import { ensureMake, ensureModel, FUELS, saveEngine, type Fuel } from '@/modules/vehicles';
import { vehicleEngines, vehicleMakes, vehicleModels } from '@/modules/vehicles/infra/schema';
import { variantOffers } from '@/modules/pricing/infra/schema';
import { recordAudit } from '@/platform/audit';
import { getDb } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { readSpreadsheet, writeSpreadsheet, type Row } from '@/platform/spreadsheet';
import { normalizeReference, type Availability, type Condition, type PublicationStatus } from '../domain/rules';
import { catalogImports, categories, productBrands, productCompatibilities, productOemReferences, products, productVariants } from '../infra/schema';
import { writeProduct } from './products';
import { ensureBrand } from './taxonomy';

/** Formats d'import. Les colonnes sont celles des fichiers modèles téléchargeables. */
export const IMPORT_TYPES = {
  products: { label: 'Produits', columns: ['SKU', 'Nom', 'Catégorie', 'Marque', 'État', 'Prix', 'Prix promo', 'Description courte', 'Références OEM', 'Garantie', 'Seuil d’alerte', 'Stock initial', 'Statut'] },
  vehicles: { label: 'Véhicules', columns: ['Marque', 'Modèle', 'Motorisation', 'Année début', 'Année fin', 'Carburant', 'Cylindrée', 'Code moteur'] },
  compatibilities: { label: 'Compatibilités', columns: ['SKU', 'Marque', 'Modèle', 'Motorisation', 'Année début', 'Année fin', 'Vérifiée', 'Note'] },
} as const;
export type ImportType = keyof typeof IMPORT_TYPES;

const CONDITION_WORDS: Record<string, Condition> = { '': 'new', neuf: 'new', occasion: 'used', reconditionne: 'refurbished' };
const STATUS_WORDS: Record<string, PublicationStatus> = { '': 'draft', brouillon: 'draft', publie: 'published' };
const word = (value: string | undefined) => (value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

interface ProductRow {
  sku: string; name: string; categoryId: string; brand: string | null; condition: Condition; price: string; salePrice: string | null;
  shortDescription: string | null; oem: string[]; warranty: string | null; threshold: number | null; stock: number | null; status: PublicationStatus;
}
interface VehicleRow { make: string; model: string; engine: string; yearFrom: number; yearTo: number | null; fuel: Fuel | null; cc: number | null; code: string | null }
interface CompatRow { productId: string; makeId: string; modelId: string | null; engineId: string | null; yearFrom: number | null; yearTo: number | null; verified: boolean; notes: string | null }

class RowError extends Error {}
const required = (row: Row, key: string, label: string) => {
  if (!row[key]) throw new RowError(`${label} manquant(e)`);
  return row[key];
};
const integer = (value: string | undefined, label: string): number | null => {
  const clean = (value ?? '').replace(/[\s  ]/g, '').replace(/[.,]0+$/, '');
  if (!clean) return null;
  if (!/^\d{1,12}$/.test(clean)) throw new RowError(`${label} invalide : « ${value} »`);
  return Number(clean);
};

/** Première étape : lit et contrôle chaque ligne sans rien écrire dans le catalogue. */
export async function previewImport(actor: Actor, type: ImportType, file: File) {
  requirePermission(actor, 'catalog.manage');
  const rows = await readSpreadsheet(file);
  const parse = await createParser(type);
  const valid: unknown[] = [];
  const errors: { line: number; message: string }[] = [];
  const seen = new Set<string>();
  rows.forEach((row, index) => {
    if (Object.values(row).every((v) => !v)) return;
    try {
      const { key, data } = parse(row);
      if (seen.has(key)) throw new RowError(`Ligne en double : ${key}`);
      seen.add(key);
      valid.push(data);
    } catch (error) {
      if (!(error instanceof RowError)) throw error;
      errors.push({ line: index + 2, message: error.message });
    }
  });
  const [created] = await getDb().insert(catalogImports)
    .values({ type, fileName: file.name.slice(0, 200), rows: valid, errors, totalRows: valid.length + errors.length, createdBy: actor.userId }).returning({ id: catalogImports.id });
  return created!.id;
}

async function createParser(type: ImportType): Promise<(row: Row) => { key: string; data: unknown }> {
  const db = getDb();
  if (type === 'products') {
    const list = await db.select({ id: categories.id, name: categories.name, slug: categories.slug }).from(categories);
    const byName = new Map(list.flatMap((c) => [[word(c.name), c.id], [c.slug, c.id]] as const));
    return (row) => {
      const sku = required(row, 'sku', 'SKU').toUpperCase();
      const category = required(row, 'categorie', 'Catégorie');
      const categoryId = byName.get(word(category));
      if (!categoryId) throw new RowError(`Catégorie inconnue : « ${category} »`);
      const price = integer(required(row, 'prix', 'Prix'), 'Prix')!;
      const sale = integer(row.prix_promo, 'Prix promo');
      if (sale !== null && sale >= price) throw new RowError('Le prix promo doit être inférieur au prix');
      const condition = CONDITION_WORDS[word(row.etat)];
      const status = STATUS_WORDS[word(row.statut)];
      if (!condition) throw new RowError(`État inconnu : « ${row.etat} » (neuf, occasion, reconditionné)`);
      if (!status) throw new RowError(`Statut inconnu : « ${row.statut} » (brouillon, publié)`);
      const data: ProductRow = {
        sku, name: required(row, 'nom', 'Nom'), categoryId, brand: row.marque || null, condition, status, price: String(price), salePrice: sale === null ? null : String(sale),
        shortDescription: row.description_courte || null, warranty: row.garantie || null, oem: (row.references_oem ?? '').split(/[,;|\n]/).map((s) => s.trim()).filter(Boolean),
        threshold: integer(row.seuil_d_alerte, 'Seuil d’alerte'), stock: integer(row.stock_initial, 'Stock initial'),
      };
      return { key: sku, data };
    };
  }
  if (type === 'vehicles') {
    return (row) => {
      const yearFrom = integer(required(row, 'annee_debut', 'Année de début'), 'Année de début')!;
      const yearTo = integer(row.annee_fin, 'Année de fin');
      if (yearFrom < 1950 || yearFrom > 2100 || (yearTo && yearTo < yearFrom)) throw new RowError('Années incohérentes');
      const fuel = word(row.carburant) ? (Object.entries(FUELS).find(([, label]) => word(label) === word(row.carburant))?.[0] as Fuel | undefined) : null;
      if (fuel === undefined) throw new RowError(`Carburant inconnu : « ${row.carburant} »`);
      const data: VehicleRow = {
        make: required(row, 'marque', 'Marque'), model: required(row, 'modele', 'Modèle'), engine: required(row, 'motorisation', 'Motorisation'),
        yearFrom, yearTo, fuel, cc: integer(row.cylindree, 'Cylindrée'), code: row.code_moteur || null,
      };
      return { key: [data.make, data.model, data.engine, yearFrom].map((v) => word(String(v))).join(' '), data };
    };
  }
  const [variants, makes, models, engines] = await Promise.all([
    db.select({ sku: productVariants.sku, productId: productVariants.productId }).from(productVariants),
    db.select().from(vehicleMakes), db.select().from(vehicleModels), db.select().from(vehicleEngines),
  ]);
  const productBySku = new Map(variants.map((v) => [v.sku, v.productId]));
  return (row) => {
    const sku = required(row, 'sku', 'SKU').toUpperCase();
    const productId = productBySku.get(sku);
    if (!productId) throw new RowError(`SKU inconnu : ${sku}`);
    const make = makes.find((m) => word(m.name) === word(required(row, 'marque', 'Marque')));
    if (!make) throw new RowError(`Marque de véhicule inconnue : « ${row.marque} »`);
    const model = row.modele ? models.find((m) => m.makeId === make.id && word(m.name) === word(row.modele)) : null;
    if (model === undefined) throw new RowError(`Modèle inconnu : « ${row.modele} »`);
    const engine = row.motorisation ? engines.find((e) => e.modelId === model?.id && word(e.label) === word(row.motorisation)) : null;
    if (engine === undefined) throw new RowError(`Motorisation inconnue : « ${row.motorisation} »`);
    const data: CompatRow = {
      productId, makeId: make.id, modelId: model?.id ?? null, engineId: engine?.id ?? null, yearFrom: integer(row.annee_debut, 'Année de début'),
      yearTo: integer(row.annee_fin, 'Année de fin'), verified: ['oui', '1', 'vrai', 'x'].includes(word(row.verifiee)), notes: row.note || null,
    };
    return { key: [sku, make.name, model?.name, engine?.label, data.yearFrom, data.yearTo].filter(Boolean).join(' '), data };
  };
}

export async function getImport(actor: Actor, id: string) {
  requirePermission(actor, 'catalog.manage');
  const [row] = await getDb().select().from(catalogImports).where(eq(catalogImports.id, id));
  return row ?? null;
}

export async function listImports(actor: Actor) {
  requirePermission(actor, 'catalog.manage');
  return getDb().select({ id: catalogImports.id, type: catalogImports.type, fileName: catalogImports.fileName, totalRows: catalogImports.totalRows, errors: sql<number>`jsonb_array_length(${catalogImports.errors})`, committedAt: catalogImports.committedAt, createdAt: catalogImports.createdAt })
    .from(catalogImports).orderBy(desc(catalogImports.createdAt)).limit(20);
}

/** Deuxième étape : applique toutes les lignes valides, ou aucune en cas d'erreur. */
export async function commitImport(actor: Actor, id: string): Promise<number> {
  requirePermission(actor, 'catalog.manage');
  return getDb().transaction(async (tx) => {
    const [job] = await tx.select().from(catalogImports).where(eq(catalogImports.id, id)).for('update');
    if (!job) throw new AppError('NOT_FOUND', 'Import introuvable.');
    if (job.committedAt) throw new AppError('CONFLICT', 'Cet import a déjà été appliqué.');

    if (job.type === 'products') {
      for (const row of job.rows as ProductRow[]) {
        const [existing] = await tx.select({ variant: productVariants, product: products }).from(productVariants)
          .innerJoin(products, eq(products.id, productVariants.productId)).where(eq(productVariants.sku, row.sku));
        const brandId = row.brand ? await ensureBrand(tx, row.brand) : null;
        if (existing) {
          await tx.update(productVariants).set({ price: BigInt(row.price), salePrice: row.salePrice === null ? null : BigInt(row.salePrice), lowStockThreshold: row.threshold ?? existing.variant.lowStockThreshold }).where(eq(productVariants.id, existing.variant.id));
          await tx.update(products).set({ name: row.name, categoryId: row.categoryId, brandId: brandId ?? existing.product.brandId, condition: row.condition, shortDescription: row.shortDescription ?? existing.product.shortDescription, warranty: row.warranty ?? existing.product.warranty }).where(eq(products.id, existing.product.id));
          if (row.oem.length) {
            await tx.delete(productOemReferences).where(eq(productOemReferences.productId, existing.product.id));
            await tx.insert(productOemReferences).values(row.oem.map((number) => ({ productId: existing.product.id, number, normalized: normalizeReference(number) })));
          }
          continue;
        }
        const productId = await writeProduct(tx, actor, {
          id: null, name: row.name, shortDescription: row.shortDescription, description: null, categoryId: row.categoryId, brandId, condition: row.condition, axle: null,
          isUniversal: false, warranty: row.warranty, specs: [], status: row.status, isFeatured: false, newUntil: null, oemNumbers: row.oem, compatibilities: [], relations: [],
          variants: [{ id: null, sku: row.sku, barcode: null, label: null, price: BigInt(row.price), salePrice: row.salePrice === null ? null : BigInt(row.salePrice), saleStartsAt: null, saleEndsAt: null, availability: 'stock' satisfies Availability, leadTimeDays: null, lowStockThreshold: row.threshold, weightG: null }],
        });
        if (row.stock) {
          const [variant] = await tx.select({ id: productVariants.id }).from(productVariants).where(eq(productVariants.productId, productId));
          await applyMovement(tx, { variantId: variant!.id, type: 'initial', quantity: row.stock, reason: 'Import du catalogue', performedBy: actor.userId, idempotencyKey: `import:${id}:${row.sku}` });
        }
      }
    } else if (job.type === 'vehicles') {
      for (const row of job.rows as VehicleRow[]) {
        const modelId = await ensureModel(tx, await ensureMake(tx, row.make), row.model);
        await saveEngine(actor, { id: null, modelId, label: row.engine, yearFrom: row.yearFrom, yearTo: row.yearTo, fuel: row.fuel, displacementCc: row.cc, engineCode: row.code, isActive: true }, tx);
      }
    } else {
      const rows = job.rows as CompatRow[];
      for (const { verified, ...row } of rows) {
        await tx.delete(productCompatibilities).where(and(
          eq(productCompatibilities.productId, row.productId), eq(productCompatibilities.makeId, row.makeId),
          row.modelId ? eq(productCompatibilities.modelId, row.modelId) : isNull(productCompatibilities.modelId),
          row.engineId ? eq(productCompatibilities.engineId, row.engineId) : isNull(productCompatibilities.engineId),
          sql`${productCompatibilities.yearFrom} is not distinct from ${row.yearFrom}::int`, sql`${productCompatibilities.yearTo} is not distinct from ${row.yearTo}::int`,
        ));
        await tx.insert(productCompatibilities).values({ ...row, status: verified ? 'verified' : 'unverified', verifiedBy: verified ? actor.userId : null, verifiedAt: verified ? new Date() : null });
      }
    }
    await tx.update(catalogImports).set({ committedAt: new Date(), rows: [] }).where(eq(catalogImports.id, id));
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'catalog.imported', entityType: 'catalog_import', entityId: id, after: { type: job.type, rows: job.rows.length } });
    return job.rows.length;
  });
}

export const importTemplate = (type: ImportType) => writeSpreadsheet(IMPORT_TYPES[type].label, IMPORT_TYPES[type].columns.map((header) => ({ header, value: () => '' })), []);

export async function exportProducts(actor: Actor, format: 'xlsx' | 'csv'): Promise<Buffer> {
  requirePermission(actor, 'catalog.read');
  const db = getDb();
  const rows = await db.select({ variant: productVariants, product: products, category: categories.name, brand: productBrands.name, available: variantOffers.available })
    .from(productVariants).innerJoin(products, eq(products.id, productVariants.productId)).innerJoin(categories, eq(categories.id, products.categoryId))
    .innerJoin(variantOffers, eq(variantOffers.variantId, productVariants.id)).leftJoin(productBrands, eq(productBrands.id, products.brandId))
    .where(and(isNull(productVariants.archivedAt), sql`${products.status} <> 'archived'`)).orderBy(asc(products.name));
  const ids = [...new Set(rows.map((r) => r.product.id))];
  const oem = ids.length ? await db.select().from(productOemReferences).where(inArray(productOemReferences.productId, ids)) : [];
  const oemBy = Map.groupBy(oem, (o) => o.productId);
  const conditionWord = { new: 'neuf', used: 'occasion', refurbished: 'reconditionné' };
  return writeSpreadsheet('Produits', [
    { header: 'SKU', value: (r) => r.variant.sku }, { header: 'Nom', width: 40, value: (r) => r.product.name }, { header: 'Catégorie', value: (r) => r.category },
    { header: 'Marque', value: (r) => r.brand }, { header: 'État', value: (r) => conditionWord[r.product.condition] }, { header: 'Prix', value: (r) => r.variant.price },
    { header: 'Prix promo', value: (r) => r.variant.salePrice }, { header: 'Description courte', width: 40, value: (r) => r.product.shortDescription },
    { header: 'Références OEM', value: (r) => oemBy.get(r.product.id)?.map((o) => o.number).join(', ') }, { header: 'Garantie', value: (r) => r.product.warranty },
    { header: 'Seuil d’alerte', value: (r) => r.variant.lowStockThreshold }, { header: 'Stock disponible', value: (r) => r.available },
    { header: 'Statut', value: (r) => (r.product.status === 'published' ? 'publié' : 'brouillon') },
  ], rows, format);
}
