import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  adjustStock, applyMovement, consumeReservations, getCount, listStock, releaseReservations, reserveStock, saveCount, startCount,
} from '@/modules/inventory';
import { inventoryItems, stockMovements } from '@/modules/inventory/infra/schema';
import { promotions, promotionTargets, variantOffers } from '@/modules/pricing/infra/schema';
import { ensureMake, ensureModel } from '@/modules/vehicles';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { guestActor, systemActor } from '@/platform/rbac';
import { writeSpreadsheet } from '@/platform/spreadsheet';
import {
  commitImport, getCategoryTree, getImport, getProductForEdit, listProducts, previewImport, saveCategory, saveProduct, searchVariants, type ProductInput,
} from './index';

const root = systemActor('test');
const product = (over: Partial<ProductInput>, sku: string, price = 10_000n): ProductInput => ({
  id: null, name: 'Produit', shortDescription: null, description: null, categoryId: '', brandId: null, condition: 'new', axle: null, isUniversal: false, warranty: null,
  specs: [], status: 'published', isFeatured: false, newUntil: null, oemNumbers: [], compatibilities: [], relations: [],
  variants: [{ id: null, sku, barcode: null, label: null, price, salePrice: null, saleStartsAt: null, saleEndsAt: null, availability: 'stock', leadTimeDays: null, lowStockThreshold: 2, weightG: null }],
  ...over,
});
const category = async (name: string, parentId: string | null = null) => {
  await saveCategory(root, { id: null, parentId, name, icon: null, description: null, position: 0, isActive: true });
  const flat = (await getCategoryTree()).flatMap((c) => [c, ...c.children, ...c.children.flatMap((d) => d.children)]);
  return flat.find((c) => c.name === name)!.id;
};
const create = async (input: ProductInput) => {
  const id = await saveProduct(root, input);
  return { id, variantId: (await getProductForEdit(root, id))!.variants[0]!.id };
};
const offer = async (variantId: string) => (await getDb().select().from(variantOffers).where(eq(variantOffers.variantId, variantId)))[0]!;
const addStock = (variantId: string, quantity: number) =>
  adjustStock(root, { variantId, quantity, type: 'initial', reason: 'test', unitCost: null, requestId: uuidv7() });

let freinage: string;
beforeAll(async () => {
  freinage = await category('Freinage');
});

