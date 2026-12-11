import type { Metadata } from 'next';
import Link from 'next/link';
import { ActionForm, SubmitButton, TextField } from '@/ui/form';
import { forgotPasswordAction } from '../actions';
import { AuthTitle } from '../auth-title';

export const metadata: Metadata = { title: 'Mot de passe oublié', robots: { index: false } };

export default function ForgotPasswordPage() {
  return (
    <>
      <AuthTitle title="Mot de passe oublié">Indiquez votre téléphone (code par SMS) ou votre e-mail (lien de réinitialisation).</AuthTitle>
      <ActionForm action={forgotPasswordAction}>
        <TextField label="Téléphone ou e-mail" name="identifier" autoComplete="username" required />
        <SubmitButton size="lg">Continuer</SubmitButton>
      </ActionForm>
      <Link href="/connexion" className="text-sm">Retour à la connexion</Link>
    </>
  );
}
