'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Route } from 'next';

export type PaymentPollState = 'paid' | 'pending' | 'unpaid' | 'other';

/**
 * Attend la confirmation d'un paiement Mobile Money : interroge le serveur toutes les 4 secondes, sans recharger la page.
 * Payé : redirection vers `paidHref` ; autre issue : la page se rafraîchit (nouvel essai possible).
 */
export function PaymentWaiting({ poll, paidHref }: { poll: () => Promise<PaymentPollState>; paidHref: string }) {
  const router = useRouter();
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    let stopped = false;
    const timer = setInterval(async () => {
      setSeconds((s) => s + 4);
      const state = await poll().catch(() => 'pending' as const);
      if (stopped) return;
      if (state === 'paid') {
        stopped = true;
        router.replace(paidHref as Route);
      } else if (state !== 'pending') {
        stopped = true;
        router.refresh();
      }
    }, 4000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [poll, paidHref, router]);
  return (
    <p className="flex items-center gap-3 text-sm text-steel-700" role="status" aria-live="polite">
      <span className="size-3 animate-pulse rounded-full bg-orange-500" aria-hidden="true" />
      En attente de votre validation{seconds >= 60 ? ` (${Math.floor(seconds / 60)} min)` : '…'}
    </p>
  );
}
