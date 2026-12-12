'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Route } from 'next';
import { pollPaymentAction } from '../../actions';

/** Attend la confirmation : interroge le serveur toutes les 4 secondes, sans recharger la page. */
export function PaymentWaiting({ number, token }: { number: string; token: string | null }) {
  const router = useRouter();
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    let stopped = false;
    const timer = setInterval(async () => {
      setSeconds((s) => s + 4);
      const state = await pollPaymentAction(number, token).catch(() => 'pending' as const);
      if (stopped) return;
      if (state === 'paid') {
        stopped = true;
        router.replace(`/commande/${number}?${new URLSearchParams({ ...(token ? { t: token } : {}), paye: '1' })}` as Route);
      } else if (state !== 'pending') {
        stopped = true;
        router.refresh();
      }
    }, 4000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [number, token, router]);
  return (
    <p className="flex items-center gap-3 text-sm text-steel-700" role="status" aria-live="polite">
      <span className="size-3 animate-pulse rounded-full bg-orange-500" aria-hidden="true" />
      En attente de votre validation{seconds >= 60 ? ` (${Math.floor(seconds / 60)} min)` : '…'}
    </p>
  );
}
