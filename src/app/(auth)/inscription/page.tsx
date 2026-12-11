import type { Metadata } from 'next';
import Link from 'next/link';
import { MIN_PASSWORD_LENGTH } from '@/modules/identity';
import { ActionForm, CheckboxField, SubmitButton, TextField } from '@/ui/form';
import { registerAction } from '../actions';
import { AuthTitle } from '../auth-title';

export const metadata: Metadata = { title: 'Créer un compte', robots: { index: false } };

export default async function RegisterPage({ searchParams }: { searchParams: Promise<{ suite?: string }> }) {
  const { suite } = await searchParams;
  return (
    <>
      <AuthTitle title="Créer un compte">Enregistrez votre véhicule une fois, voyez directement les pièces compatibles.</AuthTitle>
      <ActionForm action={registerAction}>
        <input type="hidden" name="suite" value={suite ?? ''} />
        <TextField label="Nom et prénom" name="name" autoComplete="name" required />
        <TextField label="Téléphone" name="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="077 00 00 00" hint="Un code de vérification vous sera envoyé par SMS." required />
        <TextField label="E-mail (facultatif)" name="email" type="email" autoComplete="email" />
        <TextField label="Mot de passe" name="password" type="password" autoComplete="new-password" hint={`${MIN_PASSWORD_LENGTH} caractères minimum`} required />
        <CheckboxField name="terms" label={<>J’accepte les <Link href="/conditions-generales" target="_blank">conditions générales</Link> et la <Link href="/confidentialite" target="_blank">politique de confidentialité</Link>.</>} />
        <CheckboxField name="marketing" label="Je souhaite recevoir les offres et rappels d’entretien (facultatif)." />
        <SubmitButton size="lg" pendingLabel="Création…">Créer mon compte</SubmitButton>
      </ActionForm>
      <p className="text-sm text-steel-700">Déjà inscrit ? <Link href="/connexion">Se connecter</Link></p>
    </>
  );
}
