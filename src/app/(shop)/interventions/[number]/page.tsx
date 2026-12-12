import type { Metadata } from 'next';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import { CheckCircle2, Circle } from 'lucide-react';
import { getOrCreateCustomerForUser } from '@/modules/customers';
import { getSessionUser } from '@/modules/identity/session';
import { CUSTOMER_PHASES, getInterventionForCustomer } from '@/modules/interventions';
import { PHASE_TONES } from '@/app/_shared/interventions';
import { Alert, Breadcrumbs, Card, Details, formatDateTime, Pill } from '@/ui/display';

export const metadata: Metadata = { title: 'Suivi de mon véhicule', robots: { index: false, follow: false } };

type Props = { params: Promise<{ number: string }>; searchParams: Promise<{ t?: string }> };

/** Suivi client : étape, tâches, messages et photos partagés par l'atelier. */
export default async function InterventionTrackingPage({ params, searchParams }: Props) {
  const [{ number }, query] = await Promise.all([params, searchParams]);
  const user = await getSessionUser();
  const customerId = user && !user.isStaff ? (await getOrCreateCustomerForUser(user)).id : null;
  const i = await getInterventionForCustomer(number, { customerId, token: query.t ?? null });
  if (!i) notFound();
  return (
    <div className="container-rsa flex max-w-3xl flex-col gap-6 py-8">
      <Breadcrumbs items={[{ label: 'Accueil', href: '/' }, { label: 'Garage', href: '/garage' }, { label: `Suivi ${i.number}` }]} />
      <header className="flex flex-col gap-2">
        <p className="font-mono text-sm text-steel-500">{i.number}</p>
        <h1 className="font-display text-3xl font-bold text-blue-900 uppercase sm:text-4xl">{i.vehicleLabel ?? 'Mon véhicule'}</h1>
        <p><Pill tone={PHASE_TONES[i.phase]}>{i.status}</Pill></p>
      </header>
      {i.phase === 'ready' && <Alert tone="success" title="Votre véhicule est prêt">Vous pouvez venir le récupérer au garage aux heures d’ouverture.</Alert>}
      {i.phase === 'awaiting_approval' && <Alert tone="warning" title="Votre accord est attendu">Le garage vous a envoyé un devis{i.quoteNumber ? ` (${i.quoteNumber})` : ''} : les travaux commencent après votre accord.</Alert>}

      <Card title="Avancement">
        <ol className="flex flex-col gap-2">
          {i.history.map((h, n) => (
            <li key={n} className="flex flex-wrap items-baseline gap-x-3">
              <span className="w-40 text-sm text-steel-500">{formatDateTime(h.createdAt)}</span>
              <span className={n === i.history.length - 1 ? 'font-semibold' : ''}>{CUSTOMER_PHASES[h.toPhase]}</span>
            </li>
          ))}
        </ol>
        <Details items={[
          ['Motif de la visite', <span key="p" className="whitespace-pre-line">{i.reportedProblem}</span>],
          ['Fin estimée', formatDateTime(i.estimatedCompletionAt)],
          ...(i.releasedAt ? [['Restitué le', formatDateTime(i.releasedAt)] as [string, string]] : []),
        ]} />
      </Card>

      {i.tasks.length > 0 && (
        <Card title="Travaux">
          <ul className="flex flex-col gap-2">
            {i.tasks.map((t) => (
              <li key={t.id} className="flex items-center gap-2">
                {t.status === 'done' ? <CheckCircle2 size={20} strokeWidth={1.75} className="text-success-600" aria-label="Fait" /> : <Circle size={20} strokeWidth={1.75} className="text-steel-300" aria-label="À faire" />}
                {t.description}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {i.parts.length > 0 && (
        <Card title="Pièces posées">
          <ul className="flex flex-col gap-1">
            {i.parts.map((p) => <li key={p.id}>{p.quantity} × {p.description}</li>)}
          </ul>
        </Card>
      )}

      {i.notes.length > 0 && (
        <Card title="Messages de l’atelier">
          <ol className="flex flex-col gap-3">
            {i.notes.map((n) => (
              <li key={n.id} className="rounded-sm bg-steel-100 p-3"><p className="whitespace-pre-line">{n.body}</p><p className="mt-1 text-xs text-steel-500">{formatDateTime(n.createdAt)}</p></li>
            ))}
          </ol>
        </Card>
      )}

      {i.photos.length > 0 && (
        <Card title="Photos">
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {i.photos.map((p) => (
              <li key={p.id}><a href={p.url} target="_blank" rel="noreferrer" className="relative block aspect-square overflow-hidden rounded-sm bg-steel-100">
                <Image src={p.url} alt={p.caption ?? 'Photo de l’intervention'} fill sizes="240px" className="object-cover" unoptimized />
              </a></li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
