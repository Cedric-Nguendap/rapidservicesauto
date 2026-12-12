import type { Metadata } from 'next';
import { getCustomer } from '@/modules/customers';
import { addDays, getAppointment, localDay } from '@/modules/garage';
import { requireStaff } from '@/modules/identity/session';
import { getIntervention } from '@/modules/interventions';
import { QUOTE_KINDS } from '@/modules/quotes';
import { getRequest } from '@/modules/requests';
import { can } from '@/platform/rbac';
import { getSetting } from '@/platform/settings';
import { Alert, Breadcrumbs, Card, PageHeader } from '@/ui/display';
import { ActionForm, SelectField, SubmitButton, TextField } from '@/ui/form';
import { createQuoteAction } from '../actions';

export const metadata: Metadata = { title: 'Nouveau devis' };

const UUID = /^[0-9a-f-]{36}$/i;
const valid = (id: string | undefined) => (id && UUID.test(id) ? id : null);

/**
 * Ouvre un devis. Pré-remplissage : `?demande=` (demande client), `?rendez-vous=` (ses prestations deviennent
 * les premières lignes) ou `?client=` (fiche client et ses véhicules).
 */
export default async function NewQuotePage({ searchParams }: { searchParams: Promise<{ client?: string; demande?: string; 'rendez-vous'?: string; intervention?: string }> }) {
  const actor = await requireStaff('quotes.manage');
  const params = await searchParams;
  const requestId = valid(params.demande);
  const appointmentId = valid(params['rendez-vous']);
  const request = requestId && can(actor, 'requests.manage') ? await getRequest(actor, requestId) : null;
  const appointment = appointmentId && can(actor, 'garage.read') ? await getAppointment(actor, appointmentId) : null;
  const interventionId = valid(params.intervention);
  const intervention = interventionId && can(actor, 'interventions.manage') ? await getIntervention(actor, interventionId) : null;
  const customerId = valid(params.client) ?? intervention?.customerId ?? appointment?.customerId ?? request?.customerId ?? null;
  const customer = customerId && can(actor, 'customers.read') ? await getCustomer(actor, customerId) : null;
  const validityDays = await getSetting('quotes.validity_days');
  const defaultValidUntil = validityDays ? addDays(localDay(new Date()), validityDays) : '';
  const vehicles = customer?.vehicles ?? [];
  const contact = {
    name: intervention?.contactName ?? appointment?.contactName ?? request?.name ?? customer?.companyName ?? customer?.name ?? '',
    phone: intervention?.contactPhone ?? appointment?.contactPhone ?? request?.phone ?? customer?.phone ?? '',
    email: intervention?.contactEmail ?? appointment?.contactEmail ?? request?.email ?? customer?.email ?? '',
    vehicle: intervention?.vehicleLabel ?? appointment?.vehicleLabel ?? request?.vehicle ?? '',
  };

  return (
    <>
      <Breadcrumbs items={[{ label: 'Devis', href: '/admin/devis' }, { label: 'Nouveau' }]} />
      <PageHeader title="Nouveau devis" subtitle="Le devis est créé en brouillon : vous ajoutez ensuite les lignes, puis l’envoyez au client." />
      {request && (
        <Alert tone="info" title={`Demande ${request.number}`}>
          {request.subject ? `${request.subject} — ` : ''}{request.message}
        </Alert>
      )}
      {intervention && (
        <Alert tone="info" title={`Intervention ${intervention.number}`}>
          {intervention.diagnosis ?? intervention.reportedProblem} — une fois le devis créé, l’intervention attend l’accord du client.
        </Alert>
      )}
      {appointment && (
        <Alert tone="info" title={`Rendez-vous ${appointment.number}`}>
          Les prestations réservées ({appointment.services.map((s) => s.name).join(', ')}) seront reprises comme premières lignes.
        </Alert>
      )}
      <ActionForm action={createQuoteAction} className="grid items-start gap-5 xl:grid-cols-2">
        {customer && <input type="hidden" name="customerId" value={customer.id} />}
        {request && <input type="hidden" name="requestId" value={request.id} />}
        {appointment && <input type="hidden" name="appointmentId" value={appointment.id} />}
        {intervention && <input type="hidden" name="interventionId" value={intervention.id} />}
        <Card title="Client">
          <div className="flex flex-col gap-4">
            {customer && <p className="text-sm text-steel-700">Client existant : <strong>{customer.companyName ?? customer.name}</strong>. Les coordonnées ci-dessous sont celles qui recevront le devis.</p>}
            <TextField label="Nom" name="contactName" required defaultValue={contact.name} />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Téléphone" name="contactPhone" type="tel" required={!customer} defaultValue={contact.phone} hint="Le lien du devis est envoyé par SMS." />
              <TextField label="E-mail" name="contactEmail" type="email" defaultValue={contact.email} />
            </div>
            {vehicles.length > 0 && (
              <SelectField label="Véhicule du client" name="customerVehicleId" placeholder="Autre véhicule (saisi ci-dessous)" defaultValue={intervention?.customerVehicleId ?? appointment?.customerVehicleId ?? ''}
                options={vehicles.map((v) => ({ value: v.id, label: [v.nickname, v.label, v.registrationPlate].filter(Boolean).join(' · ') }))} />
            )}
            <TextField label={vehicles.length ? 'Autre véhicule' : 'Véhicule'} name="vehicleText" defaultValue={(intervention ?? appointment)?.customerVehicleId ? '' : contact.vehicle} placeholder="Marque, modèle, année, immatriculation" />
          </div>
        </Card>
        <Card title="Devis">
          <div className="flex flex-col gap-4">
            <SelectField label="Type" name="kind" defaultValue="workshop" options={Object.entries(QUOTE_KINDS).map(([value, label]) => ({ value, label }))} />
            <TextField label="Valable jusqu’au" name="validUntil" type="date" required defaultValue={defaultValidUntil}
              hint={validityDays ? `Durée par défaut : ${validityDays} jours.` : 'Astuce : réglez la durée par défaut dans Paramètres › Garage.'} />
            <SubmitButton className="self-start" pendingLabel="Création…">Créer le brouillon</SubmitButton>
          </div>
        </Card>
      </ActionForm>
    </>
  );
}
