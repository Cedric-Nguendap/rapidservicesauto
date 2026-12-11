import Link from 'next/link';
import type { Route } from 'next';
import { ArrowRight, Camera, Car, Check, Disc3, MessageCircle, ShieldCheck, Smartphone, Store, Wrench } from 'lucide-react';
import Image from 'next/image';
import { getCategoryTree } from '@/modules/catalog';
import { getActiveBanners, listArticles } from '@/modules/content';
import { searchCatalog } from '@/modules/storefront';
import { ButtonLink } from '@/ui/button';
import { PartIcon } from '@/ui/part-icon';
import { getSelectorData, getShopInfo, getVehicle, whatsappHref } from './context';
import { NO_FILTERS } from './_components/listing-params';
import { ArticleCard } from './_components/article-card';
import { ProductCard } from './_components/product-card';
import { VehicleSelector } from './_components/vehicle-selector';

export default async function HomePage() {
  const [vehicle, tree, info, bannerList, articles] = await Promise.all([getVehicle(), getCategoryTree(), getShopInfo(), getActiveBanners(), listArticles({ pageSize: 3 })]);
  const [selector, picks] = await Promise.all([
    getSelectorData(vehicle),
    searchCatalog({ vehicle, filters: NO_FILTERS, sort: vehicle ? 'pertinence' : 'nouveautes', page: 1, pageSize: 4, featured: !vehicle }),
  ]);
  const selection = picks.total || vehicle ? picks : await searchCatalog({ vehicle: null, filters: NO_FILTERS, sort: 'nouveautes', page: 1, pageSize: 4 });
  const payments = info.payment
    ? [info.payment.mobileMoneyOnline && 'Paiement Mobile Money', (info.payment.cashAtCounter || info.payment.cashOnDelivery) && `Paiement ${[info.payment.cashAtCounter && 'à la caisse', info.payment.cashOnDelivery && 'à la livraison'].filter(Boolean).join(' ou ')}`].filter((v): v is string => !!v)
    : [];

  return (
    <>
      <section className="blueprint relative overflow-hidden text-white">
        <div aria-hidden="true" className="absolute -right-20 bottom-28 h-8 w-[min(820px,85vw)] -rotate-12 bg-orange-500" />
        <div aria-hidden="true" className="absolute -right-20 bottom-14 h-2.5 w-[min(560px,60vw)] -rotate-12 bg-yellow-500" />
        <div className="container-rsa relative grid items-center gap-8 py-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,560px)] lg:py-16">
          <div className="flex flex-col gap-5">
            <p className="font-mono text-xs tracking-[0.12em] text-yellow-500 sm:text-sm">PIÈCES DÉTACHÉES · ENTRETIEN · RÉPARATION</p>
            <h1 className="font-display text-5xl leading-[0.95] font-bold uppercase sm:text-6xl xl:text-7xl">
              Votre véhicule,<br /><span className="text-orange-500">notre priorité&nbsp;!</span>
            </h1>
            <p className="max-w-xl text-lg text-blue-100">
              Commandez la bonne pièce, retirez-la au garage ou faites-vous livrer. Et si vous préférez, nos mécaniciens la posent pour vous.
            </p>
            {payments.length > 0 && (
              <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
                {payments.map((p) => <li key={p} className="flex items-center gap-2"><Check size={16} className="text-yellow-500" aria-hidden="true" />{p}</li>)}
              </ul>
            )}
          </div>
          <div className="chamfer bg-white p-5 text-steel-900 shadow-lg sm:p-7">
            <div className="mb-5 flex items-center gap-3">
              <span className="flex size-11 flex-none items-center justify-center rounded-sm bg-blue-50 text-blue-600"><Car size={22} strokeWidth={1.75} aria-hidden="true" /></span>
              <div>
                <h2 className="font-display text-xl leading-tight font-bold uppercase sm:text-2xl">Trouver les pièces de mon véhicule</h2>
                <p className="text-sm text-steel-500">Seules les pièces compatibles s’affichent ensuite</p>
              </div>
            </div>
            <VehicleSelector makes={selector.makes} initial={selector.initial} suite="/boutique" />
            <div className="mt-4 flex flex-wrap justify-between gap-2 text-sm">
              <Link href="/boutique" className="underline">Rechercher par référence OEM</Link>
              <Link href={'/demande-piece' as Route} className="underline">Je ne trouve pas ma pièce</Link>
            </div>
          </div>
        </div>
      </section>

      <section aria-label="Nos engagements" className="border-b border-steel-200 bg-steel-50">
        <ul className="container-rsa grid grid-cols-2 gap-4 py-5 lg:grid-cols-4">
          {[
            [Smartphone, 'Paiement Mobile Money', 'Validé sur votre téléphone'],
            [Store, 'Retrait au garage', 'Ou livraison selon votre zone'],
            [ShieldCheck, 'Compatibilité indiquée', 'Vérifiée ou à confirmer, sans ambiguïté'],
            [Wrench, 'Atelier toutes marques', 'Pose, entretien, diagnostic'],
          ].map(([Icon, title, text]) => {
            const I = Icon as typeof Store;
            return (
              <li key={title as string} className="flex items-start gap-3">
                <I size={24} strokeWidth={1.75} className="mt-0.5 flex-none text-blue-600" aria-hidden="true" />
                <span className="flex flex-col"><strong className="text-sm">{title as string}</strong><span className="text-xs text-steel-500">{text as string}</span></span>
              </li>
            );
          })}
        </ul>
      </section>

      <div className="container-rsa flex flex-col gap-14 py-12 lg:gap-16 lg:py-16">
        {bannerList.length > 0 && (
          <section aria-label="À la une" className="grid gap-4 md:grid-cols-[repeat(auto-fit,minmax(280px,1fr))]">
            {bannerList.map((b) => (
              <div key={b.id} className="chamfer relative flex min-h-40 flex-col justify-end gap-2 overflow-hidden bg-orange-500 p-6 text-blue-900">
                {b.imageUrl && <Image src={b.imageUrl} alt="" fill sizes="(min-width: 768px) 50vw, 100vw" className="object-cover opacity-25" />}
                <p className="relative font-display text-2xl font-bold uppercase">{b.title}</p>
                {b.text && <p className="relative max-w-xl">{b.text}</p>}
                {b.href && b.ctaLabel && <ButtonLink href={b.href} variant="dark" size="sm" className="relative self-start">{b.ctaLabel}</ButtonLink>}
              </div>
            ))}
          </section>
        )}
        <section aria-label="Nos deux univers" className="grid gap-4 md:grid-cols-2">
          {[
            { href: '/boutique', kicker: 'BOUTIQUE EN LIGNE', title: 'Pièces et accessoires', text: 'Freinage, filtration, huiles, batteries, pneus : recherchez par véhicule ou par référence.', cta: 'Explorer le catalogue', bg: 'bg-blue-600', Icon: Disc3 },
            { href: '/garage', kicker: 'SERVICES DU GARAGE', title: 'Entretien et réparation', text: 'Réservez un créneau, recevez votre devis en ligne et suivez l’avancement de l’intervention.', cta: 'Prendre rendez-vous', bg: 'bg-blue-900', Icon: Wrench },
          ].map(({ href, kicker, title, text, cta, bg, Icon }) => (
            <Link key={href} href={href as Route} className={`chamfer group relative flex min-h-64 flex-col justify-between overflow-hidden p-7 text-white no-underline hover:text-white sm:p-9 ${bg}`}>
              <Icon aria-hidden="true" size={180} strokeWidth={0.75} className="absolute -right-6 -bottom-6 text-white/15 transition-transform duration-300 group-hover:-rotate-12" />
              <span className="font-mono text-xs tracking-[0.12em] text-yellow-500">{kicker}</span>
              <span className="relative flex flex-col gap-2">
                <span className="font-display text-3xl font-bold uppercase sm:text-4xl">{title}</span>
                <span className="max-w-md text-blue-100">{text}</span>
              </span>
              <span className="relative flex items-center gap-2 font-display font-bold text-orange-500 uppercase">{cta}<ArrowRight size={18} aria-hidden="true" /></span>
            </Link>
          ))}
        </section>

        {tree.length > 0 && (
          <section aria-labelledby="rayons">
            <div className="mb-5 flex items-end justify-between gap-4">
              <h2 id="rayons" className="font-display text-3xl font-bold uppercase">Rayons</h2>
              <Link href="/boutique" className="text-sm underline">Toutes les catégories</Link>
            </div>
            <ul className="grid grid-cols-4 gap-2 sm:gap-3 lg:grid-cols-8">
              {tree.slice(0, 8).map((c) => (
                <li key={c.id}>
                  <Link href={`/categories/${c.slug}` as Route} className="flex h-full flex-col items-center gap-2 rounded-sm border border-steel-200 bg-white px-1 py-4 text-center text-xs font-semibold text-steel-900 no-underline hover:border-blue-600 hover:shadow-md sm:text-sm">
                    <PartIcon name={c.icon} size={30} />{c.name}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        {selection.cards.length > 0 && (
          <section aria-labelledby="selection">
            <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 id="selection" className="font-display text-3xl font-bold uppercase">{vehicle ? `Pour votre ${vehicle.label}` : 'Sélection du moment'}</h2>
                <p className="text-sm text-steel-500">
                  {vehicle ? <>Sélection d’après votre véhicule · <Link href="/vehicule?suite=/" className="underline">changer de véhicule</Link></> : 'Nos pièces mises en avant'}
                </p>
              </div>
              <Link href="/boutique" className="text-sm underline">{vehicle ? `Voir les ${picks.total} pièces compatibles` : 'Tout le catalogue'}</Link>
            </div>
            <ul className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
              {selection.cards.map((p) => <li key={p.id} className="flex [&>article]:flex-1"><ProductCard product={p} /></li>)}
            </ul>
          </section>
        )}
      </div>

      <section className="bg-steel-100" aria-labelledby="atelier">
        <div className="container-rsa grid gap-8 py-12 lg:grid-cols-2 lg:py-16">
          <div className="flex flex-col gap-4">
            <p className="font-mono text-xs tracking-[0.12em] text-blue-600">L’ATELIER RSA</p>
            <h2 id="atelier" className="font-display text-4xl font-bold uppercase">Réparation toutes marques</h2>
            <p className="text-lg text-steel-700">
              Choisissez une prestation, un créneau, et décrivez le problème. Le garage confirme votre rendez-vous et vous envoie un devis à valider en ligne avant toute intervention.
            </p>
            <div className="flex flex-wrap gap-3">
              <ButtonLink href="/garage/rendez-vous">Prendre rendez-vous</ButtonLink>
              <ButtonLink href="/garage/devis" variant="outline">Demander un devis</ButtonLink>
            </div>
          </div>
          <ul className="grid gap-3 sm:grid-cols-2">
            {[
              ['Rendez-vous en ligne', 'Choisissez la prestation et le créneau qui vous conviennent.'],
              ['Devis à valider', 'Aucune intervention sans votre accord sur le devis.'],
              ['Suivi de l’intervention', 'Chaque étape vous est notifiée jusqu’à la restitution.'],
              ['Pièces de la boutique', 'Les pièces achetées en ligne peuvent être posées à l’atelier.'],
            ].map(([title, text]) => (
              <li key={title} className="rounded-sm bg-white p-5 shadow-sm">
                <Wrench size={20} strokeWidth={1.75} className="text-blue-600" aria-hidden="true" />
                <p className="mt-2 font-display text-lg font-bold">{title}</p>
                <p className="text-sm text-steel-700">{text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <div className="container-rsa flex flex-col gap-14 py-12 lg:py-16">
        <section className="chamfer bg-yellow-500 p-7 text-blue-900 sm:p-10" aria-labelledby="introuvable">
          <h2 id="introuvable" className="font-display text-3xl font-bold uppercase sm:text-4xl">Vous ne trouvez pas votre pièce&nbsp;?</h2>
          <p className="mt-2 max-w-2xl">Envoyez-nous une photo de la pièce ou de sa référence avec les informations de votre véhicule. Notre équipe vous répond avec une proposition.</p>
          <div className="mt-5 flex flex-col gap-3 sm:flex-row">
            <ButtonLink href="/demande-piece" variant="dark"><Camera size={18} aria-hidden="true" />Envoyer une demande</ButtonLink>
            {info.whatsapp && (
              <ButtonLink href={whatsappHref(info.whatsapp, 'Bonjour, je cherche une pièce pour mon véhicule.')} variant="white" target="_blank" rel="noopener noreferrer"
                className="font-sans normal-case">
                <MessageCircle size={18} aria-hidden="true" />Écrire sur WhatsApp
              </ButtonLink>
            )}
          </div>
        </section>

        <section aria-labelledby="etapes">
          <h2 id="etapes" className="font-display text-3xl font-bold uppercase">Commander en trois étapes</h2>
          <ol className="mt-6 grid gap-6 border-t-3 border-blue-900 pt-6 md:grid-cols-3">
            {[
              ['Choisissez la pièce', 'Par véhicule, par catégorie ou par référence. La compatibilité est indiquée sur chaque fiche.'],
              ['Payez comme vous voulez', info.paymentLabels.length ? `${info.paymentLabels.join(', ').replace(/^./, (c) => c.toUpperCase())}.` : 'Les moyens de paiement disponibles sont indiqués à la commande.'],
              ['Retirez ou recevez', 'Au comptoir avec votre code de retrait, ou livré dans votre zone. Suivi par SMS.'],
            ].map(([title, text], i) => (
              <li key={title} className="flex gap-4">
                <span className="font-display text-5xl leading-none font-bold text-blue-600">{i + 1}</span>
                <span><strong className="block text-lg">{title}</strong><span className="text-steel-700">{text}</span></span>
              </li>
            ))}
          </ol>
        </section>

        {articles.rows.length > 0 && (
          <section aria-labelledby="conseils">
            <div className="mb-5 flex items-end justify-between gap-4">
              <h2 id="conseils" className="font-display text-3xl font-bold uppercase">Conseils d’atelier</h2>
              <Link href="/conseils" className="text-sm underline">Tous les articles</Link>
            </div>
            <ul className="grid gap-5 md:grid-cols-3">{articles.rows.map((a) => <li key={a.id}><ArticleCard article={a} /></li>)}</ul>
          </section>
        )}
      </div>
    </>
  );
}
