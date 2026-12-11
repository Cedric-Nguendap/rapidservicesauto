import type { Metadata } from 'next';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import { getPublishedContent } from '@/modules/content';
import { ButtonLink } from '@/ui/button';
import { Breadcrumbs, formatDate } from '@/ui/display';

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const article = await getPublishedContent('article', (await params).slug);
  if (!article) return {};
  return { title: article.title, description: article.seoDescription ?? article.excerpt ?? undefined, openGraph: article.coverUrl ? { images: [article.coverUrl] } : undefined };
}

export default async function ArticlePage({ params }: Props) {
  const article = await getPublishedContent('article', (await params).slug);
  if (!article) notFound();
  return (
    <article className="container-rsa flex max-w-3xl flex-col gap-6 py-8">
      <Breadcrumbs items={[{ label: 'Accueil', href: '/' }, { label: 'Conseils', href: '/conseils' }, { label: article.title }]} />
      <header className="flex flex-col gap-3">
        {article.topic && <p className="text-sm font-bold tracking-wider text-blue-600 uppercase">{article.topic}</p>}
        <h1 className="font-display text-4xl leading-tight font-bold text-blue-900 sm:text-5xl">{article.title}</h1>
        <p className="text-sm text-steel-500">Publié le {formatDate(article.publishedAt)}</p>
      </header>
      {article.coverUrl && (
        <div className="relative aspect-[16/9] overflow-hidden rounded-sm bg-steel-100">
          <Image src={article.coverUrl} alt="" fill priority sizes="(min-width: 768px) 768px, 100vw" className="object-cover" />
        </div>
      )}
      {article.excerpt && <p className="text-lg text-steel-700">{article.excerpt}</p>}
      <div className="prose-rsa" dangerouslySetInnerHTML={{ __html: article.body }} />
      <aside className="chamfer flex flex-col items-start gap-3 bg-blue-900 p-6 text-white">
        <p className="font-display text-2xl font-bold uppercase">Besoin d’un mécanicien&nbsp;?</p>
        <p className="text-blue-100">Nos mécaniciens interviennent sur toutes les marques. Réservez un créneau en ligne.</p>
        <ButtonLink href="/garage/rendez-vous" size="sm">Prendre rendez-vous</ButtonLink>
      </aside>
    </article>
  );
}
