'use client';

import { useState } from 'react';
import Form from 'next/form';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import type { Route } from 'next';
import { Car, House, LayoutGrid, Menu, Search, User, Wrench, X } from 'lucide-react';
import { cn } from '@/ui/cn';

const isGarage = (path: string) => path.startsWith('/garage');

export function SectionToggle({ className }: { className?: string }) {
  const garage = isGarage(usePathname());
  const item = 'flex min-h-11 flex-1 items-center justify-center rounded-sm px-4 font-display text-sm font-bold uppercase no-underline';
  return (
    <nav aria-label="Univers" className={cn('flex gap-1 rounded-sm bg-steel-100 p-1', className)}>
      <Link href="/boutique" aria-current={!garage ? 'true' : undefined} className={cn(item, !garage ? 'bg-blue-600 text-white hover:text-white' : 'text-blue-900')}>Boutique</Link>
      <Link href={'/garage' as Route} aria-current={garage ? 'true' : undefined} className={cn(item, garage ? 'bg-blue-600 text-white hover:text-white' : 'text-blue-900')}>Garage</Link>
    </nav>
  );
}

export function SearchBox({ className }: { className?: string }) {
  const params = useSearchParams();
  const pathname = usePathname();
  const current = pathname.startsWith('/boutique') || pathname.startsWith('/categories') ? (params.get('q') ?? '') : '';
  return (
    <Form action="/boutique" role="search" className={cn('flex min-w-0 items-stretch overflow-hidden rounded-sm border-2 border-blue-600 bg-white', className)}>
      <label className="flex min-w-0 flex-1 items-center gap-2 pl-3">
        <Search size={18} className="flex-none text-steel-500" aria-hidden="true" />
        <span className="sr-only">Rechercher une pièce</span>
        <input key={current} type="search" name="q" defaultValue={current} placeholder="Pièce, référence OEM ou SKU…" enterKeyHint="search"
          className="min-h-11 w-full min-w-0 bg-transparent text-base placeholder:text-steel-500 focus:outline-none" />
      </label>
      <button type="submit" className="hidden bg-blue-600 px-5 font-semibold text-white hover:bg-blue-700 sm:block">Rechercher</button>
    </Form>
  );
}

export function MobileMenu({ categories }: { categories: { name: string; slug: string }[] }) {
  // Le menu se referme de lui-même après une navigation : il n'est ouvert que pour la page où il a été ouvert.
  const pathname = usePathname();
  const [openedAt, setOpenedAt] = useState<string | null>(null);
  const open = openedAt === pathname;
  return (
    <div className="lg:hidden">
      <button type="button" onClick={() => setOpenedAt(open ? null : pathname)} aria-expanded={open} aria-controls="menu-mobile" aria-label={open ? 'Fermer le menu' : 'Ouvrir le menu'}
        className="flex size-11 items-center justify-center text-blue-900">
        {open ? <X size={24} /> : <Menu size={24} />}
      </button>
      {open && (
        <nav id="menu-mobile" aria-label="Menu" className="absolute inset-x-0 top-full z-40 max-h-[70dvh] overflow-y-auto border-t border-steel-200 bg-white shadow-lg">
          <ul className="container-rsa flex flex-col py-2">
            <li><Link href="/boutique" className="flex min-h-12 items-center font-semibold text-blue-900 no-underline">Toutes les catégories</Link></li>
            {categories.map((c) => (
              <li key={c.slug} className="border-t border-steel-100"><Link href={`/categories/${c.slug}` as Route} className="flex min-h-12 items-center text-steel-900 no-underline">{c.name}</Link></li>
            ))}
            <li className="border-t border-steel-100"><Link href="/boutique?promo=1" className="flex min-h-12 items-center font-semibold text-orange-700 no-underline">Promotions</Link></li>
          </ul>
        </nav>
      )}
    </div>
  );
}

export function MobileTabBar() {
  const pathname = usePathname();
  const tabs = [
    { href: '/', label: 'Accueil', icon: House, active: pathname === '/' },
    { href: '/boutique', label: 'Boutique', icon: LayoutGrid, active: pathname.startsWith('/boutique') || pathname.startsWith('/categories') || pathname.startsWith('/produits') },
    { href: '/garage', label: 'Garage', icon: Wrench, active: isGarage(pathname) },
    { href: '/vehicule', label: 'Mon véhicule', icon: Car, active: pathname.startsWith('/vehicule') },
    { href: '/compte', label: 'Compte', icon: User, active: pathname.startsWith('/compte') },
  ];
  return (
    <nav aria-label="Navigation principale" className="fixed inset-x-0 bottom-0 z-30 border-t border-steel-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">
      <ul className="grid grid-cols-5">
        {tabs.map(({ href, label, icon: Icon, active }) => (
          <li key={href}>
            <Link href={href as Route} aria-current={active ? 'page' : undefined}
              className={cn('flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold no-underline', active ? 'text-blue-600' : 'text-steel-700')}>
              <Icon size={22} strokeWidth={1.75} aria-hidden="true" />{label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
