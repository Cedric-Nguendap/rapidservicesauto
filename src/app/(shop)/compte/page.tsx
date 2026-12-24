import type { Metadata } from 'next';
import Link from 'next/link';
import type { Route } from 'next';
import { Award, Car, Heart, MapPin, Receipt, ShieldCheck } from 'lucide-react';
import { customerDebts } from '@/modules/billing';
import { listCustomerOrders } from '@/modules/sales';
import { signOutAction } from '@/app/(auth)/actions';
import { listAddresses, listCustomerVehicles } from '@/modules/customers';
import { listFavoriteProductIds, loyaltySummary } from '@/modules/engagement';
import { ButtonLink } from '@/ui/button';
import { Alert, Card, Details, fcfa, formatDate } from '@/ui/display';
import { requireCustomer } from '../context';

export const metadata: Metadata = { title: 'Mon compte', robots: { index: false } };

export default async function AccountPage() {
  const { user, customer } = await requireCustomer('/compte');
  const [vehicles, addressList, favorites, orderList, loyalty, debts] = await Promise.all([
    listCustomerVehicles(customer.id), listAddresses(customer.id), listFavoriteProductIds(customer.id), listCustomerOrders(customer.id), loyaltySummary(customer.id, 1),
    customerDebts(customer.id),
  ]);
  const tiles = [
    { href: '/compte/commandes', icon: Receipt, label: 'Commandes', value: orderList.length },
    { href: '/compte/vehicules', icon: Car, label: 'Mes véhicules', value: vehicles.length },
    { href: '/compte/adresses', icon: MapPin, label: 'Adresses', value: addressList.length },
    { href: '/compte/favoris', icon: Heart, label: 'Favoris', value: favorites.length },
    ...(loyalty.rules ? [{ href: '/compte/fidelite', icon: Award, label: 'Points fidélité', value: loyalty.balance }] : []),
  ];
  return (
    <>
      <h1 className="font-display text-4xl font-bold text-blue-900 uppercase">Bonjour {user.name.split(' ')[0]}</h1>
      {!user.phoneVerified && user.phone && (
        <Alert tone="warning" title="Téléphone à confirmer">Confirmez votre numéro pour recevoir les codes de retrait et le suivi par SMS. <Link href="/verification">Confirmer</Link></Alert>
      )}
      {debts.invoices.length > 0 && (
        <Card title={`Reste à payer : ${fcfa(debts.total)}`}>
          <ul className="flex flex-col divide-y divide-steel-100">
            {debts.invoices.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span className="flex flex-col text-sm">
                  <span className="font-semibold">Facture {d.number} · <span className="tabular-nums">{fcfa(d.due)}</span></span>
                  <span className={d.overdue ? 'font-semibold text-danger-700' : 'text-steel-700'}>
                    {d.dueDate ? `À régler avant le ${formatDate(new Date(`${d.dueDate}T12:00:00Z`))}${d.overdue ? ' (échéance dépassée)' : ''}` : `Facture du ${formatDate(d.issuedAt)}`}
                  </span>
                </span>
                {d.interventionId && <ButtonLink href={d.payUrl.replace(/^https?:\/\/[^/]+/, '') as Route} size="sm">Payer</ButtonLink>}
              </li>
            ))}
          </ul>
          <p className="text-sm text-steel-500">Paiement par Mobile Money depuis le suivi de l’intervention, ou au garage.</p>
        </Card>
      )}
      <ul className={tiles.length > 4 ? 'grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5' : 'grid gap-3 sm:grid-cols-2 xl:grid-cols-4'}>
        {tiles.map(({ href, icon: Icon, label, value }) => (
          <li key={href}>
            <Link href={href as Route} className="flex items-center gap-4 rounded-sm border border-steel-200 bg-white p-5 text-steel-900 no-underline hover:border-blue-600 hover:shadow-md">
              <Icon size={28} strokeWidth={1.75} className="text-blue-600" aria-hidden="true" />
              <span className="flex flex-col"><span className="font-display text-3xl leading-none font-bold">{value}</span><span className="text-sm text-steel-700">{label}</span></span>
            </Link>
          </li>
        ))}
      </ul>
      <Card title="Mes informations">
        <Details items={[['Nom', user.name], ['E-mail', user.email.endsWith('.invalid') ? null : user.email], ['Téléphone', user.phone]]} />
        <p className="text-sm text-steel-500">Pour modifier ces informations, contactez-nous : la vérification de votre identité est nécessaire.</p>
      </Card>
      <Link href="/compte/securite" className="flex items-center gap-2 text-sm"><ShieldCheck size={16} aria-hidden="true" />Mot de passe et double authentification</Link>
      <form action={signOutAction} className="lg:hidden"><button className="min-h-11 text-sm text-steel-700 underline">Se déconnecter</button></form>
    </>
  );
}
