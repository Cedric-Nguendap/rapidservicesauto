import { beforeAll, describe, expect, it } from 'vitest';
import { getCategoryTree, getProductForEdit, saveCategory, saveProduct, type CompatibilityInput } from '@/modules/catalog';
import { adjustStock } from '@/modules/inventory';
import { ensureMake, ensureModel } from '@/modules/vehicles';
import { vehicleEngines } from '@/modules/vehicles/infra/schema';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { systemActor } from '@/platform/rbac';
import type { ListingFilters } from './domain/facets';
import { getCategoryBySlug, getProductPage, searchCatalog } from './index';

const root = systemActor('test');
const none: ListingFilters = { verifiedOnly: false, availability: [], conditions: [], brands: [], axles: [], minPrice: null, maxPrice: null };
let categoryId: string;
let makeId: string;
let modelId: string;
let engineId: string;

const product = async (name: string, options: { compat?: Omit<CompatibilityInput, 'notes'>[]; universal?: boolean; oem?: string[]; stock?: number; price?: bigint }) => {
  const id = await saveProduct(root, {
    id: null, name, shortDescription: null, description: null, categoryId, brandId: null, condition: 'new', axle: null, isUniversal: options.universal ?? false,
    warranty: null, specs: [], status: 'published', isFeatured: false, newUntil: null, oemNumbers: options.oem ?? [], relations: [],
    compatibilities: (options.compat ?? []).map((c) => ({ ...c, notes: null })),
    variants: [{ id: null, sku: `SF-${name.slice(0, 12).toUpperCase().replace(/\W/g, '')}`, barcode: null, label: null, price: options.price ?? 10_000n, salePrice: null, saleStartsAt: null, saleEndsAt: null, availability: 'stock', leadTimeDays: null, lowStockThreshold: 2, weightG: null }],
  });
  if (options.stock) {
    const variantId = (await getProductForEdit(root, id))!.variants[0]!.id;
    await adjustStock(root, { variantId, quantity: options.stock, type: 'initial', reason: 'test', unitCost: null, requestId: uuidv7() });
  }
  return id;
};

beforeAll(async () => {
  await saveCategory(root, { id: null, parentId: null, name: 'Vitrine test', icon: null, description: null, position: 0, isActive: true });
  categoryId = (await getCategoryTree()).find((c) => c.name === 'Vitrine test')!.id;
  makeId = await ensureMake(getDb(), 'Marque vitrine');
  modelId = await ensureModel(getDb(), makeId, 'Modèle vitrine');
  const [engine] = await getDb().insert(vehicleEngines).values({ modelId, label: '2.4 D', yearFrom: 2016, yearTo: 2020 }).returning();
  engineId = engine!.id;
  const strict = { makeId, modelId, engineId, yearFrom: 2016, yearTo: 2020, verified: true };
  await product('Disque vitrine vérifié', { compat: [strict], oem: ['43512-0K060'], stock: 5, price: 45_000n });
  await product('Plaquette vitrine probable', { compat: [{ makeId, modelId, engineId: null, yearFrom: null, yearTo: null, verified: false }], price: 18_000n });
  await product('Liquide vitrine universel', { universal: true, stock: 1, price: 6_500n });
  await product('Filtre vitrine toute la marque', { compat: [{ makeId, modelId: null, engineId: null, yearFrom: null, yearTo: null, verified: true }], stock: 3 });
  await product('Courroie vitrine autre marque', { compat: [{ ...strict, makeId: await ensureMake(getDb(), 'Autre marque vitrine'), modelId: null, engineId: null }] });
});

const names = (cards: { name: string }[]) => cards.map((c) => c.name).sort();

describe('recherche de la vitrine', () => {
  it('indique la compatibilité avec le véhicule complet et exclut les pièces d’autres véhicules', async () => {
    const vehicle = { makeId, modelId, year: 2018, engineId };
    const { cards, facets } = await searchCatalog({ categoryId, vehicle, filters: none, sort: 'pertinence', page: 1 });
    expect(Object.fromEntries(cards.map((c) => [c.name, c.compat]))).toEqual({
      'Disque vitrine vérifié': 'verified', 'Plaquette vitrine probable': 'unverified',
      'Liquide vitrine universel': 'verified', 'Filtre vitrine toute la marque': 'verified',
    });
    expect(facets.compat.get('verified')).toBe(3);
    const verified = await searchCatalog({ categoryId, vehicle, filters: { ...none, verifiedOnly: true }, sort: 'prix-asc', page: 1 });
    expect(verified.cards.map((c) => c.name)).toEqual(['Liquide vitrine universel', 'Filtre vitrine toute la marque', 'Disque vitrine vérifié']);
  });

  it('ne déclare pas « vérifiée » une compatibilité qui dépend d’une motorisation non précisée', async () => {
    const { cards } = await searchCatalog({ categoryId, vehicle: { makeId, modelId, year: 2018, engineId: null }, filters: none, sort: 'pertinence', page: 1 });
    expect(cards.find((c) => c.name === 'Disque vitrine vérifié')!.compat).toBe('unverified');
    const outOfRange = await searchCatalog({ categoryId, vehicle: { makeId, modelId, year: 2023, engineId }, filters: none, sort: 'pertinence', page: 1 });
    expect(names(outOfRange.cards)).not.toContain('Disque vitrine vérifié');
  });

  it('trouve par préfixe de mot, sans accent, et par référence OEM saisie sans tiret', async () => {
    expect(names((await searchCatalog({ q: 'disq verif', vehicle: null, filters: none, sort: 'pertinence', page: 1 })).cards)).toEqual(['Disque vitrine vérifié']);
    expect(names((await searchCatalog({ q: '435120K060', vehicle: null, filters: none, sort: 'pertinence', page: 1 })).cards)).toEqual(['Disque vitrine vérifié']);
    expect((await searchCatalog({ q: '%%', vehicle: null, filters: none, sort: 'pertinence', page: 1 })).total).toBe(0);
  });

  it('classe les disponibilités et filtre par prix', async () => {
    const { facets, cards } = await searchCatalog({ categoryId, vehicle: null, filters: { ...none, availability: ['stock'], maxPrice: 20_000 }, sort: 'prix-asc', page: 1 });
    expect(cards.map((c) => [c.name, c.bucket, c.lowStock])).toEqual([['Liquide vitrine universel', 'stock', true], ['Filtre vitrine toute la marque', 'stock', false]]);
    expect(facets.availability.get('out')).toBe(2);
  });

  it('construit la fiche produit avec fil d’Ariane, références et véhicules compatibles', async () => {
    const card = (await searchCatalog({ q: 'disque vitrine', vehicle: null, filters: none, sort: 'pertinence', page: 1 })).cards[0]!;
    const page = await getProductPage(card.slug, { makeId, modelId, year: 2019, engineId });
    expect(page!.compat).toBe('verified');
    expect(page!.trail.map((c) => c.name)).toEqual(['Vitrine test']);
    expect(page!.oem).toEqual(['43512-0K060']);
    expect(page!.compatibilities).toEqual([{ vehicle: 'Marque vitrine Modèle vitrine 2.4 D', years: '2016 – 2020', notes: null, verified: true }]);
    expect(page!.related.length).toBeGreaterThan(0);
    expect((await getCategoryBySlug('vitrine-test'))!.node.name).toBe('Vitrine test');
    expect(await getProductPage('inexistant', null)).toBeNull();
  });
});
