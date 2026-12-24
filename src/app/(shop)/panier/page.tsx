import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import type { Route } from 'next';
import { Package, ShoppingCart } from 'lucide-react';
import { getCart } from '@/modules/sales';
import { vatRateLabel, withVat } from '@/platform/money/tax';
import { ButtonLink } from '@/ui/button';
import { Alert, Breadcrumbs, EmptyState, fcfa, Price } from '@/ui/display';
import { ActionButton, ActionForm, SubmitButton, TextField } from '@/ui/form';
import { couponAction } from '../actions';
import { getCartOwner } from '../context';
import { CartQuantity } from '../_components/cart-buttons';

export const metadata: Metadata = { title: 'Panier', robots: { index: false } };

export default async function CartPage() {
  const cart = await getCart(await getCartOwner());
  // Prix affichés TTC quand la TVA est activée (comme sur les fiches produit).
  const ttc = (amount: bigint) => withVat(amount, cart.vatRateBps);
  return (
    <div className="container-rsa flex flex-col gap-6 py-6 lg:py-8">
      <Breadcrumbs items={[{ label: 'Accueil', href: '/' }, { label: 'Panier' }]} />
      <h1 className="font-display text-4xl font-bold text-blue-900 uppercase">Mon panier{cart.itemCount > 0 && <span className="text-steel-500"> ({cart.itemCount})</span>}</h1>
      {!cart.lines.length ? (
        <EmptyState title="Votre panier est vide" icon={ShoppingCart} action={<ButtonLink href="/boutique">Parcourir la boutique</ButtonLink>}>
          Recherchez une pièce par véhicule, par catégorie ou par référence.
        </EmptyState>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
          <div className="flex flex-col gap-4">
            {cart.notices.length > 0 && (
              <Alert tone="warning" title="Votre panier a changé">
                <ul className="list-disc pl-5">{cart.notices.map((n) => <li key={n}>{n}</li>)}</ul>
              </Alert>
            )}
            <ul className="divide-y divide-steel-200 rounded-sm border border-steel-200 bg-white">
              {cart.lines.map((l) => (
                <li key={l.variantId} className="flex gap-4 p-4">
                  <Link href={`/produits/${l.slug}` as Route} className="relative flex size-20 flex-none items-center justify-center bg-steel-50 sm:size-24">
                    {l.imageUrl ? <Image src={l.imageUrl} alt="" fill sizes="96px" className="object-contain p-2" /> : <Package size={32} strokeWidth={1.25} className="text-blue-600" aria-hidden="true" />}
                  </Link>
                  <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:justify-between">
                    <div className="flex min-w-0 flex-col gap-1">
                      <Link href={`/produits/${l.slug}` as Route} className="font-display text-lg leading-tight font-semibold text-steel-900 no-underline hover:text-blue-600">{l.name}</Link>
                      <span className="font-mono text-xs text-steel-500">{l.sku}{l.label && ` · ${l.label}`}</span>
                      <span className="text-sm text-steel-700">{fcfa(ttc(l.unitPrice))} l’unité{l.promoted && <s className="ml-2 text-steel-500">{fcfa(ttc(l.listPrice))}</s>}</span>
                      {l.issue && <span className="text-sm font-semibold text-danger-700">{l.issue === 'unavailable' ? 'Plus disponible' : l.available > 0 ? `Seulement ${l.available} en stock` : 'Plus en stock'}</span>}
                      <CartQuantity variantId={l.variantId} quantity={l.quantity} max={l.availability === 'stock' ? Math.max(l.available, 1) : 99} />
                    </div>
                    <Price amount={ttc(l.lineTotal)} size="sm" className="sm:justify-end" />
                  </div>
                </li>
              ))}
            </ul>
            <Link href="/boutique" className="text-sm underline">Continuer mes achats</Link>
          </div>

          <aside className="flex flex-col gap-4 rounded-sm border border-steel-200 bg-white p-5 lg:sticky lg:top-4">
            <h2 className="font-display text-2xl font-bold uppercase">Récapitulatif</h2>
            <dl className="flex flex-col gap-2 text-sm">
              <div className="flex justify-between"><dt>Sous-total{cart.vatRateBps ? ' HT' : ''}</dt><dd className="font-semibold tabular-nums">{fcfa(cart.subtotal)}</dd></div>
              {cart.coupon?.ok && cart.discount > 0n && (
                <div className="flex justify-between text-success-700"><dt>Code {cart.coupon.code}</dt><dd className="font-semibold tabular-nums">−{fcfa(cart.discount)}</dd></div>
              )}
              {cart.coupon?.ok && cart.coupon.freeShipping && <div className="flex justify-between text-success-700"><dt>Code {cart.coupon.code}</dt><dd>Livraison offerte</dd></div>}
              {cart.vatRateBps ? <div className="flex justify-between"><dt>TVA {vatRateLabel(cart.vatRateBps)}</dt><dd className="font-semibold tabular-nums">{fcfa(cart.tax)}</dd></div> : null}
              <div className="flex justify-between text-steel-500"><dt>Livraison</dt><dd>Calculée à l’étape suivante</dd></div>
              <div className="mt-2 flex items-baseline justify-between border-t border-steel-200 pt-3"><dt className="font-semibold">Total{cart.vatRateBps ? ' TTC' : ''}</dt><dd><Price amount={cart.totalWithTax} /></dd></div>
            </dl>
            {cart.coupon?.ok ? (
              <ActionButton action={couponAction} fields={{ remove: '1' }} variant="link">Retirer le code {cart.coupon.code}</ActionButton>
            ) : (
              <ActionForm action={couponAction} success="toast" className="flex-row items-end gap-2">
                <TextField name="code" label="Code promo" className="flex-1" autoComplete="off" />
                <SubmitButton variant="neutral" size="md">Appliquer</SubmitButton>
              </ActionForm>
            )}
            <ButtonLink href="/commande" size="lg" aria-disabled={cart.hasIssues || undefined} className="w-full">Passer la commande</ButtonLink>
            {cart.hasIssues && <p className="text-sm text-danger-700">Corrigez les articles signalés pour continuer.</p>}
            <p className="text-xs text-steel-500">Les prix et la disponibilité sont vérifiés à nouveau lors de la commande.</p>
          </aside>
        </div>
      )}
    </div>
  );
}
