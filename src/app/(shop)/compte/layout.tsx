import type { ReactNode } from 'react';
import { signOutAction } from '@/app/(auth)/actions';
import { requireUser } from '@/modules/identity/session';
import { AccountNav } from './nav';

export default async function AccountLayout({ children }: { children: ReactNode }) {
  const user = await requireUser('/compte');
  return (
    <div className="container-rsa grid gap-6 py-6 lg:grid-cols-[240px_minmax(0,1fr)] lg:py-10">
      <aside className="flex flex-col gap-4">
        <div>
          <p className="text-xs font-semibold tracking-wider text-steel-500 uppercase">Mon compte</p>
          <p className="font-display text-xl font-bold">{user.name}</p>
        </div>
        <AccountNav />
        <form action={signOutAction} className="hidden lg:block"><button className="min-h-11 text-sm text-steel-700 underline">Se déconnecter</button></form>
      </aside>
      <div className="flex min-w-0 flex-col gap-6">{children}</div>
    </div>
  );
}
