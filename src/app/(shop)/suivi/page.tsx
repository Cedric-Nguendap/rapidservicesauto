import type { Metadata } from 'next';
import { PackageSearch } from 'lucide-react';
import { ActionForm, SubmitButton, TextField } from '@/ui/form';
import { trackOrderAction } from '../commande/actions';

export const metadata: Metadata = { title: 'Suivre ma commande', description: 'Suivez votre commande avec son numéro et votre téléphone.' };

export default function TrackPage() {
  return (
    <div className="container-rsa flex max-w-xl flex-col gap-6 py-10">
      <PackageSearch size={40} strokeWidth={1.75} className="text-blue-600" aria-hidden="true" />
      <h1 className="font-display text-4xl font-bold text-blue-900 uppercase">Suivre ma commande</h1>
      <p className="text-steel-700">Indiquez le numéro reçu par SMS ou e-mail (CMD-…) et le téléphone donné lors de la commande.</p>
      <div className="rounded-sm border border-steel-200 bg-white p-5 sm:p-7">
        <ActionForm action={trackOrderAction} success="none">
          <TextField label="Numéro de commande" name="number" placeholder="CMD-2026-000123" autoCapitalize="characters" required />
          <TextField label="Téléphone" name="phone" type="tel" autoComplete="tel" required />
          <SubmitButton className="self-start">Voir ma commande</SubmitButton>
        </ActionForm>
      </div>
    </div>
  );
}
