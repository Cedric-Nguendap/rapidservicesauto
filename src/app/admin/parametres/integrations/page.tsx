import type { Metadata } from 'next';
import { getIntegrationsForAdmin, INTEGRATIONS, type IntegrationView } from '@/modules/integrations';
import { requireStaff } from '@/modules/identity/session';
import { getEnv } from '@/platform/config/env';
import { can } from '@/platform/rbac';
import { Alert, Card, PageHeader, Pill, TabLinks } from '@/ui/display';
import { SETTINGS_TABS } from '../tabs';
import { IntegrationCard } from './integration-card';

export const metadata: Metadata = { title: 'Intégrations' };

const REAL = new Set(['gcs', 'smtp', 'twilio', 'nufisend', 'pawapay']);

function Status({ view }: { view: IntegrationView }) {
  if (REAL.has(view.effective)) return <Pill tone="success">Actif</Pill>;
  if (view.effective === 'local') return <Pill tone="success">Serveur</Pill>;
  if (view.driver !== 'off') return <Pill tone="warning">Incomplet</Pill>;
  return view.effective === 'simulation' ? <Pill tone="info">Simulation (hors production)</Pill> : <Pill tone="neutral">Désactivé</Pill>;
}

export default async function IntegrationsPage() {
  const actor = await requireStaff('settings.read');
  const views = await getIntegrationsForAdmin(actor);
  const editable = can(actor, 'settings.manage');
  const fromEnv = views.filter((v) => v.source === 'environnement');
  const appUrl = getEnv().APP_URL;
  return (
    <>
      <PageHeader title="Paramètres" subtitle="Services externes : stockage des fichiers, e-mails, SMS, WhatsApp et paiement Mobile Money. Les mots de passe et clés sont chiffrés et ne sont jamais réaffichés." />
      <TabLinks items={SETTINGS_TABS} current="/admin/parametres/integrations" />
      {fromEnv.length > 0 && (
        <Alert tone="info" title="Configuration reprise du fichier d’environnement">
          {fromEnv.map((v) => INTEGRATIONS[v.code].title).join(', ')} : valeurs lues dans le fichier d’environnement du serveur. Dès que vous enregistrez une configuration ici, c’est elle qui est utilisée.
        </Alert>
      )}
      <div className="grid items-start gap-5 xl:grid-cols-2">
        {views.map((view) => {
          const definition = INTEGRATIONS[view.code];
          return (
            <Card key={view.code} title={definition.title} action={<Status view={view} />}>
              <p className="-mt-2 text-sm text-steel-600">{definition.description}</p>
              <IntegrationCard definition={definition} view={view} editable={editable}
                notes={view.code === 'payment' ? { pawapay: `Adresse de rappel à déclarer dans le tableau de bord PawaPay (dépôts et remboursements) : ${appUrl}/api/paiements/pawapay` } : undefined} />
            </Card>
          );
        })}
      </div>
    </>
  );
}
