import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSessionUser, safeReturnTo } from '@/modules/identity/session';
import { Alert } from '@/ui/display';
import { ActionForm, SubmitButton, TextField } from '@/ui/form';
import { signInAction } from '../actions';
import { AuthTitle } from '../auth-title';

export const metadata: Metadata = { title: 'Connexion', robots: { index: false } };

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ suite?: string; 'mot-de-passe'?: string }> }) {
  const params = await searchParams;
  const user = await getSessionUser();
  if (user) redirect(safeReturnTo(params.suite, user.isStaff ? '/admin' : '/compte'));
  return (
    <>
      <AuthTitle title="Connexion">Retrouvez vos commandes, vos véhicules et vos rendez-vous.</AuthTitle>
      {params['mot-de-passe'] && <Alert tone="success">Mot de passe enregistré. Vous pouvez vous connecter.</Alert>}
      <ActionForm action={signInAction}>
        <input type="hidden" name="suite" value={params.suite ?? ''} />
        <TextField label="Téléphone ou e-mail" name="identifier" autoComplete="username" required />
        <TextField label="Mot de passe" name="password" type="password" autoComplete="current-password" required />
        <Link href="/mot-de-passe-oublie" className="w-fit text-sm">Mot de passe oublié ?</Link>
        <SubmitButton size="lg" pendingLabel="Connexion…">Se connecter</SubmitButton>
      </ActionForm>
      <p className="text-sm text-steel-700">
        Pas encore de compte ?{' '}
        <Link href={params.suite ? `/inscription?suite=${encodeURIComponent(params.suite)}` : '/inscription'}>Créer un compte</Link>
      </p>
    </>
  );
}
