import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import type { Route } from 'next';
import { notFound } from 'next/navigation';
import { listStaffWithPermission } from '@/modules/identity';
import { requireStaff } from '@/modules/identity/session';
import { getRequest, REQUEST_STATUSES, REQUEST_TYPES } from '@/modules/requests';
import { can } from '@/platform/rbac';
import { ButtonLink } from '@/ui/button';
import { Breadcrumbs, Card, Details, formatDateTime, PageHeader, Pill } from '@/ui/display';
import { ActionForm, SelectField, SubmitButton, TextArea } from '@/ui/form';
import { noteRequestAction, replyRequestAction, updateRequestAction } from '../actions';
import { STATUS_TONE } from '../labels';

export const metadata: Metadata = { title: 'Demande client' };
const EVENT_LABELS = { note: 'Note interne', reply: 'Réponse au client', status: 'Statut' } as const;

export default async function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireStaff('requests.manage');
  const [request, staff] = await Promise.all([getRequest(actor, (await params).id), listStaffWithPermission('requests.manage')]);
  if (!request) notFound();
  return (
    <>
      <Breadcrumbs items={[{ label: 'Demandes clients', href: '/admin/demandes' }, { label: request.number }]} />
      <PageHeader title={`Demande ${request.number}`} subtitle={<span className="flex items-center gap-2"><Pill tone={STATUS_TONE[request.status]}>{REQUEST_STATUSES[request.status]}</Pill>{REQUEST_TYPES[request.type]} · {formatDateTime(request.createdAt)}</span>}>
        {can(actor, 'quotes.manage') && (
          <ButtonLink href={`/admin/devis/nouveau?demande=${request.id}`} size="sm" variant={request.type === 'workshop_quote' ? 'primary' : 'outline'}>Établir un devis</ButtonLink>
        )}
      </PageHeader>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex flex-col gap-5">
          <Card title={request.subject ?? 'Message'}>
            <p className="whitespace-pre-line">{request.message}</p>
          </Card>
          {request.photos.length > 0 && (
            <Card title={`Photos (${request.photos.length})`}>
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {request.photos.map((p) => (
                  <li key={p.id}>
                    <a href={p.url} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-sm border border-steel-200">
                      <Image src={p.url} alt="Photo envoyée par le client" width={p.width} height={p.height} unoptimized className="aspect-square w-full object-cover" />
                    </a>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card title="Répondre au client">
            <ActionForm action={replyRequestAction} success="toast" resetOnSuccess>
              <input type="hidden" name="id" value={request.id} />
              <TextArea label="Réponse" name="message" rows={4} required
                hint={`Envoyée ${[request.email && 'par e-mail', request.phone && 'par SMS'].filter(Boolean).join(' et ')} selon les réglages des notifications.`} />
              <SubmitButton size="sm" className="self-start">Envoyer la réponse</SubmitButton>
            </ActionForm>
          </Card>
          <Card title="Historique">
            <ActionForm action={noteRequestAction} success="toast" resetOnSuccess className="mb-4">
              <input type="hidden" name="id" value={request.id} />
              <TextArea label="Note interne" name="body" rows={2} required hint="Visible uniquement par l’équipe." />
              <SubmitButton size="sm" variant="neutral" className="self-start">Ajouter la note</SubmitButton>
            </ActionForm>
            <ol className="flex flex-col divide-y divide-steel-100">
              {request.events.map((e) => (
                <li key={e.id} className="py-3">
                  <p className="text-xs text-steel-500">{EVENT_LABELS[e.kind]} · {e.author ?? 'Système'} · {formatDateTime(e.createdAt)}</p>
                  <p className="whitespace-pre-line text-sm">{e.body}</p>
                </li>
              ))}
              {!request.events.length && <li className="py-3 text-sm text-steel-500">Aucun traitement pour le moment.</li>}
            </ol>
          </Card>
        </div>
        <div className="flex flex-col gap-5">
          <Card title="Client">
            <Details items={[
              ['Nom', request.name],
              ['Téléphone', request.phone && <a href={`tel:${request.phone}`}>{request.phone}</a>],
              ['E-mail', request.email && <a href={`mailto:${request.email}`}>{request.email}</a>],
              ['Véhicule', request.vehicle],
              ['Référence', request.reference && <span className="font-mono">{request.reference}</span>],
              ['Produit', request.productSlug && <Link href={`/produits/${request.productSlug}` as Route} target="_blank">{request.product}</Link>],
            ]} />
          </Card>
          <Card title="Traitement">
            <ActionForm action={updateRequestAction} success="toast">
              <input type="hidden" name="id" value={request.id} />
              <SelectField label="Statut" name="status" defaultValue={request.status} options={Object.entries(REQUEST_STATUSES).map(([value, label]) => ({ value, label }))} />
              <SelectField label="Suivie par" name="assignedTo" defaultValue={request.assignedTo ?? ''} placeholder="Personne" options={staff.map((s) => ({ value: s.id, label: s.name }))} />
              <SubmitButton size="sm" className="self-start">Mettre à jour</SubmitButton>
            </ActionForm>
          </Card>
        </div>
      </div>
    </>
  );
}
