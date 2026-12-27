'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import type { Route } from 'next';
import { usePathname } from 'next/navigation';
import { LayoutDashboard, MailWarning, Menu, Plus, Search, X } from 'lucide-react';
import { buttonClass } from '@/ui/button';
import { cn } from '@/ui/cn';
import { DeveloperCredit } from '@/ui/credit';
import { Emblem, Wordmark } from '@/ui/logo';

export interface ShellItem {
  href: string;
  label: string;
  count?: number;
  tone?: 'orange' | 'danger' | 'yellow';
}

interface Props {
  groups: { label: string; items: ShellItem[] }[];
  create: { href: string; label: string }[];
  user: { name: string; role: string };
  failedNotifications: number;
  canSearch: boolean;
  signOut: () => Promise<void>;
  /** Centre d'alertes temps réel (cloche). */
  alerts: ReactNode;
  /** Bandeau sous l'en-tête (saisies hors ligne à envoyer). */
  notice?: ReactNode;
  children: ReactNode;
}

const countTone = { orange: 'bg-orange-500 text-blue-900', danger: 'bg-danger-600 text-white', yellow: 'bg-yellow-500 text-blue-900' };
const initials = (name: string) => name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();

export function AdminShell({ groups, create, user, failedNotifications, canSearch, signOut, alerts, notice, children }: Props) {
  const pathname = usePathname();
  const [drawerFor, setDrawerFor] = useState<string | null>(null);
  const open = drawerFor === pathname;
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        search.current?.focus();
      }
      if (event.key === 'Escape') setDrawerFor(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const hrefs = groups.flatMap((g) => g.items.map((i) => i.href));
  const active = hrefs
    .filter((h) => pathname === h || (h !== '/admin' && pathname.startsWith(`${h}/`)))
    .sort((a, b) => b.length - a.length)[0];

  return (
    <div className="min-h-dvh bg-steel-50 lg:grid lg:grid-cols-[250px_minmax(0,1fr)]">
      {open && <button aria-label="Fermer le menu" className="fixed inset-0 z-40 bg-blue-900/60 lg:hidden" onClick={() => setDrawerFor(null)} />}
      <aside className={cn('fixed inset-y-0 left-0 z-50 flex w-[264px] flex-col overflow-y-auto bg-blue-900 pb-8 text-white duration-250 ease-out-rsa max-lg:transition-transform lg:sticky lg:top-0 lg:h-dvh lg:w-auto lg:translate-x-0 print:hidden', open ? 'translate-x-0' : '-translate-x-full max-lg:invisible')}>
        <div className="flex items-start justify-between gap-2 px-5 py-5">
          <Link href="/admin" className="min-w-0 flex-1 no-underline"><Wordmark subtitle="Back-office" /></Link>
          <button className="flex size-11 items-center justify-center lg:hidden" aria-label="Fermer le menu" onClick={() => setDrawerFor(null)}><X /></button>
        </div>
        <nav aria-label="Navigation du back-office" className="flex flex-col gap-4 px-3">
          {groups.map((group) => (
            <div key={group.label}>
              <p className="px-2.5 pb-1.5 text-[11px] font-semibold tracking-wider text-blue-200/80 uppercase">{group.label}</p>
              <ul className="flex flex-col">
                {group.items.map((item) => (
                  <li key={item.href}>
                    <Link href={item.href as Route} aria-current={item.href === active ? 'page' : undefined}
                      className={cn('flex min-h-10 items-center gap-2 rounded-sm px-2.5 text-sm no-underline max-lg:min-h-11', item.href === active ? 'bg-blue-600 font-semibold text-white hover:text-white' : 'text-blue-100 hover:bg-white/8 hover:text-white')}>
                      {item.href === '/admin' && <LayoutDashboard size={18} strokeWidth={1.75} aria-hidden="true" />}
                      <span className="flex-1">{item.label}</span>
                      {!!item.count && <span className={cn('rounded-full px-2 text-xs leading-5 font-bold', countTone[item.tone ?? 'orange'])}>{item.count}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <DeveloperCredit className="mt-auto px-5 pt-8" />
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-steel-200 bg-white px-4 py-3 lg:px-7 print:hidden">
          <button className="flex size-11 flex-none items-center justify-center rounded-sm border border-steel-200 lg:hidden" aria-label="Ouvrir le menu" aria-expanded={open} onClick={() => setDrawerFor(pathname)}><Menu /></button>
          <Link href="/admin" aria-label="Tableau de bord" className="flex-none lg:hidden"><Emblem /></Link>
          {canSearch ? (
            <form action="/admin/recherche" role="search" className="relative min-w-0 flex-1">
              <Search size={18} strokeWidth={1.75} className="absolute top-1/2 left-3.5 -translate-y-1/2 text-steel-500" aria-hidden="true" />
              <input ref={search} name="q" type="search" aria-label="Rechercher dans le back-office" placeholder="N° (commande, facture, BC client…), client, SKU, immatriculation…"
                className="h-11 w-full rounded-sm border border-steel-300 bg-steel-50 pr-16 pl-10 text-sm focus:border-blue-600 focus:bg-white focus:outline-none" />
              <kbd className="absolute top-1/2 right-3 hidden -translate-y-1/2 rounded-sm border border-steel-300 bg-white px-1.5 font-mono text-xs text-steel-500 sm:block">Ctrl K</kbd>
            </form>
          ) : <div className="flex-1" />}
          {create.length > 0 && (
            <details className="group relative flex-none" name="menu">
              <summary className={buttonClass('primary', 'sm', 'cursor-pointer list-none font-sans! normal-case! [&::-webkit-details-marker]:hidden')}>
                <Plus size={18} aria-hidden="true" /><span className="max-sm:sr-only">Créer</span>
              </summary>
              <ul className="absolute right-0 mt-2 w-52 rounded-md border border-steel-200 bg-white py-1.5 shadow-md">
                {create.map((c) => <li key={c.href}><Link href={c.href as Route} className="flex min-h-11 items-center px-4 text-sm text-steel-900 no-underline hover:bg-steel-50">{c.label}</Link></li>)}
              </ul>
            </details>
          )}
          {failedNotifications > 0 && (
            <Link href="/admin/notifications?statut=failed" aria-label={`${failedNotifications} notification(s) en échec`} className="relative flex size-11 flex-none items-center justify-center rounded-sm border border-steel-200 text-steel-900">
              <MailWarning size={20} strokeWidth={1.75} /><span className="absolute top-2 right-2 size-2 rounded-full bg-orange-500" />
            </Link>
          )}
          {alerts}
          <details className="relative flex-none" name="menu">
            <summary className="flex cursor-pointer list-none items-center gap-2.5 [&::-webkit-details-marker]:hidden">
              <span className="flex size-10 items-center justify-center rounded-full bg-blue-100 text-sm font-bold text-blue-700">{initials(user.name)}</span>
              <span className="hidden flex-col leading-tight xl:flex"><span className="text-sm font-semibold">{user.name}</span><span className="text-xs text-steel-500">{user.role}</span></span>
            </summary>
            <div className="absolute right-0 mt-2 w-60 rounded-md border border-steel-200 bg-white py-1.5 text-sm shadow-md">
              <p className="border-b border-steel-100 px-4 py-2 xl:hidden"><strong className="block">{user.name}</strong>{user.role}</p>
              <Link href="/admin/mon-compte" className="flex min-h-11 items-center px-4 text-steel-900 no-underline hover:bg-steel-50">Mon compte</Link>
              <Link href="/" className="flex min-h-11 items-center px-4 text-steel-900 no-underline hover:bg-steel-50">Voir le site</Link>
              <form action={signOut}><button className="flex min-h-11 w-full items-center px-4 text-left hover:bg-steel-50">Se déconnecter</button></form>
            </div>
          </details>
        </header>
        {notice}
        <main id="contenu" className="flex min-w-0 flex-col gap-5 px-4 py-6 lg:px-7 lg:py-7">{children}</main>
      </div>
    </div>
  );
}