describe('catalogue', () => {
  it('retrouve un produit par nom, SKU et référence OEM avec ou sans tirets', async () => {
    const { id } = await create(product({ name: 'Étrier de frein', categoryId: freinage, oemNumbers: ['47730-0K290'] }, 'rsa-et-001'));
    for (const q of ['Étrier', 'RSA-ET', '477300K290', '47730 0k290']) {
      expect((await listProducts(root, { q })).rows.map((r) => r.id)).toContain(id);
    }
    expect((await searchVariants(root, 'rsa-et'))[0]).toMatchObject({ sku: 'RSA-ET-001', price: '10000' });
  });

  it('refuse les doublons de SKU, les droits insuffisants et archive les variantes retirées', async () => {
    const { id } = await create(product({ name: 'Huile', categoryId: freinage }, 'RSA-HU-001'));
    await expect(saveProduct(root, product({ name: 'Autre', categoryId: freinage }, 'rsa-hu-001'))).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(saveProduct(guestActor, product({ categoryId: freinage }, 'X'))).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await saveProduct(root, product({ id, name: 'Huile', categoryId: freinage }, 'RSA-HU-002'));
    expect((await getProductForEdit(root, id))!.variants.map((v) => v.sku)).toEqual(['RSA-HU-002']);
  });

  it('limite la profondeur des catégories et interdit les boucles', async () => {
    const a = await category('A');
    const b = await category('B', a);
    const c = await category('C', b);
    const base = { icon: null, description: null, position: 0, isActive: true };
    await expect(saveCategory(root, { id: null, parentId: c, name: 'D', ...base })).rejects.toThrow(/3 niveaux/);
    await expect(saveCategory(root, { id: a, parentId: c, name: 'A', ...base })).rejects.toThrow(/elle-même/);
  });

  it('applique la meilleure promotion active, par catégorie parente', async () => {
    const child = await category('Disques', freinage);
    const { variantId } = await create(product({ name: 'Disque', categoryId: child }, 'RSA-DI-001', 45_000n));
    expect(await offer(variantId)).toMatchObject({ listPrice: 45_000n, finalPrice: 45_000n, available: 0 });
    const past = new Date(Date.now() - 60_000);
    const rows = await getDb().insert(promotions).values([
      { name: '-15 %', type: 'percentage', value: 1500, scope: 'category', startsAt: past },
      { name: '-1000', type: 'fixed_amount', value: 1000, scope: 'category', startsAt: past },
      { name: 'finie', type: 'percentage', value: 9000, scope: 'category', startsAt: past, endsAt: past },
    ]).returning();
    await getDb().insert(promotionTargets).values(rows.map((r) => ({ promotionId: r.id, targetId: freinage })));
    expect(await offer(variantId)).toMatchObject({ finalPrice: 38_250n, promotionId: rows[0]!.id });
    await getDb().delete(promotions);
  });

  it('importe un fichier en deux temps, avec erreurs par ligne, une seule fois', async () => {
    const lines = [
      ['IMP-1', 'Plaquettes', 'Freinage', '12000', '4'], ['IMP-2', 'Sans prix', 'Freinage', '', ''],
      ['IMP-1', 'Doublon', 'Freinage', '1', ''], ['IMP-3', 'X', 'Inconnue', '5', ''],
    ];
    const columns = ['SKU', 'Nom', 'Catégorie', 'Prix', 'Stock initial'].map((header, i) => ({ header, value: (r: string[]) => r[i] }));
    const buffer = await writeSpreadsheet('p', columns, lines);
    const id = await previewImport(root, 'products', new File([new Uint8Array(buffer)], 'p.xlsx'));
    expect((await getImport(root, id))!.errors.map((e) => e.line)).toEqual([3, 4, 5]);
    expect(await commitImport(root, id)).toBe(1);
    expect((await searchVariants(root, 'IMP-1'))[0]).toMatchObject({ price: '12000', available: 4 });
    await expect(commitImport(root, id)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('ne crée pas deux fois la même marque de véhicule', async () => {
    const make = await ensureMake(getDb(), 'Toyota');
    expect(await ensureMake(getDb(), 'TOYOTA')).toBe(make);
    expect(await ensureModel(getDb(), make, 'Hilux')).toBe(await ensureModel(getDb(), make, 'Hilux'));
  });
});

describe('stock', () => {
  const stock = async (variantId: string) => {
    const [row] = await getDb().select().from(inventoryItems).where(eq(inventoryItems.variantId, variantId));
    return { onHand: row!.onHand, reserved: row!.reserved };
  };

  it('ne survend pas : dix réservations simultanées sur trois pièces', async () => {
    const { variantId } = await create(product({ name: 'Batterie', categoryId: freinage }, 'RSA-BA-001'));
    await addStock(variantId, 3);
    const results = await Promise.allSettled(Array.from({ length: 10 }, () =>
      getDb().transaction((tx) => reserveStock(tx, 'order_item', [{ variantId, quantity: 1, sourceId: uuidv7() }]))));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    expect(await stock(variantId)).toEqual({ onHand: 3, reserved: 3 });
  });

  it('sort le stock une seule fois et libère les réservations', async () => {
    const { variantId } = await create(product({ name: 'Filtre', categoryId: freinage }, 'RSA-FI-001'));
    await addStock(variantId, 5);
    const [sold, freed] = [uuidv7(), uuidv7()];
    await getDb().transaction((tx) => reserveStock(tx, 'order_item', [{ variantId, quantity: 2, sourceId: sold }, { variantId, quantity: 1, sourceId: freed }]));
    const consume = () => getDb().transaction((tx) => consumeReservations(tx, 'order_item', [sold], { type: 'sale', reference: 'CMD' }));
    await consume();
    await consume();
    await getDb().transaction((tx) => releaseReservations(tx, 'order_item', [freed]));
    expect(await stock(variantId)).toEqual({ onHand: 3, reserved: 0 });
  });

  it('refuse un ajustement sous le stock réservé, les doublons et la modification d’un mouvement', async () => {
    const { variantId } = await create(product({ name: 'Pneu', categoryId: freinage }, 'RSA-PN-001'));
    await addStock(variantId, 2);
    await getDb().transaction((tx) => reserveStock(tx, 'order_item', [{ variantId, quantity: 2, sourceId: uuidv7() }]));
    await expect(addStock(variantId, -1)).rejects.toMatchObject({ code: 'CONFLICT' });
    const movement = { variantId, type: 'adjustment' as const, quantity: 1, idempotencyKey: 'meme-cle' };
    expect(await getDb().transaction((tx) => applyMovement(tx, movement))).toBe(true);
    expect(await getDb().transaction((tx) => applyMovement(tx, movement))).toBe(false);
    await expect(getDb().delete(stockMovements).where(eq(stockMovements.variantId, variantId))).rejects.toThrow();
  });

  it('valide un inventaire en appliquant les écarts', async () => {
    const only = await category('Inventaire');
    const { variantId } = await create(product({ name: 'À compter', categoryId: only }, 'RSA-IN-001'));
    await addStock(variantId, 10);
    const id = await startCount(root, only);
    await addStock(variantId, -1); // vente pendant le comptage
    const line = (await getCount(root, id))!.lines[0]!;
    await expect(saveCount(root, id, {}, true)).rejects.toThrow(/comptées/);
    await saveCount(root, id, { [line.id]: 8 }, true);
    expect((await stock(variantId)).onHand).toBe(7);
    expect((await listStock(root, { q: 'RSA-IN-001' })).rows[0]).toMatchObject({ available: 7 });
  });
});
