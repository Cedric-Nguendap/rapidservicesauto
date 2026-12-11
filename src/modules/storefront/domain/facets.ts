/**
 * Filtres et facettes du catalogue, en fonctions pures (testées).
 * Chaque compteur d'une facette ignore le filtre de cette même facette : le visiteur voit
 * combien de résultats il obtiendrait en cochant une autre valeur.
 */
export type AvailabilityBucket = 'stock' | 'order' | 'out';
export type Compat = 'verified' | 'unverified' | 'none' | null;

export interface ListingRow {
  id: string;
  brand: string | null;
  brandName: string | null;
  condition: 'new' | 'used' | 'refurbished';
  axle: 'front' | 'rear' | null;
  bucket: AvailabilityBucket;
  compat: Compat;
  price: number;
  rank: number;
  createdAt: number;
}

export interface ListingFilters {
  verifiedOnly: boolean;
  availability: AvailabilityBucket[];
  conditions: string[];
  brands: string[];
  axles: string[];
  minPrice: number | null;
  maxPrice: number | null;
}

export type Sort = 'pertinence' | 'prix-asc' | 'prix-desc' | 'nouveautes';

type Facet = 'verified' | 'availability' | 'conditions' | 'brands' | 'axles' | 'price';
const tests: Record<Facet, (r: ListingRow, f: ListingFilters) => boolean> = {
  verified: (r, f) => !f.verifiedOnly || r.compat === 'verified',
  availability: (r, f) => !f.availability.length || f.availability.includes(r.bucket),
  conditions: (r, f) => !f.conditions.length || f.conditions.includes(r.condition),
  brands: (r, f) => !f.brands.length || (!!r.brand && f.brands.includes(r.brand)),
  axles: (r, f) => !f.axles.length || (!!r.axle && f.axles.includes(r.axle)),
  price: (r, f) => (f.minPrice === null || r.price >= f.minPrice) && (f.maxPrice === null || r.price <= f.maxPrice),
};
const matches = (row: ListingRow, filters: ListingFilters, except?: Facet) =>
  (Object.keys(tests) as Facet[]).every((facet) => facet === except || tests[facet](row, filters));

const countBy = <K extends string>(rows: ListingRow[], key: (r: ListingRow) => K | null) => {
  const counts = new Map<K, number>();
  for (const row of rows) {
    const k = key(row);
    if (k !== null) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return counts;
};

export function applyListing(rows: ListingRow[], filters: ListingFilters, sort: Sort) {
  const results = rows.filter((r) => matches(r, filters));
  const compare: Record<Sort, (a: ListingRow, b: ListingRow) => number> = {
    pertinence: (a, b) => b.rank - a.rank || Number(b.bucket === 'stock') - Number(a.bucket === 'stock') || b.createdAt - a.createdAt,
    'prix-asc': (a, b) => a.price - b.price,
    'prix-desc': (a, b) => b.price - a.price,
    nouveautes: (a, b) => b.createdAt - a.createdAt,
  };
  results.sort((a, b) => compare[sort](a, b) || a.id.localeCompare(b.id));

  const brandNames = new Map(rows.filter((r) => r.brand).map((r) => [r.brand!, r.brandName ?? r.brand!]));
  const prices = rows.map((r) => r.price);
  return {
    results,
    facets: {
      availability: countBy(rows.filter((r) => matches(r, filters, 'availability')), (r) => r.bucket),
      conditions: countBy(rows.filter((r) => matches(r, filters, 'conditions')), (r) => r.condition),
      axles: countBy(rows.filter((r) => matches(r, filters, 'axles')), (r) => r.axle),
      brands: [...countBy(rows.filter((r) => matches(r, filters, 'brands')), (r) => r.brand)]
        .map(([slug, count]) => ({ slug, name: brandNames.get(slug)!, count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
      compat: countBy(rows.filter((r) => matches(r, filters, 'verified')), (r) => r.compat),
      priceRange: prices.length ? { min: Math.min(...prices), max: Math.max(...prices) } : null,
    },
  };
}

/** Transforme la saisie libre en requête plein texte par préfixes : « plaq av » → plaq:* & av:*. */
export function toPrefixQuery(text: string): string | null {
  const tokens = text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).slice(0, 8);
  return tokens.length ? tokens.map((t) => `${t}:*`).join(' & ') : null;
}
