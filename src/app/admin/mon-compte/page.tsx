import type { Metadata } from 'next';
import { changePasswordAction } from '@/app/(auth)/actions';
import { requireUser } from '@/modules/identity/session';
import { ButtonLink } from '@/ui/button';
import { Card, Details, PageHeader, Pill } from '@/ui/display';
import { ActionForm, SubmitButton, TextField } from '@/ui/form';

export const metadata: Metadata = { title: 'Mon compte' };

export default async function MyAccountPage() {
  const user = await requireUser('/admin/mon-compte');
  return (
    <>
      <PageHeader title="Mon compte" />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Identité">
          <Details items={[
            ['Nom', user.name], ['E-mail', user.email], ['Téléphone', user.phone],
            ['Double authentification', <Pill key="m" tone={user.twoFactorEnabled ? 'success' : 'warning'}>{user.twoFactorEnabled ? 'Activée' : 'Non activée'}</Pill>],
          ]} />
          {!user.twoFactorEnabled && <ButtonLink href="/securite" variant="outline" size="sm">Activer la double authentification</ButtonLink>}
        </Card>
        <Card title="Mot de passe">
          <ActionForm action={changePasswordAction} success="toast" resetOnSuccess>
            <TextField label="Mot de passe actuel" name="currentPassword" type="password" autoComplete="current-password" required />
            <TextField label="Nouveau mot de passe" name="newPassword" type="password" autoComplete="new-password" required />
            <SubmitButton variant="secondary">Modifier</SubmitButton>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
