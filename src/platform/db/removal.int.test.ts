import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteBrand, deleteCategory, deleteProduct, getCategoryTree, getProductForEdit, saveCategory, saveProduct } from '@/modules/catalog';
import { categories, productBrands, products, productVariants } from '@/modules/catalog/infra/schema';
import { saveContent, deleteContent } from '@/modules/content';
import { contentPages, contentVersions } from '@/modules/content/infra/schema';
import { deleteCustomer, saveCustomer } from '@/modules/customers';
import { customers, customerVehicles } from '@/modules/customers/infra/schema';
import { deleteZone, saveRateRule, saveZone } from '@/modules/fulfillment';
import { deliveryRateRules, deliveryZones } from '@/modules/fulfillment/infra/schema';
import { deleteResource, deleteService, saveResource, saveService } from '@/modules/garage';
import { garageResources, garageServices } from '@/modules/garage/infra/schema';
import { adjustStock } from '@/modules/inventory';
import { deleteCoupon, deletePromotion, saveCoupon, savePromotion } from '@/modules/pricing';
import { coupons, promotions } from '@/modules/pricing/infra/schema';
import { createPurchaseOrder, deletePurchaseOrderDraft, deleteSupplier, saveSupplier, sendPurchaseOrder } from '@/modules/purchasing';
import { purchaseOrders, suppliers } from '@/modules/purchasing/infra/schema';
import { deleteVehicleEntry } from '@/modules/vehicles';
import { vehicleEngines, vehicleMakes, vehicleModels } from '@/modules/vehicles/infra/schema';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { systemActor } from '@/platform/rbac';

/**
 * Règle de suppression du back-office : ce qui n'a jamais servi est effacé ; ce qui figure dans
 * l'historique (commandes, stock, achats, rendez-vous…) est archivé, désactivé ou anonymisé.
 */
const root = systemActor('test');
let categoryId: string;

const product = async (sku: string, brandId: string | null = null) => {
  const id = await saveProduct(root, {
    id: null, name: sku, shortDescription: null, description: null, categoryId, brandId, condition: 'new', axle: null, isUniversal: true, warranty: null, specs: [],
    status: 'published', isFeatured: true, newUntil: null, oemNumbers: [], compatibilities: [], relations: [],
    variants: [{ id: null, sku, barcode: null, label: null, price: 5_000n, salePrice: null, saleStartsAt: null, saleEndsAt: null, availability: 'stock', leadTimeDays: null, lowStockThreshold: null, weightG: 500 }],
  });
  return { id, variantId: (await getProductForEdit(root, id))!.variants[0]!.id };
};
const brand = async (name: string) => (await getDb().insert(productBrands).values({ name, slug: name.toLowerCase() }).returning())[0]!.id;
const supplier = (code: string) => saveSupplier(root, {
  id: null, code, name: `Fournisseur ${code}`, contactName: null, phone: null, email: null, address: null, taxId: null, paymentTerms: null, leadTimeDays: null, notes: null, isActive: true,
});

beforeAll(async () => {
  await saveCategory(root, { id: null, parentId: null, name: 'Suppressions', icon: null, description: null, position: 0, isActive: true });
  categoryId = (await getCategoryTree()).find((c) => c.name === 'Suppressions')!.id;
});

describe('catalogue', () => {
  it('efface un produit sans historique, variantes comprises', async () => {
    const { id, variantId } = await product('DEL-NEUF');
    const result = await deleteProduct(root, id);
    expect(result.outcome).toBe('deleted');
    expect(await getDb().select().from(products).where(eq(products.id, id))).toHaveLength(0);
    expect(await getDb().select().from(productVariants).where(eq(productVariants.id, variantId))).toHaveLength(0);
  });

  it('archive un produit mouvementé en stock au lieu de casser l’historique', async () => {
    const { id, variantId } = await product('DEL-STOCK');
    await adjustStock(root, { variantId, quantity: 3, type: 'initial', reason: 'test', unitCost: null, requestId: uuidv7() });
    const result = await deleteProduct(root, id);
    expect(result.outcome).toBe('archived');
    expect(result.message).toMatch(/archivé/);
    const [row] = await getDb().select().from(products).where(eq(products.id, id));
    expect(row).toMatchObject({ status: 'archived', isFeatured: false });
  });

  it('refuse une catégorie qui contient des produits, efface une catégorie vide', async () => {
    await expect(deleteCategory(root, categoryId)).rejects.toMatchObject({ code: 'CONFLICT' });
    await saveCategory(root, { id: null, parentId: null, name: 'Vide', icon: null, description: null, position: 0, isActive: true });
    const empty = (await getCategoryTree()).find((c) => c.name === 'Vide')!.id;
    expect((await deleteCategory(root, empty)).outcome).toBe('deleted');
    expect(await getDb().select().from(categories).where(eq(categories.id, empty))).toHaveLength(0);
  });

  it('efface une marque inutilisée, masque une marque portée par un produit', async () => {
    const unused = await brand('Inutilisee');
    expect((await deleteBrand(root, unused)).outcome).toBe('deleted');
    const used = await brand('Utilisee');
    await product('DEL-MARQUE', used);
    expect((await deleteBrand(root, used)).outcome).toBe('archived');
    expect((await getDb().select().from(productBrands).where(eq(productBrands.id, used)))[0]!.isActive).toBe(false);
  });
});

