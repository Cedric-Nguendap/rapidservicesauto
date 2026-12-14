'use client';

import type { Route } from 'next';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import type { MouseEvent } from 'react';
import { cn } from './cn';

declare global {
  interface Window { __rsaNavigated?: boolean }
}

/** Appelé à chaque changement de page dans l'application (voir NavigationProgress). */
export const markInAppNavigation = () => { window.__rsaNavigated = true; };

/**
 * Bouton « Retour » : revient à la page précédente du site (liste filtrée, position conservée),
 * comme le bouton du navigateur. Si la page a été ouverte directement (lien reçu, nouvel onglet),
 * il mène à la page parente `href`.
 */
export function BackButton({ href, label = 'Retour', className }: { href: string; label?: string; className?: string }) {
  const router = useRouter();
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    const fromSite = window.__rsaNavigated || (!!document.referrer && new URL(document.referrer).origin === location.origin);
    if (fromSite && window.history.length > 1) {
      event.preventDefault();
      router.back();
    }
  };
  return (
    <Link href={href as Route} onClick={onClick}
      className={cn('inline-flex min-h-11 items-center gap-1.5 self-start rounded-sm pr-2 text-sm font-semibold text-blue-600 no-underline hover:text-blue-800 focus-visible:outline-2 focus-visible:outline-blue-600', className)}>
      <ArrowLeft size={18} strokeWidth={1.75} aria-hidden="true" />{label}
    </Link>
  );
}
