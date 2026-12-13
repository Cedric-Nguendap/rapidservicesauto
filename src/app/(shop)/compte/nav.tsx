'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { Route } from 'next';
import { cn } from '@/ui/cn';

const ITEMS = [
  { href: '/compte', label: 'Vue d’ensemble' },
  { href: '/compte/commandes', label: 'Mes commandes' },
  { href: '/compte/rendez-vous', label: 'Mes rendez-vous' },
  { href: '/compte/devis', label: 'Mes devis' },
  { href: '/compte/interventions', label: 'Atelier' },
  { href: '/compte/vehicules', label: 'Mes véhicules' },
  { href: '/compte/adresses', label: 'Adresses' },
  { href: '/compte/favoris', label: 'Favoris' },
  { href: '/compte/fidelite', label: 'Fidélité' },
  { href: '/compte/communications', label: 'Communications' },
  { href: '/compte/securite', label: 'Sécurité' },
];

export function AccountNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Mon compte" className="-mx-4 flex gap-1 overflow-x-auto px-4 lg:mx-0 lg:flex-col lg:px-0">
      {ITEMS.map((item) => {
        const active = item.href === '/compte' ? pathname === '/compte' : pathname.startsWith(item.href);
        return (
          <Link key={item.href} href={item.href as Route} aria-current={active ? 'page' : undefined}
            className={cn('flex min-h-11 items-center rounded-sm px-3 text-sm font-semibold whitespace-nowrap no-underline',
              active ? 'bg-blue-600 text-white hover:text-white' : 'text-steel-900 hover:bg-steel-100')}>
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
