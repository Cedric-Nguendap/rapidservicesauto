import Link from 'next/link';
import type { Route } from 'next';
import { Car, LayoutGrid, List, SlidersHorizontal, X } from 'lucide-react';
import { searchCatalog } from '@/modules/storefront';
import { ButtonLink } from '@/ui/button';
import { cn } from '@/ui/cn';
import { Breadcrumbs, EmptyState, Pagination } from '@/ui/display';
import { getVehicle } from '../context';
import { CONDITION_LABELS } from './labels';
import { ListingFilters, SortSelect, type FacetCounts } from './listing-controls';
import { all, AVAILABILITY_PARAM, AXLE_PARAM, CONDITION_PARAM, listingHref, parseListing, SORTS, type SearchParams } from './listing-params';
import { ProductCard } from './product-card';
import { formatNumber } from '@/platform/money';

const AVAILABILITY_LABELS = { stock: 'En stock', order: 'Sur commande', out: 'Ruptures incluses' } as const;
const AXLE_CHIPS = { front: 'Avant', rear: 'Arrière' } as const;

export async function CatalogView({ path, sp, title, crumbs, categoryId = null, chips = [] }: {
  path: string; sp: SearchParams; title: string; crumbs: { label: string; href?: string }[]; categoryId?: string | null;
  chips?: { label: string; href: string; current: boolean }[];
}) {
  const vehicle = await getVehicle();
  const params = parseListing(sp);
  const { cards, total, pageCount, facets } = await searchCatalog({
    q: params.q, categoryId, vehicle, filters: params.filters, sort: params.sort, page: params.page, onSale: params.onSale,
  });
  const here = listingHref(path, sp, {});
  const counts: FacetCounts = {
    availability: Object.fromEntries(facets.availability), conditions: Object.fromEntries(facets.conditions), axles: Object.fromEntries(facets.axles),
    brands: facets.brands, verified: vehicle ? (facets.compat.get('verified') ?? 0) : null, priceRange: facets.priceRange,
  };
  const keep = Object.fromEntries((['q', 'tri', 'vue', 'promo'] as const).flatMap((k) => (typeof sp[k] === 'string' ? [[k, sp[k] as string]] : [])));
  const clearHref = listingHref(path, Object.fromEntries(Object.entries(keep)), {});
  const values = {
    dispo: all(sp.dispo), etat: all(sp.etat), marque: all(sp.marque), position: all(sp.position),
    min: params.filters.minPrice?.toString() ?? '', max: params.filters.maxPrice?.toString() ?? '', verifie: params.filters.verifiedOnly,
  };
  const without = (key: string, value: string) => listingHref(path, sp, { [key]: all(sp[key]).filter((v) => v !== value) });
  const active = [
    ...values.dispo.filter((v) => AVAILABILITY_PARAM[v]).map((v) => ({ label: AVAILABILITY_LABELS[AVAILABILITY_PARAM[v]!], href: without('dispo', v) })),
    ...values.etat.filter((v) => CONDITION_PARAM[v]).map((v) => ({ label: CONDITION_LABELS[CONDITION_PARAM[v]!], href: without('etat', v) })),
    ...values.marque.map((v) => ({ label: facets.brands.find((b) => b.slug === v)?.name ?? v, href: without('marque', v) })),
    ...values.position.filter((v) => AXLE_PARAM[v]).map((v) => ({ label: AXLE_CHIPS[AXLE_PARAM[v]!], href: without('position', v) })),
    ...(params.filters.minPrice !== null ? [{ label: `Dès ${formatNumber(params.filters.minPrice)} FCFA`, href: listingHref(path, sp, { min: null }) }] : []),
    ...(params.filters.maxPrice !== null ? [{ label: `Jusqu’à ${formatNumber(params.filters.maxPrice)} FCFA`, href: listingHref(path, sp, { max: null }) }] : []),
    ...(params.filters.verifiedOnly ? [{ label: 'Compatibilité vérifiée', href: listingHref(path, sp, { verifie: null }) }] : []),
    ...(params.onSale ? [{ label: 'En promotion', href: listingHref(path, sp, { promo: null }) }] : []),
  ];
  const filters = (
    <ListingFilters key={here} path={path} hidden={keep} values={values} counts={counts} hasVehicle={!!vehicle} clearHref={clearHref} />
  );
  const toggle = 'flex size-11 items-center justify-center border border-steel-300 sm:size-10';

  return (
    <div className="container-rsa flex flex-col gap-6 py-6 lg:py-8">
      <Breadcrumbs items={crumbs} />
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="font-display text-4xl leading-none font-bold text-blue-900 uppercase sm:text-5xl">{title}</h1>
          <p className="mt-2 text-steel-700">{total} {total > 1 ? 'pièces' : 'pièce'}</p>
        </div>
        {chips.length > 0 && (
          <nav aria-label="Sous-catégories" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 lg:mx-0 lg:flex-wrap lg:justify-end lg:px-0">
            {chips.map((c) => (
              <Link key={c.href} href={c.href as Route} aria-current={c.current ? 'page' : undefined}
                className={cn('flex min-h-11 items-center rounded-full border px-4 text-sm font-semibold whitespace-nowrap no-underline sm:min-h-10',
                  c.current ? 'border-blue-900 bg-blue-900 text-white hover:text-white' : 'border-steel-300 bg-white text-steel-900 hover:border-blue-600')}>
                {c.label}
              </Link>
            ))}
          </nav>
        )}
      </div>

      {vehicle ? (
        <div className="chamfer flex flex-col gap-3 bg-blue-900 px-5 py-4 text-white sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <Car size={24} strokeWidth={1.75} className="flex-none text-yellow-500" aria-hidden="true" />
            <div>
              <p className="text-xs font-semibold tracking-wider text-blue-200 uppercase">Pièces filtrées pour</p>
              <p className="font-display text-xl font-bold">{vehicle.label}</p>
            </div>
          </div>
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-blue-100">
            <span>{facets.compat.get('verified') ?? 0} compatibles vérifiées · {facets.compat.get('unverified') ?? 0} à confirmer</span>
            <Link href={`/vehicule?suite=${encodeURIComponent(here)}` as Route} className="font-semibold text-yellow-500 underline hover:text-white">Changer de véhicule</Link>
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3 rounded-sm border border-blue-200 bg-blue-50 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-center gap-3 text-blue-900">
            <Car size={22} strokeWidth={1.75} className="flex-none text-blue-600" aria-hidden="true" />
            <span><strong>Indiquez votre véhicule</strong> pour ne voir que les pièces compatibles.</span>
          </p>
          <ButtonLink href={`/vehicule?suite=${encodeURIComponent(here)}`} variant="secondary" size="sm">Choisir mon véhicule</ButtonLink>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
        <aside className="hidden lg:block">{filters}</aside>
        <div className="flex min-w-0 flex-col gap-4">
          <details className="group lg:hidden">
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-center gap-2 rounded-sm border border-steel-300 bg-white font-semibold">
              <SlidersHorizontal size={18} aria-hidden="true" />Filtres{active.length > 0 && ` (${active.length})`}
            </summary>
            <div className="mt-3">{filters}</div>
          </details>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {active.length > 0 && <span className="text-steel-500">Filtres actifs :</span>}
              {active.map((a) => (
                <Link key={a.href + a.label} href={a.href as Route} className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-blue-50 px-3 font-semibold text-blue-700 no-underline hover:bg-blue-100">
                  {a.label}<X size={14} aria-label="retirer" />
                </Link>
              ))}
            </div>
            <div className="flex items-center gap-3">
              <SortSelect value={params.sort} options={SORTS.map((s) => ({ ...s, href: listingHref(path, sp, { tri: s.value === 'pertinence' ? null : s.value }) }))} />
              <div className="flex" role="group" aria-label="Affichage">
                <Link href={listingHref(path, sp, { vue: null }) as Route} aria-label="Grille" aria-current={params.view === 'grille' ? 'true' : undefined}
                  className={cn(toggle, 'rounded-l-sm', params.view === 'grille' ? 'border-blue-900 bg-blue-900 text-white hover:text-white' : 'bg-white text-steel-700')}><LayoutGrid size={18} /></Link>
                <Link href={listingHref(path, sp, { vue: 'liste' }) as Route} aria-label="Liste" aria-current={params.view === 'liste' ? 'true' : undefined}
                  className={cn(toggle, '-ml-px rounded-r-sm', params.view === 'liste' ? 'border-blue-900 bg-blue-900 text-white hover:text-white' : 'bg-white text-steel-700')}><List size={18} /></Link>
              </div>
            </div>
          </div>

          {cards.length ? (
            <ul className={cn('grid gap-3 sm:gap-4', params.view === 'liste' ? 'grid-cols-1' : 'grid-cols-2 xl:grid-cols-3')}>
              {cards.map((p) => <li key={p.id} className="flex [&>article]:flex-1"><ProductCard product={p} layout={params.view} /></li>)}
            </ul>
          ) : (
            <EmptyState title={params.q ? `Aucun résultat pour « ${params.q} »` : 'Aucune pièce ne correspond'}
              action={active.length ? <ButtonLink href={clearHref} variant="outline" size="sm">Effacer les filtres</ButtonLink> : undefined}>
              Essayez une autre référence, retirez un filtre ou envoyez-nous une demande : nous cherchons la pièce pour vous.
            </EmptyState>
          )}
          <Pagination page={params.page} pageCount={pageCount} hrefFor={(p) => listingHref(path, sp, p > 1 ? { page: String(p) } : {})} />
          <div className="flex flex-col gap-3 rounded-sm border border-dashed border-blue-200 bg-blue-50 p-5 sm:flex-row sm:items-center sm:justify-between">
            <p><strong>Vous ne voyez pas votre pièce&nbsp;?</strong> Envoyez-nous une photo ou la référence, nous la cherchons pour vous.</p>
            <ButtonLink href="/demande-piece" variant="secondary" size="sm" className="flex-none">Faire une demande</ButtonLink>
          </div>
        </div>
      </div>
    </div>
  );
}
