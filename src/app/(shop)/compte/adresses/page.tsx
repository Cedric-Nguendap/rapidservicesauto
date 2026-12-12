import type { Metadata } from 'next';
import Link from 'next/link';
import type { Route } from 'next';
import { MapPin } from 'lucide-react';
import { AddressForm } from '@/app/_shared/address-form';
import { listAddresses } from '@/modules/customers';
import { listZones } from '@/modules/fulfillment';
import { Card, EmptyState, Pill } from '@/ui/display';
import { ActionButton } from '@/ui/form';
import { requireCustomer } from '../../context';
import { archiveMyAddressAction, saveMyAddressAction } from '../actions';

export const metadata: Metadata = { title: 'Mes adresses', robots: { index: false } };

export default async function MyAddressesPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const { user, customer } = await requireCustomer('/compte/adresses');
  const [list, zoneList] = await Promise.all([listAddresses(customer.id), listZones({ activeOnly: true })]);
  const zones = zoneList.map((z) => ({ value: z.id, label: z.name }));
  const wantedId = (await searchParams).id;
  const editing = list.find((a) => a.id === wantedId) ?? null;
  return (
    <>
      <h1 className="font-display text-4xl font-bold text-blue-900 uppercase">Mes adresses</h1>
      {!list.length && <EmptyState title="Aucune adresse enregistrée" icon={MapPin}>Elle vous sera proposée lors de vos commandes livrées.</EmptyState>}
      <ul className="grid gap-4 xl:grid-cols-2">
        {list.map((a) => (
          <li key={a.id} className="flex flex-col gap-3 rounded-sm border border-steel-200 bg-white p-5">
            <p className="flex items-center gap-2 font-semibold">{a.label ?? 'Adresse'}{a.isDefault && <Pill tone="info">Par défaut</Pill>}</p>
            <address className="text-sm not-italic text-steel-700">
              {a.recipientName} · {a.phone}<br />
              {[a.street, a.district, a.city].filter(Boolean).join(', ')}
              {a.landmark && <><br />Repère : {a.landmark}</>}
            </address>
            <div className="flex gap-3">
              <Link href={`/compte/adresses?id=${a.id}` as Route} className="text-sm font-semibold">Modifier</Link>
              <ActionButton action={archiveMyAddressAction} fields={{ id: a.id }} variant="link" confirm="Supprimer cette adresse ?">Supprimer</ActionButton>
            </div>
          </li>
        ))}
      </ul>
      <Card title={editing ? 'Modifier l’adresse' : 'Nouvelle adresse'} action={editing && <Link href="/compte/adresses">Annuler</Link>}>
        <AddressForm action={saveMyAddressAction} values={editing} zones={zones} defaults={{ recipientName: user.name, phone: user.phone ?? undefined }} />
      </Card>
    </>
  );
}
