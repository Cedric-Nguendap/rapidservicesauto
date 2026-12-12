import type { Metadata } from 'next';
import { Camera } from 'lucide-react';
import { listPublicServices } from '@/modules/garage';
import { getSessionUser } from '@/modules/identity/session';
import { Breadcrumbs } from '@/ui/display';
import { ActionForm, SelectField, SubmitButton, TextArea, TextField } from '@/ui/form';
import { Honeypot } from '../../_components/honeypot';
import { getVehicle } from '../../context';
import { workshopQuoteRequestAction } from '../actions';

export const metadata: Metadata = {
  title: 'Demander un devis atelier',
  description: 'Décrivez votre besoin et votre véhicule : le garage vous adresse un devis détaillé, à accepter en ligne.',
};

export default async function WorkshopQuoteRequestPage({ searchParams }: { searchParams: Promise<{ prestation?: string }> }) {
  const [user, vehicle, services, { prestation }] = await Promise.all([getSessionUser(), getVehicle(), listPublicServices(), searchParams]);
  const selected = services.find((s) => s.slug === prestation)?.slug ?? '';
  return (
    <div className="container-rsa flex max-w-3xl flex-col gap-6 py-8">
      <Breadcrumbs items={[{ label: 'Accueil', href: '/' }, { label: 'Garage', href: '/garage' }, { label: 'Demander un devis' }]} />
      <div className="chamfer bg-blue-900 p-6 text-white sm:p-8">
        <h1 className="font-display text-4xl font-bold uppercase">Demander un devis</h1>
        <p className="mt-2 text-steel-200">
          Décrivez le problème ou l’entretien souhaité. Le garage vous envoie un devis détaillé (main-d’œuvre et pièces)
          par SMS ou e-mail, que vous acceptez ou refusez en ligne. Aucuns travaux sans votre accord.
        </p>
      </div>
      <section aria-label="Demande de devis" className="relative rounded-sm border border-steel-200 bg-white p-5 sm:p-7">
        <ActionForm action={workshopQuoteRequestAction} resetOnSuccess>
          <Honeypot />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Nom" name="name" autoComplete="name" defaultValue={user?.name} required />
            <TextField label="Téléphone" name="phone" type="tel" autoComplete="tel" defaultValue={user?.phone ?? undefined} required hint="Pour recevoir le devis par SMS" />
          </div>
          <TextField label="E-mail" name="email" type="email" autoComplete="email" defaultValue={user && !user.email.endsWith('.invalid') ? user.email : undefined} />
          <TextField label="Véhicule" name="vehicle" defaultValue={vehicle?.label} placeholder="Marque, modèle, année, kilométrage" required />
          {services.length > 0 && (
            <SelectField label="Prestation concernée" name="prestation" defaultValue={selected} placeholder="Autre ou je ne sais pas"
              options={services.map((s) => ({ value: s.slug, label: s.name }))} />
          )}
          <TextArea label="Votre besoin" name="message" rows={5} required placeholder="Symptômes, bruits, voyants allumés, entretien souhaité…" />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="photos" className="text-sm font-semibold">Photos (facultatif, 5 maximum)</label>
            <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-2 rounded-sm border-2 border-dashed border-steel-300 bg-steel-50 p-4 text-center text-sm text-steel-700 hover:border-blue-600">
              <Camera size={24} strokeWidth={1.75} className="text-blue-600" aria-hidden="true" />
              Photo du dommage, du voyant ou du compteur
              <input id="photos" name="photos" type="file" accept="image/jpeg,image/png,image/webp,image/heic" multiple className="max-w-full text-sm" />
            </label>
            <span className="text-sm text-steel-500">JPEG, PNG ou WebP, 10 Mo maximum par photo.</span>
          </div>
          <SubmitButton className="self-start" pendingLabel="Envoi…">Envoyer ma demande</SubmitButton>
        </ActionForm>
      </section>
    </div>
  );
}
