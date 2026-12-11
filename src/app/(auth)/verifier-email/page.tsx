import type { Metadata } from 'next';
import Link from 'next/link';
import { confirmEmail } from '@/modules/identity';
import { Alert } from '@/ui/display';
import { AuthTitle } from '../auth-title';

export const metadata: Metadata = { title: 'Confirmation de l’e-mail', robots: { index: false }, referrer: 'no-referrer' };

export default async function VerifyEmailPage({ searchParams }: { searchParams: Promise<{ u?: string; t?: string }> }) {
  const { u, t } = await searchParams;
  const ok = !!u && !!t && /^[0-9a-f-]{36}$/.test(u) && (await confirmEmail(u, t));
  return (
    <>
      <AuthTitle title="Confirmation de l’e-mail" />
      {ok ? <Alert tone="success">Votre adresse e-mail est confirmée.</Alert> : <Alert tone="danger">Ce lien n’est plus valable. Demandez-en un nouveau depuis votre compte.</Alert>}
      <Link href="/compte">Aller à mon compte</Link>
    </>
  );
}
