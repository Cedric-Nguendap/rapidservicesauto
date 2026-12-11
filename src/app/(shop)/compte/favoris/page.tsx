import type { Metadata } from 'next';
import { Heart } from 'lucide-react';
import { listFavoriteProductIds } from '@/modules/engagement';
import { getProductCards } from '@/modules/storefront';
import { ButtonLink } from '@/ui/button';
import { EmptyState } from '@/ui/display';
import { getVehicle, requireCustomer } from '../../context';
import { FavoriteButton } from '../../_components/cart-buttons';
import { ProductCard } from '../../_components/product-card';

export const metadata: Metadata = { title: 'Mes favoris', robots: { index: false } };

export default async function FavoritesPage() {
  const { customer } = await requireCustomer('/compte/favoris');
  const cards = await getProductCards(await listFavoriteProductIds(customer.id), await getVehicle());
  return (
    <>
      <h1 className="font-display text-4xl font-bold text-blue-900 uppercase">Mes favoris</h1>
      {cards.length ? (
        <ul className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-3">
          {cards.map((p) => (
            <li key={p.id} className="flex flex-col gap-2 [&>article]:flex-1">
              <ProductCard product={p} />
              <FavoriteButton productId={p.id} active returnTo="/compte/favoris" withLabel />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="Aucun favori" icon={Heart} action={<ButtonLink href="/boutique" size="sm">Parcourir la boutique</ButtonLink>}>
          Ajoutez des pièces à vos favoris depuis leur fiche pour les retrouver ici.
        </EmptyState>
      )}
    </>
  );
}
