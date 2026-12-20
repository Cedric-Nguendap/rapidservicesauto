'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** Relit la page pendant la soumission des modèles, pour voir les statuts avancer. */
export function AutoRefresh({ seconds = 5 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), seconds * 1000);
    return () => clearInterval(timer);
  }, [router, seconds]);
  return null;
}
