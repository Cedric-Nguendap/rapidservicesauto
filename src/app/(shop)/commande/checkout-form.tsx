'use client';

import { useState } from 'react';
import { Bike, Store } from 'lucide-react';
import Link from 'next/link';
import { ActionForm, CheckboxField, SubmitButton, TextArea, TextField } from '@/ui/form';
import { cn } from '@/ui/cn';
import { vatOn, vatRateLabel } from '@/platform/money/tax';
import { placeOrderAction } from './actions';

type Mode = 'pickup' | 'delivery';
interface Zone { id: string; name: string; description: string | null; areas: string | null; fee: string | null; freeAbove: string | null }
interface Address { id: string; label: string | null; recipientName: string; phone: string; city: string; district: string | null; landmark: string | null; street: string | null; additionalInfo: string | null; deliveryZoneId: string | null }

const fmt = (v: string | bigint) => `${BigInt(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')}\u00a0FCFA`;
const card = 'flex cursor-pointer gap-3 rounded-sm border border-steel-300 bg-white p-4 has-[:checked]:border-blue-600 has-[:checked]:bg-blue-50 has-[:checked]:shadow-[inset_0_0_0_1px_var(--color-blue-600)] has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60';

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4 rounded-sm border border-steel-200 bg-white p-5 sm:p-6" aria-labelledby={`etape-${n}`}>
      <h2 id={`etape-${n}`} className="flex items-center gap-3 font-display text-2xl font-bold uppercase">
        <span className="chamfer-sm flex size-8 items-center justify-center bg-blue-900 text-base text-white">{n}</span>{title}
      </h2>
      {children}
    </section>
  );
}

