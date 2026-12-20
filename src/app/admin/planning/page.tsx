import type { Metadata, Route } from 'next';
import Link from 'next/link';
import {
  addDays, getAvailability, getBookingRules, getOpeningHours, listClosures, listResources, listServices, localDay, RESOURCE_TYPES, WEEKDAYS,
} from '@/modules/garage';
import { requireStaff } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { Alert, Card, DataTable, formatDateTime, formatTime, PageHeader, Pill } from '@/ui/display';
import { ActionButton, ActionForm, CheckboxField, SelectField, SubmitButton, TextField } from '@/ui/form';
import { addClosureAction, deleteClosureAction, deleteResourceAction, saveHoursAction, saveResourceAction } from './actions';

export const metadata: Metadata = { title: 'Planning' };

const today = () => localDay(new Date());
const dayLabel = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Africa/Libreville' });

export default async function PlanningPage({ searchParams }: { searchParams: Promise<{ poste?: string; prestation?: string }> }) {
  const actor = await requireStaff('garage.manage');
  const query = await searchParams;
  const hours = await getOpeningHours();
  const closures = await listClosures();
  const resources = await listResources(actor);
  const services = (await listServices(actor)).filter((s) => s.isActive && s.bookableOnline);
  const rules = await getBookingRules();
  const editable = can(actor, 'garage.manage');
  const currentResource = resources.find((r) => r.id === query.poste);
  const preview = services.find((s) => s.id === query.prestation) ?? services[0];
  const availability = preview ? await getAvailability({ serviceIds: [preview.id], firstDay: today(), days: 7 }) : null;

  return (
    <>
      <PageHeader title="Planning" subtitle="Horaires, fermetures et postes de l’atelier : ils déterminent les créneaux proposés aux clients." />
      {(!rules.enabled || rules.missing.length > 0) && (
        <Alert tone="warning" title="Prise de rendez-vous en ligne inactive">
          {rules.enabled ? `À renseigner dans Paramètres → Garage et rendez-vous : ${rules.missing.join(', ')}.` : 'Elle est désactivée dans Paramètres → Garage et rendez-vous.'}
        </Alert>
      )}
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <Card title="Horaires d’ouverture" className="xl:col-span-2">
          <ActionForm action={saveHoursAction} success="toast">
            <ul className="flex flex-col divide-y divide-steel-100 text-sm">
              {WEEKDAYS.map((label, i) => {
                const day = hours.filter((h) => h.weekday === i + 1);
                return (
                  <li key={label} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2">
                    <span className="w-24 font-semibold">{label}</span>
                    {[0, 1].map((n) => (
                      <span key={n} className="flex items-center gap-1">
                        <input type="time" name={`open-${i + 1}-${n + 1}`} defaultValue={day[n]?.opensAt} disabled={!editable} aria-label={`${label}, ${n ? 'après-midi' : 'matin'}, ouverture`} className="min-h-11 w-32 rounded-sm border border-steel-300 px-2 font-mono" />
                        <span aria-hidden="true">–</span>
                        <input type="time" name={`close-${i + 1}-${n + 1}`} defaultValue={day[n]?.closesAt} disabled={!editable} aria-label={`${label}, ${n ? 'après-midi' : 'matin'}, fermeture`} className="min-h-11 w-32 rounded-sm border border-steel-300 px-2 font-mono" />
                      </span>
                    ))}
                  </li>
                );
              })}
            </ul>
            <p className="text-sm text-steel-500">Laissez une plage vide pour un jour fermé ou une journée continue.</p>
            {editable && <SubmitButton size="sm" className="self-start">Enregistrer les horaires</SubmitButton>}
          </ActionForm>
        </Card>

        <Card title="Fermetures exceptionnelles">
          <div className="flex flex-col gap-4">
            {!closures.length && <p className="text-sm text-steel-500">Aucune fermeture prévue.</p>}
            <ul className="flex flex-col divide-y divide-steel-100">
              {closures.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-3 py-2">
                  <span className="flex-1"><span className="font-semibold">{c.reason}</span><br /><span className="text-sm text-steel-500">{formatDateTime(c.startsAt)} → {formatDateTime(c.endsAt)}</span></span>
                  {editable && <ActionButton action={deleteClosureAction} fields={{ id: c.id }} variant="outline" size="sm" confirm="Supprimer cette fermeture ?">Supprimer</ActionButton>}
                </li>
              ))}
            </ul>
            {editable && (
              <ActionForm action={addClosureAction} success="toast" resetOnSuccess>
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField label="Début" name="startsAt" type="datetime-local" required />
                  <TextField label="Fin" name="endsAt" type="datetime-local" required />
                </div>
                <TextField label="Motif" name="reason" required placeholder="Jour férié, inventaire…" />
                <SubmitButton size="sm" variant="outline" className="self-start">Ajouter la fermeture</SubmitButton>
              </ActionForm>
            )}
          </div>
        </Card>

        <Card title="Postes de travail" action={currentResource && <Link href="/admin/planning">Nouveau poste</Link>}>
          <div className="flex flex-col gap-4">
            <DataTable rows={resources} rowKey={(r) => r.id} empty="Aucun poste : sans poste, aucun créneau n’est proposé." columns={[
              { header: 'Poste', primary: true, cell: (r) => (editable ? <Link href={`/admin/planning?poste=${r.id}` as Route} className="font-semibold">{r.name}</Link> : r.name) },
              { header: 'Type', cell: (r) => RESOURCE_TYPES[r.type] },
              { header: 'État', cell: (r) => <Pill tone={r.isActive ? 'success' : 'neutral'}>{r.isActive ? 'Actif' : 'Inactif'}</Pill> },
            ]} />
            {editable && (
              <ActionForm key={currentResource?.id ?? 'new'} action={saveResourceAction} success="toast" resetOnSuccess={!currentResource}>
                {currentResource && <input type="hidden" name="id" value={currentResource.id} />}
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField label="Nom" name="name" required defaultValue={currentResource?.name} placeholder="Pont 1" />
                  <SelectField label="Type" name="type" defaultValue={currentResource?.type ?? 'lift'} options={Object.entries(RESOURCE_TYPES).map(([value, label]) => ({ value, label }))} />
                  <TextField label="Ordre" name="position" type="number" min={0} defaultValue={currentResource?.position ?? 0} />
                </div>
                <CheckboxField label="Actif" name="isActive" defaultChecked={currentResource?.isActive ?? true} />
                <SubmitButton size="sm" variant="outline" className="self-start">{currentResource ? 'Enregistrer le poste' : 'Ajouter le poste'}</SubmitButton>
              </ActionForm>
            )}
            {editable && currentResource && (
              <ActionButton action={deleteResourceAction} fields={{ id: currentResource.id }} variant="danger" className="self-start"
                confirm={`Supprimer le poste « ${currentResource.name} » ? Si des rendez-vous y sont rattachés, il sera seulement désactivé.`}>
                Supprimer le poste
              </ActionButton>
            )}
          </div>
        </Card>

        <Card title="Créneaux proposés aux clients · 7 jours">
          {!preview ? <p className="text-sm text-steel-500">Aucune prestation réservable en ligne.</p> : (
            <div className="flex flex-col gap-3">
              <form className="flex flex-wrap items-end gap-2">
                <SelectField label="Prestation" name="prestation" defaultValue={preview.id} options={services.map((s) => ({ value: s.id, label: s.name }))} />
                <button type="submit" className="min-h-11 rounded-sm border border-steel-300 px-4 font-semibold">Afficher</button>
              </form>
              {availability?.status === 'unavailable' ? <Alert tone="warning">{availability.reason}</Alert> : (
                <ul className="flex flex-col gap-2 text-sm">
                  {availability?.days.map((d) => (
                    <li key={d.day} className="flex flex-wrap gap-x-3 gap-y-1 border-t border-steel-100 pt-2">
                      <span className="w-44 font-semibold first-letter:uppercase">{dayLabel.format(new Date(`${d.day}T12:00:00+01:00`))}</span>
                      {d.slots.length ? <span className="font-mono">{d.slots.map((s) => formatTime(s)).join(' · ')}</span> : <span className="text-steel-500">Aucun créneau</span>}
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-steel-500">Jusqu’au {addDays(today(), rules.maxDaysAhead ?? 0)} au plus selon l’horizon de réservation.</p>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
