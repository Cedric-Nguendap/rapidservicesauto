import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { CalendarX2, ChevronLeft, ChevronRight } from 'lucide-react';
import { getOrCreateCustomerForUser, listCustomerVehicles } from '@/modules/customers';
import { addDays, formatDuration, getAvailability, getBookingRules, listPublicServices, localDay } from '@/modules/garage';
import { getSessionUser } from '@/modules/identity/session';
import { priceLabel } from '@/app/_shared/garage';
import { getVatRateBps } from '@/platform/settings';
import { ButtonLink } from '@/ui/button';
import { Alert, Breadcrumbs, EmptyState } from '@/ui/display';
import { ActionForm, SelectField, SubmitButton, TextArea, TextField } from '@/ui/form';
import { bookAppointmentAction } from '../actions';

export const metadata: Metadata = { title: 'Prendre rendez-vous au garage', description: 'Choisissez une prestation et un créneau à l’atelier Rapide Services Auto.' };

const DAYS = 7;
const today = () => localDay(new Date());
const dayFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Africa/Libreville' });
const timeFmt = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Libreville' });
const asList = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);

type Search = { prestation?: string | string[]; semaine?: string };

export default async function BookingPage({ searchParams }: { searchParams: Promise<Search> }) {
  const query = await searchParams;
  const rules = await getBookingRules();
  const vat = await getVatRateBps();
  const bookable = (await listPublicServices()).filter((s) => s.bookableOnline && s.durationMinutes);
  const chosenSlugs = asList(query.prestation);
  const chosen = bookable.filter((s) => chosenSlugs.includes(s.slug));
  const crumbs = <Breadcrumbs items={[{ label: 'Accueil', href: '/' }, { label: 'Garage', href: '/garage' }, { label: 'Prendre rendez-vous' }]} />;

  if (!rules.enabled || rules.missing.length || !bookable.length) {
    return (
      <div className="container-rsa flex flex-col gap-6 py-8">
        {crumbs}
        <h1 className="font-display text-4xl font-bold text-blue-900 uppercase">Prendre rendez-vous</h1>
        <EmptyState title="Réservation en ligne indisponible" icon={CalendarX2} action={<ButtonLink href="/garage/devis">Demander un devis</ButtonLink>}>
          Appelez le garage ou envoyez une demande de devis : nous vous recontactons pour fixer un rendez-vous.
        </EmptyState>
      </div>
    );
  }

  const first = query.semaine && /^\d{4}-\d{2}-\d{2}$/.test(query.semaine) && query.semaine > today() ? query.semaine : today();
  const availability = chosen.length ? await getAvailability({ serviceIds: chosen.map((s) => s.id), firstDay: first, days: DAYS }) : null;
  const lastDay = addDays(today(), rules.maxDaysAhead ?? 0);
  const weekHref = (day: string) => {
    const params = new URLSearchParams(chosen.map((s) => ['prestation', s.slug]));
    params.set('semaine', day);
    return `/garage/rendez-vous?${params}` as Route;
  };
  const user = await getSessionUser();
  const customer = user ? await getOrCreateCustomerForUser(user) : null;
  const vehicles = customer ? await listCustomerVehicles(customer.id) : [];

  return (
    <div className="container-rsa flex flex-col gap-8 py-8">
      {crumbs}
      <header className="flex flex-col gap-2">
        <h1 className="font-display text-4xl font-bold text-blue-900 uppercase sm:text-5xl">Prendre rendez-vous</h1>
        <p className="max-w-2xl text-steel-700">Le garage confirme votre demande par SMS ou e-mail. Un devis vous est remis avant toute intervention.</p>
      </header>

      <section aria-labelledby="etape-1" className="flex flex-col gap-4">
        <h2 id="etape-1" className="font-display text-2xl font-bold uppercase"><span className="font-mono text-orange-500">1.</span> Prestations</h2>
        <form className="flex flex-col gap-4" action="/garage/rendez-vous">
          <fieldset>
            <legend className="sr-only">Prestations à réserver</legend>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {bookable.map((s) => (
                <li key={s.id}>
                  <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-sm border border-steel-200 bg-white p-4 has-[:checked]:border-blue-600 has-[:checked]:bg-blue-100">
                    <input type="checkbox" name="prestation" value={s.slug} defaultChecked={chosenSlugs.includes(s.slug)} className="mt-1 size-5 accent-blue-600" />
                    <span className="flex flex-col">
                      <span className="font-semibold">{s.name}</span>
                      <span className="text-sm text-steel-700">{priceLabel(s, vat)} · {formatDuration(s.durationMinutes)}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
          <button type="submit" className="min-h-11 self-start rounded-sm border-2 border-blue-600 px-5 font-display font-bold text-blue-600 uppercase hover:bg-blue-100">
            {chosen.length ? 'Mettre à jour les créneaux' : 'Voir les créneaux'}
          </button>
        </form>
      </section>

      {availability && (
        <ActionForm action={bookAppointmentAction} className="flex flex-col gap-8">
          {chosen.map((s) => <input key={s.id} type="hidden" name="serviceIds[]" value={s.id} />)}
          <section aria-labelledby="etape-2" className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="etape-2" className="font-display text-2xl font-bold uppercase"><span className="font-mono text-orange-500">2.</span> Créneau</h2>
              <nav aria-label="Semaines" className="flex gap-2">
                {first > today() && (
                  <Link href={weekHref(addDays(first, -DAYS) < today() ? today() : addDays(first, -DAYS))} className="inline-flex min-h-11 items-center gap-1 rounded-sm border border-steel-300 px-3 text-sm font-semibold no-underline">
                    <ChevronLeft size={18} strokeWidth={1.75} aria-hidden="true" />Semaine précédente
                  </Link>
                )}
                {addDays(first, DAYS) <= lastDay && (
                  <Link href={weekHref(addDays(first, DAYS))} className="inline-flex min-h-11 items-center gap-1 rounded-sm border border-steel-300 px-3 text-sm font-semibold no-underline">
                    Semaine suivante<ChevronRight size={18} strokeWidth={1.75} aria-hidden="true" />
                  </Link>
                )}
              </nav>
            </div>
            {availability.status === 'unavailable' ? <Alert tone="warning">{availability.reason}</Alert> : (
              <>
                <p className="text-sm text-steel-700">Durée prévue : {formatDuration(availability.durationMinutes)}. Heures de Libreville.</p>
                {availability.days.every((d) => !d.slots.length) && <Alert tone="info">Aucun créneau libre cette semaine : essayez la semaine suivante.</Alert>}
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {availability.days.filter((d) => d.slots.length).map((d) => (
                    <fieldset key={d.day} className="rounded-sm border border-steel-200 bg-white p-4">
                      <legend className="px-1 font-semibold first-letter:uppercase">{dayFmt.format(new Date(`${d.day}T12:00:00+01:00`))}</legend>
                      <div className="mt-1 flex flex-wrap gap-2">
                        {d.slots.map((slot) => (
                          <label key={slot.toISOString()} className="relative">
                            <input type="radio" name="startsAt" value={slot.toISOString()} required className="peer sr-only" />
                            <span className="inline-flex min-h-11 min-w-16 cursor-pointer items-center justify-center rounded-sm border border-steel-300 px-3 font-mono text-sm peer-checked:border-blue-600 peer-checked:bg-blue-600 peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-blue-900">
                              {timeFmt.format(slot)}
                            </span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  ))}
                </div>
              </>
            )}
          </section>

          {availability.status === 'ok' && (
            <section aria-labelledby="etape-3" className="flex max-w-3xl flex-col gap-4">
              <h2 id="etape-3" className="font-display text-2xl font-bold uppercase"><span className="font-mono text-orange-500">3.</span> Vos coordonnées et votre véhicule</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="Nom" name="contactName" required autoComplete="name" defaultValue={customer?.name ?? ''} />
                <TextField label="Téléphone" name="contactPhone" required type="tel" autoComplete="tel" defaultValue={customer?.phone ?? ''} hint="La confirmation vous est envoyée par SMS." />
                <TextField label="E-mail (facultatif)" name="contactEmail" type="email" autoComplete="email" defaultValue={customer?.email ?? ''} />
                {vehicles.length > 0 && (
                  <SelectField label="Mon véhicule" name="customerVehicleId" placeholder="Autre véhicule"
                    options={vehicles.map((v) => ({ value: v.id, label: [v.nickname, v.label, v.registrationPlate].filter(Boolean).join(' · ') }))} />
                )}
                <TextField label={vehicles.length ? 'Autre véhicule' : 'Véhicule'} name="vehicleText" placeholder="Marque, modèle, année, immatriculation" />
              </div>
              <TextArea label="Le problème constaté (facultatif)" name="problemDescription" rows={4} placeholder="Bruit, voyant allumé, entretien prévu…" />
              <p className="text-sm text-steel-500">En envoyant la demande, vous acceptez d’être contacté par le garage au sujet de ce rendez-vous.</p>
              <SubmitButton className="self-start" pendingLabel="Envoi…">Envoyer la demande</SubmitButton>
            </section>
          )}
        </ActionForm>
      )}
    </div>
  );
}
