import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { requireUser, safeReturnTo } from '@/modules/identity/session';
import { ActionButton, ActionForm, SubmitButton, TextField } from '@/ui/form';
import { resendPhoneCodeAction, verifyPhoneAction } from '../actions';
import { AuthTitle } from '../auth-title';

export const metadata: Metadata = { title: 'Vérifier mon téléphone', robots: { index: false } };

export default async function VerifyPhonePage({ searchParams }: { searchParams: Promise<{ suite?: string }> }) {
  const { suite } = await searchParams;
  const user = await requireUser('/verification');
  const next = safeReturnTo(suite, '/compte');
  if (!user.phone || user.phoneVerified) redirect(next);
  return (
    <>
      <AuthTitle title="Vérifier mon téléphone">Saisissez le code à 6 chiffres envoyé au {user.phone}.</AuthTitle>
      <ActionForm action={verifyPhoneAction}>
        <input type="hidden" name="suite" value={next} />
        <TextField label="Code reçu par SMS" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required />
        <SubmitButton size="lg" pendingLabel="Vérification…">Valider</SubmitButton>
      </ActionForm>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ActionButton action={resendPhoneCodeAction}>Renvoyer un code</ActionButton>
        <Link href={next} className="text-sm">Plus tard</Link>
      </div>
    </>
  );
}
