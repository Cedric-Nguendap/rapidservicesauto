import { Suspense, type ReactNode } from 'react';
import Link from 'next/link';
import type { Route } from 'next';
import { Car, Heart, Menu, ShoppingCart, User } from 'lucide-react';
import { getCategoryTree } from '@/modules/catalog';
import { listFaq, listFooterPages } from '@/modules/content';
import { getSessionUser } from '@/modules/identity/session';
import { countItems } from '@/modules/sales';
import { Logo } from '@/ui/logo';
import { DeveloperCredit } from '@/ui/credit';
import { NavigationProgress } from '@/ui/navigation-progress';
import { Toaster } from '@/ui/toast';
import { getCartOwner, getShopInfo, getVehicle, type ShopInfo } from './context';
import { MobileMenu, MobileTabBar, SearchBox, SectionToggle } from './_components/nav';

function Footer({ info, pages }: { info: ShopInfo; pages: [string, string][] }) {
  const column = (title: string, links: [string, string][]) => (
    <div className="flex flex-col gap-2">
      <h2 className="font-display text-sm font-bold tracking-wider text-yellow-500 uppercase">{title}</h2>
      {links.map(([href, label]) => <Link key={href} href={href as Route} className="text-sm text-blue-100 no-underline hover:text-white hover:underline">{label}</Link>)}
    </div>
  );
  const contact = [info.address, [info.phone, info.email].filter(Boolean).join(' · ')].filter(Boolean);
  return (
    <footer className="blueprint mt-16 text-white">
      <div className="container-rsa grid gap-8 py-12 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1.2fr]">
        <div className="flex flex-col gap-2">
          <p className="font-display text-2xl font-bold uppercase">Rapide Services Auto</p>
          <p className="text-orange-500">Votre véhicule, notre priorité&nbsp;!</p>
          {contact.map((line) => <p key={line} className="text-sm whitespace-pre-line text-blue-100">{line}</p>)}
          {info.hours && <p className="text-sm whitespace-pre-line text-blue-100">{info.hours}</p>}
        </div>
        {column('Boutique', [['/boutique', 'Catalogue'], ['/vehicule', 'Recherche par véhicule'], ['/boutique?promo=1', 'Promotions'], ['/suivi', 'Suivre ma commande']])}
        {column('Garage', [['/garage', 'Prestations'], ['/garage/rendez-vous', 'Prendre rendez-vous'], ['/garage/devis', 'Demander un devis'], ['/conseils', 'Conseils']])}
        {column('Informations', [...pages, ['/demande-piece', 'Pièce introuvable'], ['/contact', 'Contact']])}
      </div>
      <div className="border-t border-white/10">
        <div className="container-rsa flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-4">
          <p className="text-xs text-blue-200">© Rapide Services Auto · Gabon · Prix en francs CFA (XAF)</p>
          <DeveloperCredit />
        </div>
      </div>
    </footer>
  );
}

