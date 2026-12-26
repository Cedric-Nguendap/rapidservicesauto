import type { Metadata } from 'next';
import Image from 'next/image';
import { redirect } from 'next/navigation';
import { Package } from 'lucide-react';
import { listAddresses } from '@/modules/customers';
import { getSessionUser } from '@/modules/identity/session';
import { getCheckoutContext, PAYMENT_METHOD_LABELS } from '@/modules/sales';
import { withVat } from '@/platform/money/tax';
import { ButtonLink } from '@/ui/button';
import { Alert, Breadcrumbs, fcfa } from '@/ui/display';
import { getCartOwner, getShopInfo } from '../context';
import { CheckoutForm } from './checkout-form';

export const metadata: Metadata = { title: 'Commande', robots: { index: false } };

export default async function CheckoutPage() {
  const owner = await getCartOwner();
  const context = await getCheckoutContext(owner);
  const { cart } = context;
  if (!cart.lines.length || cart.hasIssues) redirect('/panier');
  const user = await getSessionUser();
  if (!user && !context.guestEnabled) redirect('/connexion?suite=/commande');
  const shop = await getShopInfo();
  const addresses = owner.customerId ? await listAddresses(owner.customerId) : [];
  const open = context.modes.pickup.length > 0 || context.modes.delivery.length > 0;

  return (
    <div className="container-rsa flex flex-col gap-6 py-6 lg:py-10">
      <Breadcrumbs items={[{ label: 'Panier', href: '/panier' }, { label: 'Commande' }]} />
      <h1 className="font-display text-4xl font-bold text-blue-900 uppercase sm:text-5xl">Commande</h1>
      {!open ? (
        <Alert tone="warning" title="Commande en ligne momentanément indisponible">
          Aucun mode de réception ou de paiement n’est ouvert pour le moment. Contactez-nous pour commander.
          <span className="mt-3 block"><ButtonLink href="/contact" size="sm" variant="secondary">Nous contacter</ButtonLink></span>
        </Alert>
      ) : (
        <CheckoutForm
          modes={context.modes} methodLabels={PAYMENT_METHOD_LABELS} subtotal={cart.subtotal.toString()} discount={cart.discount.toString()} vatRateBps={cart.vatRateBps}
          couponCode={cart.coupon?.ok ? cart.coupon.code ?? null : null} freeShipping={!!cart.coupon?.ok && cart.coupon.freeShipping}
          zones={context.zones.map((z) => ({ ...z, fee: z.fee?.toString() ?? null, freeAbove: z.freeAbove?.toString() ?? null }))}
          contact={{ name: user?.name ?? '', phone: user?.phone ?? '', email: user && !user.email.endsWith('.invalid') ? user.email : '' }}
          addresses={addresses} loggedIn={!!user} pickupInfo={{ address: shop.address, hours: shop.hours }} holdHours={context.offlineHours}
          credit={context.credit ? { available: context.credit.available?.toString() ?? null, termsDays: context.credit.termsDays } : null}
          summary={
            <ul className="flex flex-col gap-3">
              {cart.lines.map((l) => (
                <li key={l.variantId} className="flex items-center gap-3 text-sm">
                  <span className="relative flex size-12 flex-none items-center justify-center overflow-hidden rounded-sm bg-steel-50">
                    {l.imageUrl ? <Image src={l.imageUrl} alt="" fill sizes="48px" className="object-contain" /> : <Package size={20} className="text-blue-600" aria-hidden="true" />}
                    <span className="absolute -top-0 -right-0 rounded-bl-sm bg-blue-900 px-1.5 text-xs font-bold text-white">{l.quantity}</span>
                  </span>
                  <span className="min-w-0 flex-1"><span className="line-clamp-2 font-semibold">{l.name}</span><span className="font-mono text-xs text-steel-500">{l.sku}</span></span>
                  <span className="font-semibold tabular-nums">{fcfa(withVat(l.lineTotal, cart.vatRateBps))}</span>
                </li>
              ))}
            </ul>
          }
        />
      )}
    </div>
  );
}
