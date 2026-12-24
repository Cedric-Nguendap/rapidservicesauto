import type { Metadata, Route } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { CalendarCheck, ClipboardCheck, Clock, Wrench } from 'lucide-react';
import { formatDuration, getBookingRules, getOpeningHours, listPublicServices } from '@/modules/garage';
import { priceLabel } from '@/app/_shared/garage';
import { getVatRateBps } from '@/platform/settings';
import { ButtonLink } from '@/ui/button';
import { Breadcrumbs, EmptyState } from '@/ui/display';
import { OpeningHours } from './hours';

export const metadata: Metadata = {
  title: 'Garage : entretien et réparation',
  description: 'Prestations de l’atelier Rapide Services Auto : entretien, diagnostic, freinage, pneus. Réservez un créneau ou demandez un devis.',
};

export default async function GaragePage() {
  const services = await listPublicServices();
  const vat = await getVatRateBps();
  const hours = await getOpeningHours();
  const rules = await getBookingRules();
  const booking = rules.enabled && !rules.missing.length && services.some((s) => s.bookableOnline);
  return (
    <>
      <section className="bg-blue-900 text-white">
        <div className="container-rsa flex flex-col gap-4 py-10 lg:py-14">
          <Breadcrumbs items={[{ label: 'Accueil', href: '/' }, { label: 'Garage' }]} />
          <p className="font-mono text-xs tracking-[0.12em] text-yellow-500">L’ATELIER RSA</p>
          <h1 className="font-display text-4xl font-bold uppercase sm:text-5xl">Entretien et réparation toutes marques</h1>
          <p className="max-w-2xl text-lg text-blue-100">
            Choisissez une prestation, un créneau, et décrivez le problème. Le garage confirme votre rendez-vous et vous envoie un devis à valider avant toute intervention.
          </p>
          <div className="flex flex-wrap gap-3">
            {booking && <ButtonLink href="/garage/rendez-vous"><CalendarCheck size={18} strokeWidth={1.75} aria-hidden="true" />Prendre rendez-vous</ButtonLink>}
            <ButtonLink href="/garage/devis" variant="white"><ClipboardCheck size={18} strokeWidth={1.75} aria-hidden="true" />Demander un devis</ButtonLink>
          </div>
        </div>
      </section>

      <div className="container-rsa grid gap-10 py-10 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section aria-labelledby="prestations">
          <h2 id="prestations" className="font-display text-3xl font-bold uppercase">Nos prestations</h2>
          {!services.length ? (
            <EmptyState title="Prestations bientôt en ligne" icon={Wrench}>Contactez le garage ou demandez un devis pour votre besoin.</EmptyState>
          ) : (
            <ul className="mt-6 grid gap-4 sm:grid-cols-2">
              {services.map((s) => (
                <li key={s.id} className="flex">
                  <article className="relative flex flex-1 flex-col overflow-hidden rounded-sm border border-steel-200 bg-white hover:border-blue-600">
                    <div className="relative aspect-[16/9] bg-steel-100">
                      {s.imageUrl
                        ? <Image src={s.imageUrl} alt="" fill sizes="(min-width: 640px) 50vw, 100vw" className="object-cover" />
                        : <Wrench size={40} strokeWidth={1.75} className="absolute inset-0 m-auto text-steel-300" aria-hidden="true" />}
                    </div>
                    <div className="flex flex-1 flex-col gap-2 p-5">
                      <h3 className="font-display text-xl font-bold">
                        <Link href={`/garage/prestations/${s.slug}` as Route} className="text-blue-900 no-underline after:absolute after:inset-0 hover:underline">{s.name}</Link>
                      </h3>
                      {s.shortDescription && <p className="text-sm text-steel-700">{s.shortDescription}</p>}
                      <p className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 pt-2 text-sm">
                        <span className="font-mono font-bold text-blue-900">{priceLabel(s, vat)}</span>
                        {formatDuration(s.durationMinutes) && <span className="inline-flex items-center gap-1 text-steel-500"><Clock size={16} strokeWidth={1.75} aria-hidden="true" />{formatDuration(s.durationMinutes)}</span>}
                      </p>
                    </div>
                  </article>
                </li>
              ))}
            </ul>
          )}
        </section>
        <aside className="flex flex-col gap-6">
          {hours.length > 0 && (
            <section aria-labelledby="horaires" className="rounded-sm border border-steel-200 bg-white p-5">
              <h2 id="horaires" className="mb-3 font-display text-xl font-bold uppercase">Horaires de l’atelier</h2>
              <OpeningHours hours={hours} />
            </section>
          )}
          <section className="chamfer flex flex-col gap-2 bg-yellow-500 p-5 text-blue-900">
            <p className="font-display text-xl font-bold uppercase">Aucune intervention sans votre accord</p>
            <p className="text-sm">Le devis vous est envoyé avant les travaux. Vous le validez en ligne ou au comptoir.</p>
          </section>
        </aside>
      </div>
    </>
  );
}
