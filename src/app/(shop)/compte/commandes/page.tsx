import type { Metadata } from 'next';
import Link from 'next/link';
import type { Route } from 'next';
import { Receipt } from 'lucide-react';
import { FULFILLMENT_LABELS, listCustomerOrders, ORDER_STATUS_LABELS, ORDER_STATUS_TONES, PAYMENT_STATUS_LABELS, PAYMENT_STATUS_TONES } from '@/modules/sales';
import { ButtonLink } from '@/ui/button';
import { EmptyState, fcfa, formatDate, Pill } from '@/ui/display';
import { requireCustomer } from '../../context';

export const metadata: Metadata = { title: 'Mes commandes', robots: { index: false } };

export default async function MyOrdersPage() {
  const { customer } = await requireCustomer('/compte/commandes');
  const list = await listCustomerOrders(customer.id);
  return (
    <>
      <h1 className="font-display text-4xl font-bold text-blue-900 uppercase">Mes commandes</h1>
      {list.length ? (
        <ul className="flex flex-col gap-3">
          {list.map((o) => (
            <li key={o.id}>
              <Link href={`/commande/${o.number}` as Route} className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-steel-200 bg-white p-4 text-steel-900 no-underline hover:border-blue-600">
                <span className="flex flex-col">
                  <span className="font-mono font-bold">{o.number}</span>
                  <span className="text-sm text-steel-700">{formatDate(o.placedAt)} · {o.items} article(s) · {FULFILLMENT_LABELS[o.fulfillmentMethod]}</span>
                </span>
                <span className="flex flex-wrap items-center gap-2">
                  <Pill tone={ORDER_STATUS_TONES[o.status]}>{ORDER_STATUS_LABELS[o.status]}</Pill>
                  <Pill tone={PAYMENT_STATUS_TONES[o.paymentStatus]}>{PAYMENT_STATUS_LABELS[o.paymentStatus]}</Pill>
                  <span className="font-display text-xl font-bold tabular-nums">{fcfa(o.grandTotal)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="Aucune commande" icon={Receipt} action={<ButtonLink href="/boutique" size="sm">Parcourir la boutique</ButtonLink>}>Vos commandes apparaîtront ici.</EmptyState>
      )}
    </>
  );
}
