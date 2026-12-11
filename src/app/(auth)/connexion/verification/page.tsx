import type { Metadata } from 'next';
import { ActionForm, SubmitButton, TextField } from '@/ui/form';
import { secondFactorAction } from '../../actions';
import { AuthTitle } from '../../auth-title';

export const metadata: Metadata = { title: 'Double authentification', robots: { index: false } };

export default async function SecondFactorPage({ searchParams }: { searchParams: Promise<{ suite?: string }> }) {
  const { suite } = await searchParams;
  return (
    <>
      <AuthTitle title="Vérification">Saisissez le code affiché par votre application d’authentification, ou l’un de vos codes de secours.</AuthTitle>
      <ActionForm action={secondFactorAction}>
        <input type="hidden" name="suite" value={suite ?? ''} />
        <TextField label="Code" name="code" autoComplete="one-time-code" required autoFocus />
        <SubmitButton size="lg" pendingLabel="Vérification…">Valider</SubmitButton>
      </ActionForm>
    </>
  );
}
