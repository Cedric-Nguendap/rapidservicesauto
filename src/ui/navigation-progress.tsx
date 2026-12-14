'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { markInAppNavigation } from './back-button';

/** En deçà, la navigation est assez rapide pour ne rien afficher (pas de clignotement). */
const SHOW_AFTER_MS = 150;
/** Au-delà, on considère que la navigation n'aura pas lieu (lien vers la même page, erreur réseau…). */
const GIVE_UP_MS = 45_000;

/** Lien interne qui change de page : ni nouvel onglet, ni téléchargement, ni simple ancre. */
function navigatesAway(event: MouseEvent): boolean {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  const link = (event.target as Element | null)?.closest?.('a[href]');
  if (!(link instanceof HTMLAnchorElement)) return false;
  if ((link.target && link.target !== '_self') || link.hasAttribute('download')) return false;
  const url = new URL(link.href, location.href);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return false;
  return url.pathname !== location.pathname || url.search !== location.search;
}

function Bar() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const [state, setState] = useState<'idle' | 'loading' | 'done'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const giveUp = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const route = `${pathname}?${search}`;
  const shownFor = useRef(route);

  // Départ : clic sur un lien interne, ou envoi d'un formulaire de recherche/filtre (GET).
  useEffect(() => {
    const start = () => {
      clearTimeout(timer.current);
      clearTimeout(giveUp.current);
      timer.current = setTimeout(() => setState('loading'), SHOW_AFTER_MS);
      // Filet de sécurité : si la page ne change finalement pas, la barre ne reste pas affichée.
      giveUp.current = setTimeout(() => setState('idle'), GIVE_UP_MS);
    };
    const onClick = (event: MouseEvent) => { if (navigatesAway(event)) start(); };
    const onSubmit = (event: SubmitEvent) => {
      if (!(event.target instanceof HTMLFormElement)) return;
      // Attributs plutôt que propriétés : un champ nommé « method » ou « action » masquerait la propriété.
      // Les formulaires d'action serveur (action="javascript:…" posé par React) restent sur la page : pas de barre.
      const form = event.target;
      const method = (form.getAttribute('method') ?? 'get').toLowerCase();
      const action = form.getAttribute('action') ?? '';
      if (method === 'get' && !action.startsWith('javascript:') && !form.getAttribute('target')) start();
    };
    document.addEventListener('click', onClick, true); // capture : avant que <Link> n'annule le clic
    document.addEventListener('submit', onSubmit, true);
    return () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('submit', onSubmit, true);
      clearTimeout(timer.current);
      clearTimeout(giveUp.current);
    };
  }, []);

  // Arrivée : la nouvelle adresse est affichée, la barre se complète puis s'efface.
  useEffect(() => {
    if (shownFor.current === route) return;
    shownFor.current = route;
    markInAppNavigation(); // « Retour » peut revenir en arrière sans quitter le site
    clearTimeout(timer.current);
    clearTimeout(giveUp.current);
    const finish = setTimeout(() => setState((s) => (s === 'loading' ? 'done' : 'idle')), 0);
    const hide = setTimeout(() => setState('idle'), 450);
    return () => { clearTimeout(finish); clearTimeout(hide); };
  }, [route]);

  if (state === 'idle') return null;
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 z-[70] h-[3px]">
      <div className={state === 'loading' ? 'rsa-nav-progress h-full bg-orange-500 shadow-[0_0_8px_var(--color-orange-500)]' : 'h-full w-full bg-orange-500 opacity-0 transition-opacity duration-300'} />
    </div>
  );
}

/**
 * Barre fine en haut de l'écran pendant le passage d'une page à l'autre : sur une connexion lente,
 * on voit immédiatement que le clic a été pris en compte.
 */
export function NavigationProgress() {
  return <Suspense fallback={null}><Bar /></Suspense>;
}
