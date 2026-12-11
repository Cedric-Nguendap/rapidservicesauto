import type { Metadata } from 'next';
import { getCategoryTree } from '@/modules/catalog';
import { CatalogView } from '../_components/catalog-view';
import { first, type SearchParams } from '../_components/listing-params';

export async function generateMetadata({ searchParams }: { searchParams: Promise<SearchParams> }): Promise<Metadata> {
  const q = first((await searchParams).q);
  return { title: q ? `Recherche « ${q.slice(0, 60)} »` : 'Boutique', robots: q ? { index: false } : undefined };
}

export default async function ShopPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const q = first(sp.q)?.trim();
  const tree = await getCategoryTree();
  const title = q ? `« ${q.slice(0, 60)} »` : first(sp.promo) === '1' ? 'Promotions' : 'Boutique';
  return (
    <CatalogView path="/boutique" sp={sp} title={title}
      crumbs={[{ label: 'Accueil', href: '/' }, { label: 'Boutique', href: q ? '/boutique' : undefined }, ...(q ? [{ label: 'Recherche' }] : [])]}
      chips={q ? [] : tree.map((c) => ({ label: c.name, href: `/categories/${c.slug}`, current: false }))} />
  );
}
