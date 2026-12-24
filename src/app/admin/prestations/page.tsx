import type { Metadata, Route } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { formatDuration, listServices, PRICING_TYPES, RESOURCE_TYPES, type GarageService } from '@/modules/garage';
import { requireStaff } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { Card, DataTable, PageHeader, Pill } from '@/ui/display';
import { priceLabel } from '@/app/_shared/garage';
import { ActionButton, ActionForm, CheckboxField, SelectField, SubmitButton, TextArea, TextField } from '@/ui/form';
import { FileDrop } from '@/ui/file-drop';
import { deleteServiceAction, saveServiceAction } from './actions';

export const metadata: Metadata = { title: 'Prestations' };

const options = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));

function ServiceForm({ service }: { service?: GarageService }) {
  return (
    <ActionForm key={service?.id ?? 'new'} action={saveServiceAction} success="toast" resetOnSuccess={!service}>
      {service && <input type="hidden" name="id" value={service.id} />}
      <TextField label="Nom" name="name" defaultValue={service?.name} required />
      <TextField label="Résumé" name="shortDescription" defaultValue={service?.shortDescription ?? ''} hint="Une phrase affichée sur la carte de la prestation." />
      <TextArea label="Description" name="description" rows={5} defaultValue={service?.description ?? ''} hint="Texte simple ; laissez une ligne vide entre deux paragraphes." />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Tarification" name="pricingType" defaultValue={service?.pricingType ?? 'on_quote'} options={options(PRICING_TYPES)} />
        <TextField label="Prix HT (FCFA)" name="price" inputMode="numeric" defaultValue={service?.price?.toString() ?? ''} hint="Vide si la prestation est sur devis. La TVA s’ajoute si elle est activée (Paramètres › Facturation)." />
        <TextField label="Durée (minutes)" name="durationMinutes" type="number" min={5} step={5} defaultValue={service?.durationMinutes ?? ''} hint="Obligatoire pour la réservation en ligne." />
        <SelectField label="Poste nécessaire" name="requiredResourceType" defaultValue={service?.requiredResourceType ?? ''} placeholder="Indifférent" options={options(RESOURCE_TYPES)} />
      </div>
      <TextArea label="Conditions" name="conditions" rows={2} defaultValue={service?.conditions ?? ''} hint="Ex. : pièces non comprises, sur présentation du carnet d’entretien." />
      <div className="flex flex-col gap-2">
        <FileDrop name="image" label="Photo" accept="image/jpeg,image/png,image/webp" currentUrl={service?.imageUrl} />
        {service?.imageUrl && <CheckboxField label="Retirer la photo" name="removeImage" />}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Ordre d’affichage" name="position" type="number" min={0} defaultValue={service?.position ?? 0} />
      </div>
      <CheckboxField label="Réservable en ligne" name="bookableOnline" defaultChecked={service?.bookableOnline ?? false} hint="Le client choisit un créneau ; sinon il demande un devis." />
      <CheckboxField label="Visible sur le site" name="isActive" defaultChecked={service?.isActive ?? true} />
      <SubmitButton size="sm" className="self-start">Enregistrer</SubmitButton>
    </ActionForm>
  );
}

export default async function ServicesPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const actor = await requireStaff('garage.manage');
  const list = await listServices(actor);
  const { id } = await searchParams;
  const current = list.find((s) => s.id === id);
  const editable = can(actor, 'garage.manage');
  return (
    <>
      <PageHeader title="Prestations" subtitle="Catalogue de l’atelier : affiché sur le site, utilisé pour les rendez-vous et les devis." />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_440px]">
        <DataTable rows={list} rowKey={(s) => s.id} empty="Aucune prestation : créez la première avec le formulaire." columns={[
          { header: 'Prestation', primary: true, cell: (s) => (
            <span className="flex items-center gap-3">
              {s.imageUrl ? <Image src={s.imageUrl} alt="" width={48} height={36} className="h-9 w-12 rounded-sm object-cover" /> : <span className="h-9 w-12 rounded-sm bg-steel-100" aria-hidden="true" />}
              <Link href={`/admin/prestations?id=${s.id}` as Route} className="font-semibold">{s.name}</Link>
            </span>
          ) },
          { header: 'Tarif', cell: (s) => priceLabel(s) },
          { header: 'Durée', cell: (s) => formatDuration(s.durationMinutes) ?? '—' },
          { header: 'Poste', cell: (s) => (s.requiredResourceType ? RESOURCE_TYPES[s.requiredResourceType] : 'Indifférent') },
          { header: 'En ligne', cell: (s) => <Pill tone={s.bookableOnline ? 'info' : 'neutral'}>{s.bookableOnline ? 'Réservable' : 'Sur demande'}</Pill> },
          { header: 'Site', cell: (s) => <Pill tone={s.isActive ? 'success' : 'neutral'}>{s.isActive ? 'Visible' : 'Masquée'}</Pill> },
        ]} />
        {editable && (
          <Card title={current ? `Modifier « ${current.name} »` : 'Nouvelle prestation'} action={current && <Link href="/admin/prestations">Nouvelle</Link>}>
            <ServiceForm service={current} />
            {current && (
              <div className="border-t border-steel-100 pt-4">
                <ActionButton action={deleteServiceAction} fields={{ id: current.id }} variant="danger"
                  confirm={`Supprimer la prestation « ${current.name} » ? Si des rendez-vous l’utilisent, elle sera seulement masquée.`}>
                  Supprimer la prestation
                </ActionButton>
              </div>
            )}
          </Card>
        )}
      </div>
    </>
  );
}
