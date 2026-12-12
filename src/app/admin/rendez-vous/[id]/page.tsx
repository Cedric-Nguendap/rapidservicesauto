import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { APPOINTMENT_SOURCES, APPOINTMENT_STATUSES, appointmentDate, getAppointment, listResources, RESOURCE_TYPES } from '@/modules/garage';
import { requireStaff } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { ButtonLink } from '@/ui/button';
import { toLocalInput } from '@/platform/time';
import { STATUS_TONES } from '@/app/_shared/garage';
import { Breadcrumbs, Card, Details, formatDateTime, PageHeader, Pill } from '@/ui/display';
import { ActionButton, ActionForm, SelectField, SubmitButton, TextArea, TextField } from '@/ui/form';
import { changeAppointmentStatusAction, confirmAppointmentAction, proposeAppointmentAction, saveAppointmentNotesAction } from '../actions';

export const metadata: Metadata = { title: 'Rendez-vous' };

export default async function AppointmentPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireStaff('garage.read');
  const a = await getAppointment(actor, (await params).id);
  if (!a) notFound();
  const editable = can(actor, 'garage.manage');
  const type = a.services.find((s) => s.requiredResourceType)?.requiredResourceType ?? null;
  const resources = (await listResources(actor)).filter((r) => r.isActive && (!type || r.type === type));
  const id = { id: a.id };
  const canPropose = a.status === 'requested' || a.status === 'confirmed';
  const canClose = a.status === 'requested' || a.status === 'proposed' || a.status === 'confirmed';

  return (
    <>
      <Breadcrumbs items={[{ label: 'Rendez-vous', href: '/admin/rendez-vous' }, { label: a.number }]} />
      <PageHeader title={<span className="first-letter:uppercase">{appointmentDate(a.startsAt)}</span>} subtitle={<span className="font-mono">{a.number}</span>}>
        <Pill tone={STATUS_TONES[a.status]}>{APPOINTMENT_STATUSES[a.status]}</Pill>
        {can(actor, 'quotes.manage') && <ButtonLink href={`/admin/devis/nouveau?rendez-vous=${a.id}`} size="sm" variant="outline">Établir un devis</ButtonLink>}
        {can(actor, 'interventions.manage') && (a.status === 'confirmed' || a.status === 'checked_in') && (
          <ButtonLink href={`/admin/interventions/nouvelle?rendez-vous=${a.id}`} size="sm">Réceptionner le véhicule</ButtonLink>
        )}
      </PageHeader>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="flex flex-col gap-5">
          <Card title="Demande">
            <Details items={[
              ['Client', <span key="c">{a.contactName} · <a href={`tel:${a.contactPhone}`}>{a.contactPhone}</a>{a.contactEmail ? ` · ${a.contactEmail}` : ''}</span>],
              ['Véhicule', a.vehicleLabel ?? '—'],
              ['Prestations', a.services.map((s) => s.name).join(', ')],
              ['Créneau', `${formatDateTime(a.startsAt)} → ${formatDateTime(a.endsAt)}`],
              ...(a.proposedStartsAt ? [['Horaire proposé', `${formatDateTime(a.proposedStartsAt)} (réponse du client attendue)`] as [string, string]] : []),
              ['Poste', a.resource ? `${a.resource.name} (${RESOURCE_TYPES[a.resource.type]})` : '—'],
              ['Problème signalé', a.problemDescription ?? '—'],
              ['Origine', APPOINTMENT_SOURCES[a.source]],
              ...(a.cancellationReason ? [['Motif', a.cancellationReason] as [string, string]] : []),
            ]} />
          </Card>
          <Card title="Historique">
            <ol className="flex flex-col gap-2 text-sm">
              {a.history.map((h) => (
                <li key={h.id} className="flex flex-wrap gap-x-3">
                  <span className="w-36 text-steel-500">{formatDateTime(h.createdAt)}</span>
                  <span className="font-semibold">{APPOINTMENT_STATUSES[h.toStatus]}</span>
                  {h.note && <span className="text-steel-700">— {h.note}</span>}
                </li>
              ))}
            </ol>
          </Card>
          {editable && (
            <Card title="Notes internes">
              <ActionForm action={saveAppointmentNotesAction} success="toast">
                <input type="hidden" name="id" value={a.id} />
                <TextArea label="Notes" name="internalNotes" rows={3} defaultValue={a.internalNotes ?? ''} hint="Jamais visibles par le client." />
                <SubmitButton size="sm" variant="outline" className="self-start">Enregistrer</SubmitButton>
              </ActionForm>
            </Card>
          )}
        </div>

        {editable && (
          <div className="flex flex-col gap-5">
            {a.status === 'requested' && (
              <Card title="Confirmer">
                <ActionForm action={confirmAppointmentAction} success="toast">
                  <input type="hidden" name="id" value={a.id} />
                  <SelectField label="Poste" name="resourceId" placeholder="Premier poste libre" options={resources.map((r) => ({ value: r.id, label: r.name }))} />
                  <SubmitButton size="sm" className="self-start">Confirmer le rendez-vous</SubmitButton>
                </ActionForm>
              </Card>
            )}
            {a.status === 'confirmed' && (
              <Card title="Accueil du véhicule">
                <div className="flex flex-wrap gap-2">
                  <ActionButton action={changeAppointmentStatusAction} fields={{ ...id, to: 'checked_in' }} variant="primary">Véhicule arrivé</ActionButton>
                  <ActionButton action={changeAppointmentStatusAction} fields={{ ...id, to: 'no_show' }} variant="outline" confirm="Enregistrer l’absence du client ?">Client absent</ActionButton>
                </div>
              </Card>
            )}
            {a.status === 'checked_in' && (
              <Card title="Fin du rendez-vous">
                <ActionButton action={changeAppointmentStatusAction} fields={{ ...id, to: 'completed' }} variant="primary">Marquer comme terminé</ActionButton>
              </Card>
            )}
            {canPropose && (
              <Card title="Proposer un autre horaire">
                <ActionForm action={proposeAppointmentAction} success="toast">
                  <input type="hidden" name="id" value={a.id} />
                  <TextField label="Nouvel horaire" name="startsAt" type="datetime-local" required defaultValue={toLocalInput(a.startsAt)} />
                  <TextField label="Message au client (facultatif)" name="note" />
                  <SubmitButton size="sm" variant="outline" className="self-start">Proposer</SubmitButton>
                </ActionForm>
              </Card>
            )}
            {canClose && (
              <Card title={a.status === 'requested' ? 'Refuser ou annuler' : 'Annuler'}>
                <ActionForm action={changeAppointmentStatusAction} success="toast" confirm="Le client sera prévenu. Continuer ?">
                  <input type="hidden" name="id" value={a.id} />
                  <TextField label="Motif (communiqué au client)" name="reason" required />
                  <div className="flex flex-wrap gap-2">
                    {a.status === 'requested' && <SubmitButton size="sm" variant="danger" name="to" value="refused">Refuser la demande</SubmitButton>}
                    <SubmitButton size="sm" variant="outline" name="to" value="cancelled">Annuler le rendez-vous</SubmitButton>
                  </div>
                </ActionForm>
              </Card>
            )}
          </div>
        )}
      </div>
    </>
  );
}
