import type { Metadata } from 'next';
import { Camera } from 'lucide-react';
import { getSessionUser } from '@/modules/identity/session';
import { Breadcrumbs } from '@/ui/display';
import { ActionForm, SubmitButton, TextArea, TextField } from '@/ui/form';
import { partRequestAction } from '../actions';
import { getVehicle } from '../context';
import { Honeypot } from '../_components/honeypot';

export const metadata: Metadata = { title: 'Pièce introuvable', description: 'Envoyez une photo de la pièce ou sa référence : notre équipe la recherche pour vous.' };

export default async function PartRequestPage() {
  const [user, vehicle] = await Promise.all([getSessionUser(), getVehicle()]);
  return (
    <div className="container-rsa flex max-w-3xl flex-col gap-6 py-8">
      <Breadcrumbs items={[{ label: 'Accueil', href: '/' }, { label: 'Pièce introuvable' }]} />
      <div className="chamfer bg-yellow-500 p-6 text-blue-900 sm:p-8">
        <h1 className="font-display text-4xl font-bold uppercase">Vous ne trouvez pas votre pièce&nbsp;?</h1>
        <p className="mt-2">Prenez la pièce ou sa référence en photo et indiquez votre véhicule. Notre équipe la recherche et vous répond avec une proposition.</p>
      </div>
      <section aria-label="Demande de pièce" className="relative rounded-sm border border-steel-200 bg-white p-5 sm:p-7">
        <ActionForm action={partRequestAction} resetOnSuccess>
          <Honeypot />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Nom" name="name" autoComplete="name" defaultValue={user?.name} required />
            <TextField label="Téléphone" name="phone" type="tel" autoComplete="tel" defaultValue={user?.phone ?? undefined} required hint="Nous vous répondons par SMS ou par appel" />
          </div>
          <TextField label="E-mail" name="email" type="email" autoComplete="email" defaultValue={user && !user.email.endsWith('.invalid') ? user.email : undefined} />
          <TextField label="Véhicule" name="vehicle" defaultValue={vehicle?.label} placeholder="Marque, modèle, année, motorisation" required hint="Le numéro de châssis (VIN) nous aide aussi, s’il est connu." />
          <TextField label="Référence de la pièce" name="reference" placeholder="Référence OEM ou gravée sur la pièce" />
          <TextArea label="Description" name="message" rows={4} required placeholder="Quelle pièce cherchez-vous ? Avant/arrière, côté, symptôme…" />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="photos" className="text-sm font-semibold">Photos (5 maximum)</label>
            <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-2 rounded-sm border-2 border-dashed border-steel-300 bg-steel-50 p-4 text-center text-sm text-steel-700 hover:border-blue-600">
              <Camera size={24} className="text-blue-600" aria-hidden="true" />
              Prendre ou choisir des photos de la pièce et de sa référence
              <input id="photos" name="photos" type="file" accept="image/jpeg,image/png,image/webp,image/heic" multiple className="max-w-full text-sm" />
            </label>
            <span className="text-sm text-steel-500">JPEG, PNG ou WebP, 10 Mo maximum par photo.</span>
          </div>
          <SubmitButton className="self-start" pendingLabel="Envoi des photos…">Envoyer ma demande</SubmitButton>
        </ActionForm>
      </section>
    </div>
  );
}
