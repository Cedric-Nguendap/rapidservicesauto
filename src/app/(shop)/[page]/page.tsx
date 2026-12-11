import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getPublishedContent } from '@/modules/content';
import { Breadcrumbs, formatDate } from '@/ui/display';

type Props = { params: Promise<{ page: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = await getPublishedContent('page', (await params).page);
  return page ? { title: page.title, description: page.seoDescription ?? page.excerpt ?? undefined } : {};
}

/** Pages d'information publiées depuis le back-office (CGV, livraison et retours, confidentialité…). */
export default async function InfoPage({ params }: Props) {
  const page = await getPublishedContent('page', (await params).page);
  if (!page) notFound();
  return (
    <article className="container-rsa flex max-w-3xl flex-col gap-6 py-8">
      <Breadcrumbs items={[{ label: 'Accueil', href: '/' }, { label: page.title }]} />
      <header>
        <h1 className="font-display text-4xl leading-tight font-bold text-blue-900 uppercase sm:text-5xl">{page.title}</h1>
        <p className="mt-2 text-sm text-steel-500">Mis à jour le {formatDate(page.updatedAt)}</p>
      </header>
      {page.excerpt && <p className="text-lg text-steel-700">{page.excerpt}</p>}
      <div className="prose-rsa" dangerouslySetInnerHTML={{ __html: page.body }} />
    </article>
  );
}
