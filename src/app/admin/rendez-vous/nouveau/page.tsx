import type { Metadata } from 'next';
import { getCustomer } from '@/modules/customers';
import { formatDuration, listResources, listServices } from '@/modules/garage';
import { requireStaff } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { Alert, Breadcrumbs, Card, PageHeader } from '@/ui/display';
import { ActionForm, SelectField, SubmitButton, TextArea, TextField } from '@/ui/form';
import { createStaffAppointmentAction } from '../actions';

export const metadata: Metadata = { title: 'Nouveau rendez-vous' };

/** Rendez-vous pris par téléphone ou au comptoir ; `?client=<id>` pré-remplit la fiche d'un client existant. */
export default async function NewAppointmentPage({ searchParams }: { searchParams: Promise<{ client?: string }> }) {
  const actor = await requireStaff('garage.manage');
  const clientId = (await searchParams).client;
  const customer = clientId && can(actor, 'customers.read') && /^[0-9a-f-]{36}$/.test(clientId) ? await getCustomer(actor, clientId) : null;
  const services = (await listServices(actor)).filter((s) => s.isActive);
  const resources = (await listResources(actor)).filter((r) => r.isActive);
  const vehicleOf = (v: NonNullable<typeof customer>['vehicles'][number]) => [v.nickname, v.label, v.registrationPlate].filter(Boolean).join(' · ');
  return (
    <>
      <Breadcrumbs items={[{ label: 'Rendez-vous', href: '/admin/rendez-vous' }, { label: 'Nouveau' }]} />
      <PageHeader title="Nouveau rendez-vous" subtitle="Le rendez-vous est confirmé immédiatement ; le client reçoit la confirmation par SMS ou e-mail." />
      {!services.length ? <Alert tone="warning">Créez d’abord des prestations dans Garage → Prestations.</Alert> : (
        <ActionForm action={createStaffAppointmentAction} className="grid items-start gap-5 xl:grid-cols-2">
          <Card title="Client">
            <div className="flex flex-col gap-4">
              {customer && <input type="hidden" name="customerId" value={customer.id} />}
              <TextField label="Nom" name="contactName" required defaultValue={customer?.name ?? ''} />
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="Téléphone" name="contactPhone" type="tel" required defaultValue={customer?.phone ?? ''} />
                <TextField label="E-mail" name="contactEmail" type="email" defaultValue={customer?.email ?? ''} />
              </div>
              <TextField label="Véhicule" name="vehicleText" placeholder="Marque, modèle, année, immatriculation"
                defaultValue={customer?.vehicles[0] ? vehicleOf(customer.vehicles[0]) : ''} />
              <SelectField label="Pris par" name="source" defaultValue="phone" options={[{ value: 'phone', label: 'Téléphone' }, { value: 'counter', label: 'Comptoir' }]} />
            </div>
          </Card>
          <Card title="Rendez-vous">
            <div className="flex flex-col gap-4">
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 text-sm font-semibold">Prestations <span className="text-danger-600">*</span></legend>
                {services.map((s) => (
                  <label key={s.id} className="flex min-h-11 items-center gap-3">
                    <input type="checkbox" name="serviceIds[]" value={s.id} className="size-5 accent-blue-600" />
                    <span>{s.name} <span className="text-sm text-steel-500">{formatDuration(s.durationMinutes) ?? 'durée à définir (1 h bloquée)'}</span></span>
                  </label>
                ))}
              </fieldset>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="Début" name="startsAt" type="datetime-local" required />
                <SelectField label="Poste" name="resourceId" placeholder="Premier poste compatible libre" options={resources.map((r) => ({ value: r.id, label: r.name }))} />
              </div>
              <TextArea label="Problème signalé" name="problemDescription" rows={3} />
              <TextArea label="Notes internes" name="internalNotes" rows={2} />
              <SubmitButton className="self-start">Enregistrer et confirmer</SubmitButton>
            </div>
          </Card>
        </ActionForm>
      )}
    </>
  );
}
