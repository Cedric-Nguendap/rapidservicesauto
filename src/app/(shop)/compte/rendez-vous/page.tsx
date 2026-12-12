import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { CalendarClock } from 'lucide-react';
import { APPOINTMENT_STATUSES, appointmentDate, listCustomerAppointments } from '@/modules/garage';
import { STATUS_TONES } from '@/app/_shared/garage';
import { ButtonLink } from '@/ui/button';
import { EmptyState, Pill } from '@/ui/display';
import { requireCustomer } from '../../context';

export const metadata: Metadata = { title: 'Mes rendez-vous', robots: { index: false } };

export default async function MyAppointmentsPage() {
  const { customer } = await requireCustomer('/compte/rendez-vous');
  const list = await listCustomerAppointments(customer.id);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-4xl font-bold text-blue-900 uppercase">Mes rendez-vous</h1>
        {list.length > 0 && <ButtonLink href="/garage/rendez-vous" size="sm">Prendre rendez-vous</ButtonLink>}
      </div>
      {list.length ? (
        <ul className="flex flex-col gap-3">
          {list.map((a) => (
            <li key={a.id}>
              <Link href={`/rendez-vous/${a.number}` as Route} className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-steel-200 bg-white p-4 text-steel-900 no-underline hover:border-blue-600">
                <span className="flex flex-col">
                  <span className="font-semibold first-letter:uppercase">{appointmentDate(a.status === 'proposed' && a.proposedStartsAt ? a.proposedStartsAt : a.startsAt)}</span>
                  <span className="text-sm text-steel-700"><span className="font-mono">{a.number}</span> · {a.services.join(', ')}</span>
                </span>
                <Pill tone={STATUS_TONES[a.status]}>{APPOINTMENT_STATUSES[a.status]}</Pill>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="Aucun rendez-vous" icon={CalendarClock} action={<ButtonLink href="/garage/rendez-vous" size="sm">Prendre rendez-vous</ButtonLink>}>
          Vos rendez-vous au garage apparaîtront ici.
        </EmptyState>
      )}
    </>
  );
}
