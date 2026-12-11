import type { Metadata } from 'next';
import { Clock, Mail, MapPin, MessageCircle, Phone } from 'lucide-react';
import { getSessionUser } from '@/modules/identity/session';
import { getSetting } from '@/platform/settings';
import { Breadcrumbs } from '@/ui/display';
import { ActionForm, SubmitButton, TextArea, TextField } from '@/ui/form';
import { contactAction } from '../actions';
import { getShopInfo, whatsappHref } from '../context';
import { Honeypot } from '../_components/honeypot';
import { first, type SearchParams } from '../_components/listing-params';

export const metadata: Metadata = { title: 'Contact', description: 'Contactez Rapide Services Auto : boutique de pièces et garage toutes marques.' };

export default async function ContactPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const product = first((await searchParams).produit)?.slice(0, 200);
  const [info, user, mapUrl] = await Promise.all([getShopInfo(), getSessionUser(), getSetting('contact.map_url')]);
  const lines = [
    info.address && { icon: MapPin, label: 'Adresse', value: <span className="whitespace-pre-line">{info.address}</span> },
    info.hours && { icon: Clock, label: 'Horaires', value: <span className="whitespace-pre-line">{info.hours}</span> },
    info.phone && { icon: Phone, label: 'Téléphone', value: <a href={`tel:${info.phone.replace(/\s/g, '')}`}>{info.phone}</a> },
    info.email && { icon: Mail, label: 'E-mail', value: <a href={`mailto:${info.email}`}>{info.email}</a> },
  ].filter((l) => !!l);
  return (
    <div className="container-rsa flex flex-col gap-6 py-8">
      <Breadcrumbs items={[{ label: 'Accueil', href: '/' }, { label: 'Contact' }]} />
      <h1 className="font-display text-4xl font-bold text-blue-900 uppercase sm:text-5xl">Nous contacter</h1>
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
        <section aria-label="Formulaire de contact" className="relative rounded-sm border border-steel-200 bg-white p-5 sm:p-7">
          <ActionForm action={contactAction} resetOnSuccess>
            <Honeypot />
            {product && <input type="hidden" name="produit" value={product} />}
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Nom" name="name" autoComplete="name" defaultValue={user?.name} required />
              <TextField label="Téléphone" name="phone" type="tel" autoComplete="tel" defaultValue={user?.phone ?? undefined} hint="Pour vous répondre par SMS" />
            </div>
            <TextField label="E-mail" name="email" type="email" autoComplete="email" defaultValue={user && !user.email.endsWith('.invalid') ? user.email : undefined} hint="Téléphone ou e-mail obligatoire" />
            <TextField label="Sujet" name="subject" defaultValue={product ? 'Question sur un produit' : undefined} />
            <TextArea label="Message" name="message" rows={6} required />
            <SubmitButton className="self-start">Envoyer le message</SubmitButton>
          </ActionForm>
        </section>
        {(lines.length > 0 || info.whatsapp) && (
          <aside className="chamfer flex flex-col gap-5 bg-blue-900 p-6 text-white">
            <h2 className="font-display text-2xl font-bold uppercase">Rapide Services Auto</h2>
            <dl className="flex flex-col gap-4">
              {lines.map(({ icon: Icon, label, value }) => (
                <div key={label} className="flex gap-3">
                  <Icon size={20} strokeWidth={1.75} className="mt-0.5 flex-none text-yellow-500" aria-hidden="true" />
                  <div><dt className="text-xs tracking-wider text-blue-200 uppercase">{label}</dt><dd className="[&_a]:text-white">{value}</dd></div>
                </div>
              ))}
            </dl>
            {info.whatsapp && (
              <a href={whatsappHref(info.whatsapp, 'Bonjour, ')} target="_blank" rel="noopener noreferrer"
                className="flex min-h-12 items-center justify-center gap-2 rounded-sm bg-white font-semibold text-blue-900 no-underline hover:bg-blue-100">
                <MessageCircle size={18} aria-hidden="true" />Écrire sur WhatsApp
              </a>
            )}
            {mapUrl && <a href={mapUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-yellow-500 underline">Voir l’itinéraire</a>}
          </aside>
        )}
      </div>
    </div>
  );
}
