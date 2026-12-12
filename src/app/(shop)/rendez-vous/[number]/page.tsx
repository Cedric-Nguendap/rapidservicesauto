import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getOrCreateCustomerForUser } from '@/modules/customers';
import { APPOINTMENT_STATUSES, appointmentDate, getAppointmentForCustomer } from '@/modules/garage';
import { STATUS_TONES } from '@/app/_shared/garage';
import { getSessionUser } from '@/modules/identity/session';
import { ButtonLink } from '@/ui/button';
import { Alert, Breadcrumbs, Card, Details, Pill } from '@/ui/display';
import { ActionButton } from '@/ui/form';
import { cancelMyAppointmentAction, respondToProposalAction } from '../../garage/actions';

export const metadata: Metadata = { title: 'Mon rendez-vous', robots: { index: false, follow: false } };

type Props = { params: Promise<{ number: string }>; searchParams: Promise<{ t?: string; nouveau?: string }> };

export default async function AppointmentPage({ params, searchParams }: Props) {
  const [{ number }, query] = await Promise.all([params, searchParams]);
  const user = await getSessionUser();
  const customerId = user ? (await getOrCreateCustomerForUser(user)).id : null;
  const a = await getAppointmentForCustomer(number, { customerId, token: query.t ?? null });
  if (!a) notFound();
  const fields = { number: a.number, t: a.token };
  return (
    <div className="container-rsa flex max-w-3xl flex-col gap-6 py-8">
      <Breadcrumbs items={[{ label: 'Accueil', href: '/' }, { label: 'Garage', href: '/garage' }, { label: `Rendez-vous ${a.number}` }]} />
      {query.nouveau && a.status === 'requested' && (
        <Alert tone="success" title="Demande envoyée">Le garage va confirmer votre rendez-vous. Vous serez prévenu par SMS ou e-mail ; conservez cette page pour suivre votre demande.</Alert>
      )}
      <header className="flex flex-col gap-2">
        <p className="font-mono text-sm text-steel-500">{a.number}</p>
        <h1 className="font-display text-3xl font-bold text-blue-900 uppercase sm:text-4xl">{appointmentDate(a.startsAt)}</h1>
        <p><Pill tone={STATUS_TONES[a.status]}>{APPOINTMENT_STATUSES[a.status]}</Pill></p>
      </header>

      {a.status === 'proposed' && a.proposedStartsAt && (
        <section className="chamfer flex flex-col gap-3 bg-yellow-500 p-6 text-blue-900" aria-labelledby="proposition">
          <h2 id="proposition" className="font-display text-2xl font-bold uppercase">Nouvel horaire proposé</h2>
          <p>Le garage ne peut pas vous recevoir à l’heure demandée et vous propose : <strong className="first-letter:uppercase">{appointmentDate(a.proposedStartsAt)}</strong>.</p>
          <div className="flex flex-wrap gap-3">
            <ActionButton action={respondToProposalAction} fields={{ ...fields, decision: 'accept' }} variant="dark" size="md">Accepter cet horaire</ActionButton>
            <ActionButton action={respondToProposalAction} fields={{ ...fields, decision: 'decline' }} variant="white" size="md" confirm="Refuser l’horaire proposé ? Votre demande sera annulée.">Refuser</ActionButton>
          </div>
        </section>
      )}

      {(a.status === 'refused' || a.status === 'cancelled') && a.cancellationReason && (
        <Alert tone={a.status === 'refused' ? 'danger' : 'info'} title={a.status === 'refused' ? 'Demande refusée' : 'Rendez-vous annulé'}>{a.cancellationReason}</Alert>
      )}

      <Card title="Détails">
        <Details items={[
          ['Prestations', a.services.map((s) => s.name).join(', ')],
          ['Véhicule', a.vehicleLabel ?? '—'],
          ['Problème signalé', a.problemDescription ?? '—'],
          ['Contact', `${a.contactName} · ${a.contactPhone}`],
        ]} />
      </Card>

      <div className="flex flex-wrap gap-3">
        {a.canCancel && (
          <ActionButton action={cancelMyAppointmentAction} fields={fields} variant="outline" size="md" confirm="Annuler ce rendez-vous ?">Annuler le rendez-vous</ActionButton>
        )}
        {(a.status === 'cancelled' || a.status === 'refused') && <ButtonLink href="/garage/rendez-vous">Reprendre rendez-vous</ButtonLink>}
      </div>
      {!a.canCancel && a.cancelNoticeHours !== null && (a.status === 'confirmed' || a.status === 'requested') && (
        <p className="text-sm text-steel-500">L’annulation en ligne est possible jusqu’à {a.cancelNoticeHours} h avant le rendez-vous. Passé ce délai, appelez le garage.</p>
      )}
    </div>
  );
}
