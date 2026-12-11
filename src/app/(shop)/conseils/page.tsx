import type { Metadata } from 'next';
import Link from 'next/link';
import type { Route } from 'next';
import { listArticles } from '@/modules/content';
import { cn } from '@/ui/cn';
import { Breadcrumbs, EmptyState, Pagination } from '@/ui/display';
import { first, type SearchParams } from '../_components/listing-params';
import { ArticleCard } from '../_components/article-card';

export const metadata: Metadata = { title: 'Conseils d’atelier', description: 'Conseils d’entretien et de réparation par les mécaniciens de Rapide Services Auto.' };

export default async function ArticlesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const topic = first(sp.theme);
  const page = Math.max(1, Number(first(sp.page)) || 1);
  const { rows, pageCount, topics } = await listArticles({ page, topic });
  const href = (p: number) => `/conseils?${new URLSearchParams({ ...(topic ? { theme: topic } : {}), ...(p > 1 ? { page: String(p) } : {}) })}`;
  const chip = (active: boolean) => cn('flex min-h-11 items-center rounded-full border px-4 text-sm font-semibold no-underline sm:min-h-10',
    active ? 'border-blue-900 bg-blue-900 text-white hover:text-white' : 'border-steel-300 bg-white text-steel-900 hover:border-blue-600');
  return (
    <div className="container-rsa flex flex-col gap-6 py-8">
      <Breadcrumbs items={[{ label: 'Accueil', href: '/' }, { label: 'Conseils' }]} />
      <h1 className="font-display text-4xl font-bold text-blue-900 uppercase sm:text-5xl">Conseils d’atelier</h1>
      {topics.length > 1 && (
        <nav aria-label="Thèmes" className="flex flex-wrap gap-2">
          <Link href="/conseils" className={chip(!topic)} aria-current={!topic ? 'page' : undefined}>Tous</Link>
          {topics.map((t) => <Link key={t} href={`/conseils?theme=${encodeURIComponent(t)}` as Route} className={chip(t === topic)} aria-current={t === topic ? 'page' : undefined}>{t}</Link>)}
        </nav>
      )}
      {rows.length ? (
        <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{rows.map((a) => <li key={a.id}><ArticleCard article={a} /></li>)}</ul>
      ) : <EmptyState title="Aucun article publié pour le moment" />}
      <Pagination page={page} pageCount={pageCount} hrefFor={href} />
    </div>
  );
}
