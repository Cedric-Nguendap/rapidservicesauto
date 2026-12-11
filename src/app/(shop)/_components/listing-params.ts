import type { AvailabilityBucket, ListingFilters, Sort } from '@/modules/storefront';

export type SearchParams = Record<string, string | string[] | undefined>;

export const all = (v: string | string[] | undefined): string[] => (Array.isArray(v) ? v : v ? [v] : []);
export const first = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

/** Valeurs d'URL en français, traduites vers les valeurs du domaine. */
export const AVAILABILITY_PARAM: Record<string, AvailabilityBucket> = { 'en-stock': 'stock', 'sur-commande': 'order', rupture: 'out' };
export const CONDITION_PARAM: Record<string, 'new' | 'used' | 'refurbished'> = { neuf: 'new', occasion: 'used', reconditionne: 'refurbished' };
export const AXLE_PARAM: Record<string, 'front' | 'rear'> = { avant: 'front', arriere: 'rear' };
export const SORTS: { value: Sort; label: string }[] = [
  { value: 'pertinence', label: 'Pertinence' }, { value: 'prix-asc', label: 'Prix croissant' },
  { value: 'prix-desc', label: 'Prix décroissant' }, { value: 'nouveautes', label: 'Nouveautés' },
];
export const NO_FILTERS: ListingFilters = { verifiedOnly: false, availability: [], conditions: [], brands: [], axles: [], minPrice: null, maxPrice: null };

const pick = <T extends string>(values: string[], map: Record<string, T>): T[] => values.flatMap((v) => (map[v] ? [map[v]] : []));
const amount = (v: string | string[] | undefined): number | null => {
  const digits = (first(v) ?? '').replace(/\D/g, '');
  return digits ? Number(digits) : null;
};

export function parseListing(sp: SearchParams) {
  return {
    q: first(sp.q)?.trim().slice(0, 100) || undefined,
    onSale: first(sp.promo) === '1',
    view: first(sp.vue) === 'liste' ? ('liste' as const) : ('grille' as const),
    sort: SORTS.find((s) => s.value === first(sp.tri))?.value ?? 'pertinence',
    page: Math.min(500, Math.max(1, Number.parseInt(first(sp.page) ?? '1', 10) || 1)),
    filters: {
      verifiedOnly: first(sp.verifie) === '1',
      availability: pick(all(sp.dispo), AVAILABILITY_PARAM),
      conditions: pick(all(sp.etat), CONDITION_PARAM),
      brands: all(sp.marque).slice(0, 20),
      axles: pick(all(sp.position), AXLE_PARAM),
      minPrice: amount(sp.min),
      maxPrice: amount(sp.max),
    } satisfies ListingFilters,
  };
}

/** URL de la liste avec des paramètres modifiés ; tout changement ramène à la première page. */
export function listingHref(path: string, sp: SearchParams, changes: Record<string, string | string[] | null>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(sp)) {
    if (key === 'page' || key in changes) continue;
    for (const v of all(value)) params.append(key, v);
  }
  for (const [key, value] of Object.entries(changes)) for (const v of value === null ? [] : all(value)) params.append(key, v);
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}
