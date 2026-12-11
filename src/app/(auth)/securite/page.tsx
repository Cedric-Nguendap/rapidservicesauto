import type { Metadata } from 'next';
import Link from 'next/link';
import { requireUser } from '@/modules/identity/session';
import { Alert } from '@/ui/display';
import { signOutAction } from '../actions';
import { AuthTitle } from '../auth-title';
import { TwoFactorSetup } from './two-factor-setup';

export const metadata: Metadata = { title: 'Double authentification', robots: { index: false } };

export default async function SecurityPage() {
  const user = await requireUser('/securite');
  return (
    <>
      <AuthTitle title="Double authentification">
        {user.isStaff ? 'Elle protège l’accès au back-office, aux données des clients et aux paiements.' : 'Elle ajoute une protection à votre compte.'}
      </AuthTitle>
      {user.twoFactorEnabled ? (
        <>
          <Alert tone="success" title="Activée">Un code vous sera demandé à chaque connexion.</Alert>
          <Link href={user.isStaff ? '/admin' : '/compte'}>{user.isStaff ? 'Aller au back-office' : 'Retour à mon compte'}</Link>
        </>
      ) : <TwoFactorSetup next={user.isStaff ? '/admin' : '/compte'} />}
      <form action={signOutAction}><button className="text-sm text-blue-600 underline">Se déconnecter</button></form>
    </>
  );
}
