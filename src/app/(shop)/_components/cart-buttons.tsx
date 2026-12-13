'use client';

import { useState } from 'react';
import { Heart, Minus, Plus, ShoppingCart, Trash2 } from 'lucide-react';
import { ActionForm, SubmitButton, TextField } from '@/ui/form';
import { type ButtonVariant } from '@/ui/button';
import { cn } from '@/ui/cn';
import { toast } from '@/ui/toast';
import { addToCartAction, backInStockAction, toggleFavoriteAction, updateCartLineAction } from '../actions';

/** Favori : pour un visiteur, l'action renvoie vers la connexion puis revient sur la page. */
export function FavoriteButton({ productId, active, returnTo, withLabel = false }: { productId: string; active: boolean; returnTo: string; withLabel?: boolean }) {
  return (
    <ActionForm action={toggleFavoriteAction} success="toast" className="contents">
      <input type="hidden" name="productId" value={productId} />
      <input type="hidden" name="suite" value={returnTo} />
      <button type="submit" aria-pressed={active} aria-label={withLabel ? undefined : active ? 'Retirer des favoris' : 'Ajouter aux favoris'}
        className={cn('flex min-h-12 min-w-12 flex-none items-center justify-center gap-2 rounded-sm border px-3 text-sm font-semibold',
          active ? 'border-orange-500 bg-orange-50 text-orange-700' : 'border-steel-300 bg-white text-blue-900 hover:bg-steel-50')}>
        <Heart size={20} strokeWidth={1.75} fill={active ? 'currentColor' : 'none'} aria-hidden="true" />
        {withLabel && (active ? 'Retirer des favoris' : 'Ajouter aux favoris')}
      </button>
    </ActionForm>
  );
}

const added = (message?: string) => toast(message ?? 'Article ajouté au panier.', { href: '/panier', label: 'Voir le panier' });

export function AddToCartButton({ variantId, label = 'Ajouter au panier', shortLabel = 'Ajouter', variant = 'primary', className }: {
  variantId: string; label?: string; shortLabel?: string; variant?: ButtonVariant; className?: string;
}) {
  return (
    <ActionForm action={addToCartAction} success="none" onSuccess={(s) => added(s.message)} className="gap-2">
      <input type="hidden" name="variantId" value={variantId} />
      <SubmitButton variant={variant} size="sm" pendingLabel="Ajout…" className={cn('w-full', className)}>
        <span className="sm:hidden">{shortLabel}</span><span className="max-sm:hidden">{label}</span>
      </SubmitButton>
    </ActionForm>
  );
}

/** Bloc d'achat de la fiche produit : quantité, ajout au panier, commande directe. */
export function BuyBox({ variantId, max, onOrder }: { variantId: string; max: number; onOrder: boolean }) {
  const limit = Math.max(1, Math.min(99, onOrder ? 99 : max));
  const [quantity, setQuantity] = useState(1);
  const step = 'flex size-12 flex-none items-center justify-center text-blue-900 hover:bg-steel-100 disabled:text-steel-300';
  return (
    <ActionForm action={addToCartAction} success="none" onSuccess={(s) => added(s.message)} className="gap-3">
      <input type="hidden" name="variantId" value={variantId} />
      <div className="flex gap-3">
        <div className="flex items-center rounded-sm border border-steel-300 bg-white">
          <button type="button" className={step} aria-label="Retirer un" disabled={quantity <= 1} onClick={() => setQuantity((q) => Math.max(1, q - 1))}><Minus size={18} /></button>
          <label className="sr-only" htmlFor="quantite">Quantité</label>
          <input id="quantite" name="quantity" inputMode="numeric" value={quantity} onChange={(e) => setQuantity(Math.min(limit, Math.max(1, Number(e.target.value.replace(/\D/g, '')) || 1)))}
            className="h-12 w-12 border-x border-steel-200 text-center font-semibold tabular-nums focus:outline-none" />
          <button type="button" className={step} aria-label="Ajouter un" disabled={quantity >= limit} onClick={() => setQuantity((q) => Math.min(limit, q + 1))}><Plus size={18} /></button>
        </div>
        <SubmitButton size="md" className="flex-1" pendingLabel="Ajout…"><ShoppingCart size={20} strokeWidth={1.75} aria-hidden="true" />Ajouter au panier</SubmitButton>
      </div>
      <SubmitButton variant="outline" size="md" name="direct" value="1" pendingLabel="Un instant…">Commander maintenant</SubmitButton>
    </ActionForm>
  );
}

export function BackInStockForm({ variantId }: { variantId: string }) {
  return (
    <ActionForm action={backInStockAction} success="toast" resetOnSuccess className="gap-3">
      <input type="hidden" name="variantId" value={variantId} />
      <TextField name="contact" label="M’alerter du retour en stock" hint="Votre téléphone (+241…) ou votre e-mail" autoComplete="tel" required />
      <SubmitButton variant="secondary" size="sm">M’alerter du retour</SubmitButton>
    </ActionForm>
  );
}

/** Modification de quantité dans le panier : chaque bouton envoie la nouvelle quantité. */
export function CartQuantity({ variantId, quantity, max }: { variantId: string; quantity: number; max: number }) {
  const step = 'flex size-11 items-center justify-center text-blue-900 hover:bg-steel-100 disabled:text-steel-300';
  return (
    <ActionForm action={updateCartLineAction} success="toast" className="flex-row items-center gap-3">
      <input type="hidden" name="variantId" value={variantId} />
      <div className="flex items-center rounded-sm border border-steel-300 bg-white">
        <button type="submit" name="quantity" value={quantity - 1} className={step} aria-label="Retirer un" disabled={quantity <= 1}><Minus size={16} /></button>
        <span className="w-10 text-center font-semibold tabular-nums" aria-label={`Quantité : ${quantity}`}>{quantity}</span>
        <button type="submit" name="quantity" value={quantity + 1} className={step} aria-label="Ajouter un" disabled={quantity >= max}><Plus size={16} /></button>
      </div>
      <button type="submit" name="quantity" value={0} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-steel-700 hover:text-danger-700">
        <Trash2 size={16} aria-hidden="true" />Retirer
      </button>
    </ActionForm>
  );
}
