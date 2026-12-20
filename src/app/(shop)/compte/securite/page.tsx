import type { Metadata } from 'next';
import { changePasswordAction } from '@/app/(auth)/actions';
import { isTwoFactorEnabled } from '@/modules/identity';
import { requireUser } from '@/modules/identity/session';
import { ButtonLink } from '@/ui/button';
import { Card, Pill } from '@/ui/display';
import { ActionForm, SubmitButton, TextField } from '@/ui/form';

export const metadata: Metadata = { title: 'Sécurité', robots: { index: false } };

export default async function AccountSecurityPage() {
  const user = await requireUser('/compte/securite');
  const twoFactorEnabled = await isTwoFactorEnabled();
  return (
    <>
      <h1 className="font-display text-4xl font-bold text-blue-900 uppercase">Sécurité</h1>
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <Card title="Mot de passe">
          <ActionForm action={changePasswordAction} success="toast" resetOnSuccess>
            <TextField label="Mot de passe actuel" name="currentPassword" type="password" autoComplete="current-password" required />
            <TextField label="Nouveau mot de passe" name="newPassword" type="password" autoComplete="new-password" required />
            <SubmitButton variant="secondary" size="sm" className="self-start">Modifier</SubmitButton>
          </ActionForm>
        </Card>
        {twoFactorEnabled && <Card title="Double authentification" action={<Pill tone={user.twoFactorEnabled ? 'success' : 'neutral'}>{user.twoFactorEnabled ? 'Activée' : 'Désactivée'}</Pill>}>
          <p className="text-sm text-steel-700">Un code d’une application d’authentification vous est demandé à chaque connexion.</p>
          {!user.twoFactorEnabled && <ButtonLink href="/securite" variant="outline" size="sm" className="self-start">Activer</ButtonLink>}
        </Card>}
      </div>
    </>
  );
}
