import type { Metadata } from 'next';
import { getCustomer } from '@/modules/customers';
import { getAppointment } from '@/modules/garage';
import { requireStaff } from '@/modules/identity/session';
import { getQuote } from '@/modules/quotes';
import { can } from '@/platform/rbac';
import { Alert, Breadcrumbs, Card, fcfa, PageHeader } from '@/ui/display';
import { ActionForm, SelectField, SubmitButton, TextArea, TextField } from '@/ui/form';
import { openInterventionAction } from '../actions';

export const metadata: Metadata = { title: 'Réceptionner un véhicule' };

const UUID = /^[0-9a-f-]{36}$/i;
const valid = (id: string | undefined) => (id && UUID.test(id) ? id : null);

/** Réception d'un véhicule : `?rendez-vous=`, `?devis=` (devis accepté) ou `?client=` pré-remplissent la fiche. */
export default async function NewInterventionPage({ searchParams }: { searchParams: Promise<{ client?: string; devis?: string; 'rendez-vous'?: string }> }) {
  const actor = await requireStaff('interventions.manage');
  const params = await searchParams;
  const appointmentId = valid(params['rendez-vous']);
  const quoteId = valid(params.devis);
  const appointment = appointmentId && can(actor, 'garage.read') ? await getAppointment(actor, appointmentId) : null;
  const quote = quoteId && can(actor, 'quotes.read') ? await getQuote(actor, quoteId) : null;
  const customerId = valid(params.client) ?? appointment?.customerId ?? quote?.customerId ?? null;
  const customer = customerId && can(actor, 'customers.read') ? await getCustomer(actor, customerId) : null;
  const vehicles = customer?.vehicles ?? [];
  const vehicleId = appointment?.customerVehicleId ?? quote?.customerVehicleId ?? '';
  const problem = appointment?.problemDescription ?? (appointment ? appointment.services.map((s) => s.name).join(', ') : '');

  return (
    <>
      <Breadcrumbs items={[{ label: 'Interventions', href: '/admin/interventions' }, { label: 'Réception' }]} />
      <PageHeader title="Réceptionner un véhicule" subtitle="L’intervention s’ouvre en « Réception » ; le client reçoit son lien de suivi." />
      {quote && (
        quote.status === 'accepted'
          ? <Alert tone="success" title={`Devis ${quote.number} accepté`}>{fcfa(quote.current.grandTotal)} · les lignes de main-d’œuvre deviennent les tâches de l’intervention.</Alert>
          : <Alert tone="warning" title={`Devis ${quote.number}`}>Ce devis n’est pas accepté : il ne peut pas être transformé.</Alert>
      )}
      {appointment && <Alert tone="info" title={`Rendez-vous ${appointment.number}`}>{appointment.services.map((s) => s.name).join(', ')} · le rendez-vous passera « véhicule arrivé ».</Alert>}
      <ActionForm action={openInterventionAction} className="grid items-start gap-5 xl:grid-cols-2">
        {customer && <input type="hidden" name="customerId" value={customer.id} />}
        {appointment && <input type="hidden" name="appointmentId" value={appointment.id} />}
        {quote?.status === 'accepted' && <input type="hidden" name="quoteId" value={quote.id} />}
        <Card title="Client et véhicule">
          <div className="flex flex-col gap-4">
            <TextField label="Nom" name="contactName" required defaultValue={appointment?.contactName ?? quote?.contactName ?? customer?.companyName ?? customer?.name ?? ''} />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Téléphone" name="contactPhone" type="tel" required={!customer} defaultValue={appointment?.contactPhone ?? quote?.contactPhone ?? customer?.phone ?? ''} hint="Pour les SMS de suivi." />
              <TextField label="E-mail" name="contactEmail" type="email" defaultValue={appointment?.contactEmail ?? quote?.contactEmail ?? customer?.email ?? ''} />
            </div>
            {vehicles.length > 0 && (
              <SelectField label="Véhicule du client" name="customerVehicleId" placeholder="Autre véhicule (saisi ci-dessous)" defaultValue={vehicleId}
                options={vehicles.map((v) => ({ value: v.id, label: [v.nickname, v.label, v.registrationPlate].filter(Boolean).join(' · ') }))} />
            )}
            <TextField label={vehicles.length ? 'Autre véhicule' : 'Véhicule'} name="vehicleText" placeholder="Marque, modèle, année, immatriculation"
              defaultValue={vehicleId ? '' : appointment?.vehicleLabel ?? quote?.vehicleLabel ?? ''} />
          </div>
        </Card>
        <Card title="Réception">
          <div className="flex flex-col gap-4">
            <TextArea label="Problème signalé" name="reportedProblem" rows={4} required={!quote} defaultValue={problem}
              hint={quote ? 'Facultatif : « Travaux du devis » par défaut.' : 'Ce que décrit le client, avec ses mots.'} />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Kilométrage" name="mileageIn" type="number" min={0} />
              <TextField label="Fin estimée" name="estimatedCompletionAt" type="datetime-local" />
              <TextField label="N° de bon de commande du client" name="purchaseOrderNumber" maxLength={60} hint="Facultatif (professionnels) : repris sur la facture." />
            </div>
            <SubmitButton className="self-start" pendingLabel="Ouverture…">Ouvrir l’intervention</SubmitButton>
          </div>
        </Card>
      </ActionForm>
    </>
  );
}
