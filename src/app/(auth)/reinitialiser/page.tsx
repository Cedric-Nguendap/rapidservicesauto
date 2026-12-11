import type { Metadata } from 'next';
import Link from 'next/link';
import { MIN_PASSWORD_LENGTH } from '@/modules/identity';
import { Alert } from '@/ui/display';
import { ActionForm, SubmitButton, TextField } from '@/ui/form';
import { resetPasswordAction } from '../actions';
import { AuthTitle } from '../auth-title';

export const metadata: Metadata = { title: 'Nouveau mot de passe', robots: { index: false }, referrer: 'no-referrer' };

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string; tel?: string }> }) {
  const { token, tel } = await searchParams;
  if (!token && !tel) {
    return <Alert tone="warning" title="Lien incomplet"><Link href="/mot-de-passe-oublie">Demander un nouveau lien</Link></Alert>;
  }
  return (
    <>
      <AuthTitle title="Nouveau mot de passe">{tel && <>Si un compte est associé au {tel}, un code vient d’être envoyé par SMS.</>}</AuthTitle>
      <ActionForm action={resetPasswordAction}>
        {token && <input type="hidden" name="token" value={token} />}
        {tel && <input type="hidden" name="phone" value={tel} />}
        {tel && <TextField label="Code reçu par SMS" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required />}
        <TextField label="Nouveau mot de passe" name="password" type="password" autoComplete="new-password" hint={`${MIN_PASSWORD_LENGTH} caractères minimum`} required />
        <SubmitButton size="lg">Enregistrer</SubmitButton>
      </ActionForm>
    </>
  );
}
