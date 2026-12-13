import type { Metadata } from 'next';
import { getMarketingPreferences } from '@/modules/customers';
import { listCustomerNotifications } from '@/modules/notifications';
import { Card, DataTable, formatDateTime, Pill } from '@/ui/display';
import { ActionForm, CheckboxField, SubmitButton } from '@/ui/form';
import { requireCustomer } from '../../context';
import { saveMyPreferencesAction } from '../actions';

export const metadata: Metadata = { title: 'Communications', robots: { index: false } };

const STATUS = {
  queued: { tone: 'info', label: 'En file' },
  sending: { tone: 'info', label: 'En cours' },
  sent: { tone: 'success', label: 'Envoyé' },
  failed: { tone: 'danger', label: 'Non remis' },
  skipped: { tone: 'neutral', label: 'Non envoyé' },
} as const;

export default async function AccountCommunicationsPage() {
  const { customer } = await requireCustomer('/compte/communications');
  const [prefs, messages] = await Promise.all([getMarketingPreferences(customer.id), listCustomerNotifications(customer.id)]);
  return (
    <>
      <h1 className="font-display text-4xl font-bold text-blue-900 uppercase">Communications</h1>
      <Card title="Offres et rappels d’entretien">
        <p className="text-sm text-steel-700">
          Les messages liés à vos commandes, paiements et rendez-vous sont toujours envoyés. Les offres, relances de panier et rappels d’entretien ne partent qu’avec votre accord.
        </p>
        <ActionForm action={saveMyPreferencesAction} success="toast">
          <CheckboxField name="email" label="Recevoir les offres et rappels par e-mail" defaultChecked={prefs.email} />
          <CheckboxField name="sms" label="Recevoir les offres et rappels par SMS" defaultChecked={prefs.sms} />
          <SubmitButton variant="secondary" size="sm" className="self-start">Enregistrer</SubmitButton>
        </ActionForm>
      </Card>
      <Card title="Messages reçus">
        <DataTable rows={messages} rowKey={(m) => m.id} empty="Aucun message pour l’instant." columns={[
          { header: 'Message', primary: true, cell: (m) => m.label },
          { header: 'Canal', cell: (m) => (m.channel === 'email' ? 'E-mail' : 'SMS') },
          { header: 'Statut', cell: (m) => <Pill tone={STATUS[m.status].tone}>{STATUS[m.status].label}</Pill> },
          { header: 'Date', cell: (m) => formatDateTime(m.sentAt ?? m.createdAt) },
        ]} />
      </Card>
    </>
  );
}