export default async function ShopLayout({ children }: { children: ReactNode }) {
  const [info, vehicle, owner, tree, user, footerPages, faq] = await Promise.all([
    getShopInfo(), getVehicle(), getCartOwner(), getCategoryTree(), getSessionUser(), listFooterPages(), listFaq(),
  ]);
  const pages: [string, string][] = [...footerPages.map((p): [string, string] => [`/${p.slug}`, p.title]), ...(faq.length ? [['/faq', 'Questions fréquentes'] as [string, string]] : [])];
  const count = await countItems(owner);
  const roots = tree.map((c) => ({ name: c.name, slug: c.slug }));
  const utility = [info.address?.split('\n')[0], info.hours?.split('\n')[0], info.phone].filter(Boolean);
  const icon = 'flex size-11 items-center justify-center rounded-sm text-blue-900 hover:bg-steel-100';

  return (
    <div className="flex min-h-dvh flex-col pb-16 lg:pb-0">
      <a href="#contenu" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-white focus:p-3">Aller au contenu</a>
      <header className="relative z-30 border-b border-steel-200 bg-white">
        <div className="hidden bg-blue-900 text-xs text-blue-100 lg:block">
          <div className="container-rsa flex min-h-8 items-center justify-between gap-6">
            <div className="flex gap-6">{utility.map((u) => <span key={u}>{u}</span>)}</div>
            <div className="flex items-center gap-5">
              <Link href={'/suivi' as Route} className="text-white no-underline hover:underline">Suivre ma commande</Link>
              <Link href={(faq.length ? '/faq' : '/contact') as Route} className="text-white no-underline hover:underline">Aide</Link>
              {info.demo && <span className="rounded-sm bg-yellow-500 px-1.5 py-0.5 font-semibold text-blue-900">DÉMONSTRATION · DONNÉES FICTIVES</span>}
            </div>
          </div>
        </div>
        <div className="container-rsa flex items-center gap-2 py-2.5 lg:gap-5 lg:py-3">
          <MobileMenu categories={roots} />
          <Logo className="h-10 w-auto lg:h-12" />
          <SectionToggle className="hidden w-52 lg:flex" />
          <Suspense><SearchBox className="hidden flex-1 lg:flex" /></Suspense>
          <Link href="/vehicule" className="hidden min-h-11 items-center gap-2.5 rounded-sm border border-steel-200 px-3 text-steel-900 no-underline hover:border-blue-600 xl:flex">
            <Car size={20} strokeWidth={1.75} className="text-blue-600" aria-hidden="true" />
            <span className="flex flex-col leading-tight">
              <span className="text-[10px] font-semibold tracking-wider text-steel-500 uppercase">Mon véhicule</span>
              <span className="max-w-44 truncate text-sm font-semibold">{vehicle?.label ?? 'Choisir'}</span>
            </span>
          </Link>
          <div className="ml-auto flex items-center gap-1">
            <Link href={(user ? '/compte' : '/connexion') as Route} aria-label={user ? 'Mon compte' : 'Se connecter'} className={`${icon} hidden lg:flex`}><User size={22} strokeWidth={1.75} /></Link>
            <Link href={'/compte/favoris' as Route} aria-label="Favoris" className={`${icon} hidden lg:flex`}><Heart size={22} strokeWidth={1.75} /></Link>
            <Link href={'/panier' as Route} aria-label={`Panier, ${count} ${count > 1 ? 'articles' : 'article'}`}
              className="chamfer-sm relative ml-1 flex size-11 items-center justify-center bg-orange-500 text-blue-900 hover:bg-orange-600 hover:text-blue-900">
              <ShoppingCart size={22} strokeWidth={1.75} />
              {count > 0 && <span className="absolute -top-0 -right-0 flex min-w-5 items-center justify-center rounded-full bg-blue-900 px-1 text-[11px] font-bold text-white">{count > 99 ? '99+' : count}</span>}
            </Link>
          </div>
        </div>
        <div className="container-rsa flex flex-col gap-2.5 pb-3 lg:hidden">
          <Suspense><SearchBox /></Suspense>
          <SectionToggle />
        </div>
        <nav aria-label="Rayons" className="hidden border-t border-steel-100 lg:block">
          <ul className="container-rsa flex gap-5 overflow-x-auto text-sm font-semibold xl:gap-6">
            <li><Link href="/boutique" className="flex min-h-11 items-center gap-2 border-b-2 border-blue-600 whitespace-nowrap text-blue-600 no-underline"><Menu size={16} aria-hidden="true" />Toutes les catégories</Link></li>
            {roots.slice(0, 7).map((c) => (
              <li key={c.slug}><Link href={`/categories/${c.slug}` as Route} className="flex min-h-11 items-center whitespace-nowrap text-steel-900 no-underline hover:text-blue-600">{c.name}</Link></li>
            ))}
            <li><Link href="/boutique?promo=1" className="flex min-h-11 items-center text-orange-700 no-underline hover:text-orange-600">Promotions</Link></li>
          </ul>
        </nav>
      </header>
      <main id="contenu" className="flex-1">{children}</main>
      <Footer info={info} pages={pages} />
      <MobileTabBar />
      <NavigationProgress />
      <Toaster />
    </div>
  );
}