describe('référentiel véhicules', () => {
  it('efface une marque avec ses modèles et motorisations, masque une marque d’un véhicule client', async () => {
    const db = getDb();
    const [make] = await db.insert(vehicleMakes).values({ name: 'Marque test', slug: 'marque-test' }).returning();
    const [model] = await db.insert(vehicleModels).values({ makeId: make!.id, name: 'Modèle', slug: 'modele' }).returning();
    await db.insert(vehicleEngines).values({ modelId: model!.id, label: '1.6', yearFrom: 2010 });
    expect((await deleteVehicleEntry(root, 'make', make!.id)).outcome).toBe('deleted');
    expect(await db.select().from(vehicleModels).where(eq(vehicleModels.makeId, make!.id))).toHaveLength(0);

    const [kept] = await db.insert(vehicleMakes).values({ name: 'Marque conservée', slug: 'marque-conservee' }).returning();
    const customerId = await saveCustomer(root, { id: null, type: 'individual', name: 'Client véhicule', companyName: null, taxId: null, tradeRegister: null, email: null, phone: '+24177000222', internalNotes: null, source: 'counter' });
    await db.insert(customerVehicles).values({ customerId, makeId: kept!.id, year: 2015 });
    expect((await deleteVehicleEntry(root, 'make', kept!.id)).outcome).toBe('archived');
    expect((await db.select().from(vehicleMakes).where(eq(vehicleMakes.id, kept!.id)))[0]!.isActive).toBe(false);
  });
});

describe('clients', () => {
  const input = (name: string) => ({ id: null, type: 'individual' as const, name, companyName: null, taxId: null, tradeRegister: null, email: `${name.replace(/\s/g, '').toLowerCase()}@exemple.test`, phone: '+24177000111', internalNotes: 'note', source: 'counter' as const });

  it('efface un client sans historique avec ses véhicules', async () => {
    const id = await saveCustomer(root, input('Client Neuf'));
    await getDb().insert(customerVehicles).values({ customerId: id, makeText: 'Toyota', year: 2012 });
    expect((await deleteCustomer(root, id)).outcome).toBe('deleted');
    expect(await getDb().select().from(customers).where(eq(customers.id, id))).toHaveLength(0);
  });

  it('anonymise un client référencé par l’historique', async () => {
    const id = await saveCustomer(root, input('Client Historique'));
    await saveCoupon(root, { id: null, code: 'FIDELE-HISTO', label: 'Code nominatif', type: 'percentage', value: 1_000, minOrderAmount: null, maxDiscountAmount: null, usageLimitTotal: null, usageLimitPerCustomer: null, startsAt: new Date(), endsAt: null, isActive: true });
    await getDb().update(coupons).set({ customerId: id }).where(eq(coupons.code, 'FIDELE-HISTO'));
    const result = await deleteCustomer(root, id);
    expect(result.outcome).toBe('archived');
    const [row] = await getDb().select().from(customers).where(eq(customers.id, id));
    expect(row).toMatchObject({ name: 'Client supprimé', email: null, phone: null });
    expect(row!.anonymizedAt).not.toBeNull();
  });
});

