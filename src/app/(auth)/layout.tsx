import type { ReactNode } from 'react';
import { Logo } from '@/ui/logo';
import { NavigationProgress } from '@/ui/navigation-progress';
import { Toaster } from '@/ui/toast';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <aside className="blueprint relative hidden flex-col justify-end overflow-hidden p-12 text-white lg:flex">
        <div aria-hidden="true" className="absolute top-24 -right-16 h-8 w-[70%] -rotate-12 bg-orange-500" />
        <div aria-hidden="true" className="absolute top-40 -right-16 h-2.5 w-[45%] -rotate-12 bg-yellow-500" />
        <p className="relative font-mono text-sm tracking-[0.08em] text-yellow-500">PIÈCES DÉTACHÉES · ENTRETIEN · RÉPARATION</p>
        <p className="relative mt-4 font-display text-6xl leading-[0.95] font-bold uppercase">
          Votre véhicule,<br /><span className="text-orange-500">notre priorité&nbsp;!</span>
        </p>
        <p className="relative mt-6 max-w-md text-blue-100">Vos commandes, vos véhicules, vos rendez-vous et vos devis, au même endroit.</p>
      </aside>
      <main className="flex flex-col items-center px-4 py-8 sm:justify-center sm:px-8">
        <div className="flex w-full max-w-md flex-col gap-6">
          <Logo className="h-16 w-auto" />
          {children}
        </div>
      </main>
      <NavigationProgress />
      <Toaster />
    </div>
  );
}
