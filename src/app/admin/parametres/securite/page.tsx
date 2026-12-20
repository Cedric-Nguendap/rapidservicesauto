import type { Metadata } from 'next';
import { getTwoFactorOverview } from '@/modules/identity';
import { requireStaff } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { Card, Details, PageHeader, Pill, TabLinks } from '@/ui/display';
import { ActionButton } from '@/ui/form';
import { SETTINGS_TABS } from '../tabs';
import { resetAllTwoFactorAction, setTwoFactorAction } from './actions';

export const metadata: Metadata = { title: 'Sécurité' };

export default async function SecuritySettingsPage() {
  const actor = await requireStaff('settings.read');
  const { enabled, staff, staffConfigured, customersConfigured, openSessions } = await getTwoFactorOverview(actor);
  return (
    <>
      <PageHeader title="Paramètres" subtitle="Sécurité des connexions. Chaque modification est tracée dans le journal d’audit." />
      <TabLinks items={SETTINGS_TABS} current="/admin/parametres/securite" />
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <Card title="Double authentification (OTP)" action={<Pill tone={enabled ? 'success' : 'neutral'}>{enabled ? 'Activée' : 'Désactivée'}</Pill>}>
          <p className="text-sm text-steel-700">
            {enabled
              ? 'Un code d’une application d’authentification est obligatoire pour le personnel. Il est aussi demandé aux clients qui l’ont configuré.'
              : 'Aucun code n’est demandé à la connexion, à aucun compte : le mot de passe suffit.'}
          </p>
          <Details items={[['Personnel configuré', `${staffConfigured} sur ${staff}`], ['Clients configurés', String(customersConfigured)]]} />
          {can(actor, 'settings.manage') && (enabled ? (
            <ActionButton action={setTwoFactorAction} fields={{ enabled: 'false' }} variant="danger" className="self-start"
              confirm="Désactiver la double authentification pour tous les comptes ? Le mot de passe suffira pour accéder au back-office.">
              Désactiver pour tous
            </ActionButton>
          ) : (
            <ActionButton action={setTwoFactorAction} fields={{ enabled: 'true' }} variant="primary" className="self-start"
              confirm="Activer la double authentification ? Le personnel qui ne l’a pas configurée, vous compris, devra le faire avant d’accéder au back-office.">
              Activer
            </ActionButton>
          ))}
        </Card>
        {can(actor, 'staff.manage') && (
          <Card title="Réinitialiser et tout déconnecter">
            <p className="text-sm text-steel-700">
              Efface la double authentification de tous les comptes et ferme toutes les sessions ouvertes, personnel et clients.
              Chacun devra se reconnecter, vous compris. Les mots de passe ne changent pas.
            </p>
            <Details items={[['Sessions ouvertes', String(openSessions)]]} />
            <ActionButton action={resetAllTwoFactorAction} variant="danger" className="self-start"
              confirm="Réinitialiser la double authentification de tous les comptes et déconnecter tous les appareils, y compris celui-ci ?">
              Réinitialiser et déconnecter
            </ActionButton>
          </Card>
        )}
      </div>
    </>
  );
}
