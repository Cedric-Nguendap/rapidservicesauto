import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getCategoryBySlug } from '@/modules/storefront';
import { CatalogView } from '../../_components/catalog-view';
import type { SearchParams } from '../../_components/listing-params';

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<SearchParams> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const found = await getCategoryBySlug((await params).slug);
  return found ? { title: found.node.name, description: found.node.description ?? undefined } : {};
}

export default async function CategoryPage({ params, searchParams }: Props) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const found = await getCategoryBySlug(slug);
  if (!found) notFound();
  const { node, trail } = found;
  const parent = trail.at(-1);
  const siblings = node.children.length ? node.children : (parent?.children ?? []);
  const base = node.children.length ? node : parent;
  const chips = siblings.length
    ? [
      ...(base ? [{ label: 'Tout', href: `/categories/${base.slug}`, current: base.id === node.id }] : []),
      ...siblings.map((c) => ({ label: c.name, href: `/categories/${c.slug}`, current: c.id === node.id })),
    ]
    : [];
  return (
    <CatalogView path={`/categories/${slug}`} sp={sp} title={node.name} categoryId={node.id} chips={chips}
      crumbs={[{ label: 'Accueil', href: '/' }, { label: 'Boutique', href: '/boutique' }, ...trail.map((c) => ({ label: c.name, href: `/categories/${c.slug}` })), { label: node.name }]} />
  );
}
