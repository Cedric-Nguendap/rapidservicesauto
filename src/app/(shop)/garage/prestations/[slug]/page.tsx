import type { Metadata, Route } from 'next';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import { CalendarCheck, ClipboardCheck, Clock } from 'lucide-react';
import { formatDuration, getBookingRules, getPublicService } from '@/modules/garage';
import { priceLabel } from '@/app/_shared/garage';
import { getVatRateBps } from '@/platform/settings';
import { ButtonLink } from '@/ui/button';
import { Breadcrumbs } from '@/ui/display';

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const service = await getPublicService((await params).slug);
  if (!service) return {};
  return { title: `${service.name} · Garage`, description: service.shortDescription ?? undefined, openGraph: service.imageUrl ? { images: [service.imageUrl] } : undefined };
}

export default async function ServicePage({ params }: Props) {
  const service = await getPublicService((await params).slug);
  if (!service) notFound();
  const vat = await getVatRateBps();
  const rules = await getBookingRules();
  const bookable = service.bookableOnline && rules.enabled && !rules.missing.length;
  const paragraphs = (service.description ?? '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return (
    <article className="container-rsa flex flex-col gap-8 py-8">
      <Breadcrumbs items={[{ label: 'Accueil', href: '/' }, { label: 'Garage', href: '/garage' }, { label: service.name }]} />
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex flex-col gap-5">
          <h1 className="font-display text-4xl leading-tight font-bold text-blue-900 uppercase sm:text-5xl">{service.name}</h1>
          {service.shortDescription && <p className="text-lg text-steel-700">{service.shortDescription}</p>}
          {service.imageUrl && (
            <div className="relative aspect-[16/9] overflow-hidden rounded-sm bg-steel-100">
              <Image src={service.imageUrl} alt="" fill priority sizes="(min-width: 1024px) 60vw, 100vw" className="object-cover" />
            </div>
          )}
          {paragraphs.map((p, i) => <p key={i} className="whitespace-pre-line">{p}</p>)}
        </div>
        <aside className="flex flex-col gap-4 self-start rounded-sm border border-steel-200 bg-white p-6 lg:sticky lg:top-6">
          <p className="font-mono text-2xl font-bold text-blue-900">{priceLabel(service, vat)}</p>
          {formatDuration(service.durationMinutes) && (
            <p className="inline-flex items-center gap-2 text-steel-700"><Clock size={18} strokeWidth={1.75} aria-hidden="true" />Durée indicative : {formatDuration(service.durationMinutes)}</p>
          )}
          {service.conditions && <p className="border-t border-steel-100 pt-3 text-sm text-steel-700">{service.conditions}</p>}
          {service.pricingType === 'indicative' && <p className="text-sm text-steel-500">Le prix définitif figure sur le devis, établi après examen du véhicule.</p>}
          <div className="flex flex-col gap-2 pt-2">
            {bookable && <ButtonLink href={`/garage/rendez-vous?prestation=${service.slug}` as Route}><CalendarCheck size={18} strokeWidth={1.75} aria-hidden="true" />Prendre rendez-vous</ButtonLink>}
            <ButtonLink href={`/garage/devis?prestation=${service.slug}` as Route} variant={bookable ? 'outline' : 'primary'}><ClipboardCheck size={18} strokeWidth={1.75} aria-hidden="true" />Demander un devis</ButtonLink>
          </div>
        </aside>
      </div>
    </article>
  );
}
