import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { Wrench } from 'lucide-react';
import { listCustomerInterventions } from '@/modules/interventions';
import { PHASE_TONES } from '@/app/_shared/interventions';
import { ButtonLink } from '@/ui/button';
import { EmptyState, formatDate, Pill } from '@/ui/display';
import { requireCustomer } from '../../context';

export const metadata: Metadata = { title: 'Mes passages au garage', robots: { index: false } };

export default async function MyInterventionsPage() {
  const { customer } = await requireCustomer('/compte/interventions');
  const list = await listCustomerInterventions(customer.id);
  return (
    <>
      <h1 className="font-display text-4xl font-bold text-blue-900 uppercase">Atelier</h1>
      {list.length ? (
        <ul className="flex flex-col gap-3">
          {list.map((i) => (
            <li key={i.id}>
              <Link href={`/interventions/${i.number}` as Route} className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-steel-200 bg-white p-4 text-steel-900 no-underline hover:border-blue-600">
                <span className="flex flex-col">
                  <span className="font-semibold">{i.vehicleLabel ?? 'Véhicule'}</span>
                  <span className="text-sm text-steel-700"><span className="font-mono">{i.number}</span> · reçu le {formatDate(i.checkedInAt)}</span>
                </span>
                <Pill tone={PHASE_TONES[i.phase]}>{i.status}</Pill>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="Aucun passage au garage" icon={Wrench} action={<ButtonLink href="/garage/rendez-vous" size="sm">Prendre rendez-vous</ButtonLink>}>
          Le suivi de vos véhicules à l’atelier apparaîtra ici.
        </EmptyState>
      )}
    </>
  );
}