export function CheckoutForm({ modes, zones, methodLabels, subtotal, discount, vatRateBps, couponCode, freeShipping, contact, addresses, loggedIn, pickupInfo, holdHours, credit = null, summary }: {
  /** TVA ajoutée aux montants HT (null : TVA désactivée). Aperçu : le serveur recalcule à la validation. */
  vatRateBps: number | null;
  /** Paiement différé accordé au client connecté : solde disponible (null = sans plafond) et délai. */
  credit?: { available: string | null; termsDays: number } | null;
  modes: Record<Mode, string[]>; zones: Zone[]; methodLabels: Record<string, string>; subtotal: string; discount: string; couponCode: string | null; freeShipping: boolean;
  contact: { name: string; phone: string; email: string }; addresses: Address[]; loggedIn: boolean; pickupInfo: { address: string | null; hours: string | null };
  holdHours: number | null; summary: React.ReactNode;
}) {
  const available = (['pickup', 'delivery'] as Mode[]).filter((m) => modes[m].length);
  const [mode, setMode] = useState<Mode>(available[0]!);
  const preferred = addresses[0] ?? null;
  const [address, setAddress] = useState<Address | null>(preferred);
  const [zoneId, setZoneId] = useState(preferred?.deliveryZoneId ?? '');
  const zone = zones.find((z) => z.id === zoneId);
  const fee = mode === 'delivery' ? (zone?.fee ?? null) : '0';
  const base = BigInt(subtotal) - BigInt(discount) + BigInt(fee ?? '0');
  const tax = vatOn(base, vatRateBps);
  const total = base + tax;

  return (
    <ActionForm action={placeOrderAction} success="none" className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="flex min-w-0 flex-col gap-5">
        <Step n={1} title="Vos coordonnées">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Nom et prénom" name="contactName" autoComplete="name" defaultValue={contact.name} required />
            <TextField label="Téléphone" name="contactPhone" type="tel" autoComplete="tel" defaultValue={contact.phone} required hint="Pour le suivi et le code de retrait (SMS)." />
            <TextField label="E-mail (facultatif)" name="contactEmail" type="email" autoComplete="email" defaultValue={contact.email} className="sm:col-span-2" />
          </div>
          {!loggedIn && <p className="text-sm text-steel-700">Déjà client ? <Link href="/connexion?suite=/commande">Connectez-vous</Link> pour retrouver vos adresses et l’historique de vos commandes.</p>}
        </Step>

        <Step n={2} title="Réception">
          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className="sr-only">Mode de réception</legend>
            {available.map((m) => (
              <label key={m} className={card}>
                <input type="radio" name="fulfillmentMethod" value={m} checked={mode === m} onChange={() => setMode(m)} className="mt-1 size-5 accent-blue-600" />
                {m === 'pickup' ? <Store size={24} strokeWidth={1.75} className="flex-none text-blue-600" aria-hidden="true" /> : <Bike size={24} strokeWidth={1.75} className="flex-none text-blue-600" aria-hidden="true" />}
                <span className="flex flex-col">
                  <span className="font-semibold">{m === 'pickup' ? 'Retrait au garage' : 'Livraison'}</span>
                  <span className="text-sm text-steel-700">{m === 'pickup' ? 'Gratuit · code de retrait envoyé quand c’est prêt' : 'Selon votre zone · code à donner au livreur'}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {mode === 'pickup' && (pickupInfo.address || pickupInfo.hours) && (
            <p className="rounded-sm bg-steel-50 p-4 text-sm text-steel-700">
              {pickupInfo.address && <><strong>Adresse :</strong> {pickupInfo.address}<br /></>}
              {pickupInfo.hours && <><strong>Horaires :</strong> {pickupInfo.hours}</>}
            </p>
          )}
          {mode === 'delivery' && (
            <div className="flex flex-col gap-4">
              {addresses.length > 0 && (
                <div className="flex min-w-0 flex-col gap-1.5">
                  <label htmlFor="saved-address" className="text-sm font-semibold">Adresse enregistrée</label>
                  <select id="saved-address" value={address?.id ?? ''} className="min-h-12 rounded-sm border border-steel-300 bg-white px-3"
                    onChange={(e) => { const a = addresses.find((x) => x.id === e.target.value) ?? null; setAddress(a); if (a?.deliveryZoneId) setZoneId(a.deliveryZoneId); }}>
                    {addresses.map((a) => <option key={a.id} value={a.id}>{a.label ?? a.recipientName} — {[a.district, a.city].filter(Boolean).join(', ')}</option>)}
                    <option value="">Nouvelle adresse</option>
                  </select>
                </div>
              )}
              <div className="flex min-w-0 flex-col gap-1.5">
                <label htmlFor="zoneId" className="text-sm font-semibold">Zone de livraison <span className="text-danger-600">*</span></label>
                <select id="zoneId" name="zoneId" value={zoneId} onChange={(e) => setZoneId(e.target.value)} className="min-h-12 rounded-sm border border-steel-300 bg-white px-3" required>
                  <option value="">Choisir…</option>
                  {zones.map((z) => <option key={z.id} value={z.id} disabled={z.fee === null}>{z.name} — {z.fee === null ? 'non desservie pour cette commande' : z.fee === '0' ? 'offerte' : fmt(z.fee)}</option>)}
                </select>
                {zone?.areas && <p className="text-sm text-steel-500">Quartiers : {zone.areas}</p>}
                {zone?.freeAbove && zone.fee !== '0' && <p className="text-sm text-success-700">Livraison offerte dès {fmt(zone.freeAbove)} d’achat.</p>}
              </div>
              <div key={address?.id ?? 'nouvelle'} className="grid gap-4 sm:grid-cols-2">
                <TextField label="Destinataire" name="recipientName" defaultValue={address?.recipientName ?? ''} hint="Vide = vous-même" />
                <TextField label="Téléphone du destinataire" name="phone" type="tel" defaultValue={address?.phone ?? ''} hint="Vide = votre téléphone" />
                <TextField label="Ville" name="city" defaultValue={address?.city ?? 'Libreville'} required />
                <TextField label="Quartier" name="district" defaultValue={address?.district ?? ''} />
                <TextField label="Repère" name="landmark" defaultValue={address?.landmark ?? ''} placeholder="Ex. face à la pharmacie, portail bleu" className="sm:col-span-2" hint="Quartier, repère ou rue : au moins un des trois." />
                <TextField label="Rue" name="street" defaultValue={address?.street ?? ''} />
                <TextField label="Indications pour le livreur" name="additionalInfo" defaultValue={address?.additionalInfo ?? ''} />
                {loggedIn && !address && <CheckboxField label="Enregistrer cette adresse dans mon compte" name="saveAddress" className="sm:col-span-2" />}
              </div>
            </div>
          )}
        </Step>

        <Step n={3} title="Paiement">
          <fieldset className="flex flex-col gap-3">
            <legend className="sr-only">Moyen de paiement</legend>
            {modes[mode].map((m, i) => (
              <label key={`${mode}-${m}`} className={card}>
                <input type="radio" name="paymentMethod" value={m} defaultChecked={i === 0} className="mt-1 size-5 accent-blue-600" />
                <span className="flex flex-col">
                  <span className="font-semibold">{methodLabels[m]}</span>
                  <span className="text-sm text-steel-700">
                    {m === 'cash_counter' && 'Vous réglez au garage, au moment du retrait.'}
                    {m === 'cash_on_delivery' && 'Vous réglez le livreur à la remise de la commande.'}
                    {m === 'mobile_money_online' && 'Vous validez le paiement sur votre téléphone avec votre code secret Mobile Money.'}
                    {m === 'on_account' && credit && `Facture émise à la remise, à régler sous ${credit.termsDays} jours.${credit.available !== null ? ` Encours disponible : ${fmt(credit.available)}.` : ''}`}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
          {holdHours && modes[mode].some((m) => m !== 'mobile_money_online' && m !== 'on_account') && (
            <p className="text-sm text-steel-700">Vos articles sont réservés {holdHours} h. Passé ce délai sans paiement, la commande est annulée.</p>
          )}
          <TextArea label="Message pour l’équipe (facultatif)" name="customerNote" rows={2} placeholder="Précision sur la pièce, créneau de passage…" />
        </Step>
      </div>

      <aside className="flex flex-col gap-4 rounded-sm border border-steel-200 bg-white p-5 lg:sticky lg:top-4">
        <h2 className="font-display text-2xl font-bold uppercase">Votre commande</h2>
        {summary}
        <dl className="flex flex-col gap-2 border-t border-steel-200 pt-3 text-sm">
          <div className="flex justify-between"><dt>Sous-total{vatRateBps ? ' HT' : ''}</dt><dd className="font-semibold tabular-nums">{fmt(subtotal)}</dd></div>
          {BigInt(discount) > 0n && <div className="flex justify-between text-success-700"><dt>Code {couponCode}</dt><dd className="font-semibold tabular-nums">−{fmt(discount)}</dd></div>}
          <div className="flex justify-between">
            <dt>{mode === 'pickup' ? 'Retrait au garage' : 'Livraison'}</dt>
            <dd className="font-semibold tabular-nums">{mode === 'pickup' ? 'Gratuit' : fee === null ? 'Choisissez une zone' : fee === '0' ? (freeShipping ? 'Offerte (code)' : 'Offerte') : fmt(fee)}</dd>
          </div>
          {vatRateBps ? <div className="flex justify-between"><dt>TVA {vatRateLabel(vatRateBps)}</dt><dd className="font-semibold tabular-nums">{fmt(tax.toString())}</dd></div> : null}
          <div className="mt-2 flex items-baseline justify-between border-t border-steel-200 pt-3">
            <dt className="font-semibold">Total à payer{vatRateBps ? ' TTC' : ''}</dt><dd className="font-display text-3xl font-bold tabular-nums">{fmt(total)}</dd>
          </div>
        </dl>
        <CheckboxField name="terms" label={<>J’accepte les <Link href="/conditions-generales" target="_blank">conditions générales de vente</Link>.</>} />
        <SubmitButton size="lg" className={cn('w-full')} pendingLabel="Validation…" disabled={mode === 'delivery' && fee === null}>Confirmer la commande</SubmitButton>
        <p className="text-xs text-steel-500">Prix et disponibilité vérifiés à nouveau à la validation.</p>
      </aside>
    </ActionForm>
  );
}
