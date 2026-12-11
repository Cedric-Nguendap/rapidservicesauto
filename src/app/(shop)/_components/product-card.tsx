import Image from 'next/image';
import Link from 'next/link';
import type { Route } from 'next';
import { Package } from 'lucide-react';
import type { ProductCardData } from '@/modules/storefront';
import { ButtonLink } from '@/ui/button';
import { cn } from '@/ui/cn';
import { Price, Tag } from '@/ui/display';
import { AddToCartButton } from './cart-buttons';
import { CONDITION_LABELS } from './labels';
import { CompatBadge, StockStatus } from './status';

function CardAction({ p }: { p: ProductCardData }) {
  const href = `/produits/${p.slug}`;
  if (p.variantCount > 1) return <ButtonLink href={href} variant="outline" size="sm" className="w-full">Choisir une version</ButtonLink>;
  if (p.bucket === 'out') return <ButtonLink href={`${href}#alerte`} variant="neutral" size="sm" className="w-full"><span className="sm:hidden">M’alerter</span><span className="max-sm:hidden">M’alerter du retour</span></ButtonLink>;
  if (p.bucket === 'order') return <AddToCartButton variantId={p.variantId} label="Commander" shortLabel="Commander" variant="outline" />;
  return <AddToCartButton variantId={p.variantId} />;
}

export function ProductCard({ product: p, layout = 'grille' }: { product: ProductCardData; layout?: 'grille' | 'liste' }) {
  const list = layout === 'liste';
  return (
    <article className={cn('relative flex overflow-hidden rounded-sm border border-steel-200 bg-white transition-shadow duration-150 hover:border-blue-200 hover:shadow-md', list ? 'flex-row' : 'flex-col')}>
      <div className={cn('relative flex-none bg-steel-50', list ? 'w-32 sm:w-48' : 'aspect-[4/3]')}>
        {p.imageUrl
          ? <Image src={p.imageUrl} alt="" fill sizes="(min-width: 1024px) 300px, 50vw" className="object-contain p-4" />
          : <div className="flex h-full min-h-28 items-center justify-center"><Package size={48} strokeWidth={1.25} className="text-blue-600" aria-hidden="true" /></div>}
        <div className="absolute top-3 left-3 flex gap-1.5">
          {p.discount > 0 && <Tag kind="promo">−{p.discount} %</Tag>}
          {p.isNew && <Tag kind="new">Nouveau</Tag>}
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-3 sm:p-4">
        <span className="truncate text-xs font-semibold tracking-wider text-steel-500 uppercase">
          {[p.brand, CONDITION_LABELS[p.condition]].filter(Boolean).join(' · ')}
        </span>
        <h3 className="font-display text-lg leading-tight font-semibold text-steel-900">
          <Link href={`/produits/${p.slug}` as Route} className="text-inherit no-underline after:absolute after:inset-0 hover:text-blue-600">{p.name}</Link>
        </h3>
        <span className="truncate font-mono text-xs text-steel-500">{p.sku}{p.oem && ` · OEM ${p.oem}`}</span>
        <CompatBadge compat={p.compat} />
        <div className="mt-auto pt-2"><Price amount={p.finalPrice} was={p.discount > 0 ? p.listPrice : null} /></div>
        <StockStatus bucket={p.bucket} available={p.available} lowStock={p.lowStock} leadTimeDays={p.leadTimeDays} />
        <div className="relative z-10 mt-2"><CardAction p={p} /></div>
      </div>
    </article>
  );
}

/** Version compacte (« Souvent achetés ensemble »). */
export function MiniProductCard({ product: p }: { product: ProductCardData }) {
  return (
    <Link href={`/produits/${p.slug}` as Route} className="flex items-center gap-3 rounded-sm border border-steel-200 bg-white p-3 text-steel-900 no-underline hover:border-blue-200 hover:shadow-md">
      <span className="relative flex size-20 flex-none items-center justify-center bg-steel-50">
        {p.imageUrl ? <Image src={p.imageUrl} alt="" fill sizes="80px" className="object-contain p-2" /> : <Package size={32} strokeWidth={1.25} className="text-blue-600" aria-hidden="true" />}
      </span>
      <span className="flex min-w-0 flex-col gap-1">
        <span className="font-display leading-tight font-semibold">{p.name}</span>
        <Price amount={p.finalPrice} size="sm" />
      </span>
    </Link>
  );
}