describe('achats', () => {
  it('efface un brouillon de bon de commande mais pas un bon envoyé', async () => {
    const supplierId = await supplier('DEL-PO');
    const { variantId } = await product('DEL-PO-ART');
    const draft = await createPurchaseOrder(root, supplierId, [{ variantId, quantity: 2, unitCost: 1_000n }]);
    expect((await deletePurchaseOrderDraft(root, draft.id)).number).toBe(draft.number);
    expect(await getDb().select().from(purchaseOrders).where(eq(purchaseOrders.id, draft.id))).toHaveLength(0);

    const sent = await createPurchaseOrder(root, supplierId, [{ variantId, quantity: 2, unitCost: 1_000n }]);
    await sendPurchaseOrder(root, sent.id);
    await expect(deletePurchaseOrderDraft(root, sent.id)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    // Le fournisseur a un historique d'achats : il est désactivé, pas effacé.
    expect((await deleteSupplier(root, supplierId)).outcome).toBe('archived');
    expect((await getDb().select().from(suppliers).where(eq(suppliers.id, supplierId)))[0]!.isActive).toBe(false);
  });

  it('efface un fournisseur sans bon de commande', async () => {
    const id = await supplier('DEL-NEUF');
    expect((await deleteSupplier(root, id)).outcome).toBe('deleted');
  });
});

describe('garage, livraison, promotions et contenus', () => {
  it('efface prestation et poste inutilisés', async () => {
    const serviceId = await saveService(root, {
      id: null, name: 'Prestation à supprimer', slug: null, shortDescription: null, description: null, pricingType: 'on_quote', price: null, durationMinutes: 30,
      conditions: null, bookableOnline: false, requiredResourceType: null, isActive: true, position: 0,
    });
    expect((await deleteService(root, serviceId)).outcome).toBe('deleted');
    expect(await getDb().select().from(garageServices).where(eq(garageServices.id, serviceId))).toHaveLength(0);
    const resourceId = await saveResource(root, { id: null, name: 'Pont à supprimer', type: 'lift', isActive: true, position: 9 });
    expect((await deleteResource(root, resourceId)).outcome).toBe('deleted');
    expect(await getDb().select().from(garageResources).where(eq(garageResources.id, resourceId))).toHaveLength(0);
  });

  it('efface une zone inutilisée avec ses tarifs', async () => {
    const zoneId = await saveZone(root, { id: null, name: 'Zone à supprimer', description: null, areas: null, isActive: true, position: 0 });
    await saveRateRule(root, { id: null, zoneId, ruleType: 'flat', minWeightG: null, maxWeightG: null, minAmount: null, maxAmount: null, fee: 1_000n, freeAboveAmount: null, priority: 0, isActive: true });
    expect((await deleteZone(root, zoneId)).outcome).toBe('deleted');
    expect(await getDb().select().from(deliveryZones).where(eq(deliveryZones.id, zoneId))).toHaveLength(0);
    expect(await getDb().select().from(deliveryRateRules).where(eq(deliveryRateRules.zoneId, zoneId))).toHaveLength(0);
  });

  it('efface promotion et code promo jamais utilisés', async () => {
    const promotionId = await savePromotion(root, { id: null, name: 'Promo à supprimer', type: 'percentage', value: 1_000, scope: 'all', targetIds: [], startsAt: new Date(), endsAt: null, isActive: true });
    expect((await deletePromotion(root, promotionId)).outcome).toBe('deleted');
    expect(await getDb().select().from(promotions).where(eq(promotions.id, promotionId))).toHaveLength(0);
    const couponId = await saveCoupon(root, { id: null, code: 'A-SUPPRIMER', label: 'Test', type: 'fixed_amount', value: 500, minOrderAmount: null, maxDiscountAmount: null, usageLimitTotal: null, usageLimitPerCustomer: null, startsAt: new Date(), endsAt: null, isActive: true });
    expect((await deleteCoupon(root, couponId)).outcome).toBe('deleted');
  });

  it('efface une page et son historique de versions', async () => {
    const id = await saveContent(root, { id: null, kind: 'page', title: 'Page à supprimer', slug: null, excerpt: null, body: '<p>Texte</p>', topic: null, seoDescription: null, showInFooter: false, status: 'published' });
    await saveContent(root, { id, kind: 'page', title: 'Page à supprimer', slug: null, excerpt: null, body: '<p>Texte modifié</p>', topic: null, seoDescription: null, showInFooter: false, status: 'published' });
    expect(await deleteContent(root, id)).toMatchObject({ kind: 'page' });
    expect(await getDb().select().from(contentPages).where(eq(contentPages.id, id))).toHaveLength(0);
    expect(await getDb().select().from(contentVersions).where(eq(contentVersions.pageId, id))).toHaveLength(0);
  });
});
