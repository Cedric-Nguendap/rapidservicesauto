import Image from 'next/image';
import Link from 'next/link';
import type { Route } from 'next';
import { Wrench } from 'lucide-react';
import { formatDate } from '@/ui/display';

export function ArticleCard({ article: a }: { article: { slug: string; title: string; excerpt: string | null; topic: string | null; publishedAt: Date | null; coverUrl: string | null } }) {
  return (
    <Link href={`/conseils/${a.slug}` as Route} className="group flex h-full flex-col overflow-hidden rounded-sm border border-steel-200 bg-white text-steel-900 no-underline hover:border-blue-200 hover:shadow-md">
      <span className="blueprint relative flex aspect-[16/9] items-center justify-center">
        {a.coverUrl ? <Image src={a.coverUrl} alt="" fill sizes="(min-width: 1024px) 400px, 100vw" className="object-cover" /> : <Wrench size={48} strokeWidth={1} className="text-white/40" aria-hidden="true" />}
      </span>
      <span className="flex flex-1 flex-col gap-2 p-5">
        {a.topic && <span className="text-xs font-bold tracking-wider text-blue-600 uppercase">{a.topic}</span>}
        <span className="font-display text-xl leading-tight font-bold group-hover:text-blue-600">{a.title}</span>
        {a.excerpt && <span className="text-sm text-steel-700">{a.excerpt}</span>}
        <span className="mt-auto pt-2 text-xs text-steel-500">{formatDate(a.publishedAt)}</span>
      </span>
    </Link>
  );
}
