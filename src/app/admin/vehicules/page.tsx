import type { Metadata } from 'next';
import Link from 'next/link';
import { requireStaff } from '@/modules/identity/session';
import { FUELS, getVehicleTree } from '@/modules/vehicles';
import { can } from '@/platform/rbac';
import { ButtonLink } from '@/ui/button';
import { Card, DataTable, PageHeader, Pill } from '@/ui/display';
import { ActionButton, ActionForm, CheckboxField, SelectField, SubmitButton, TextField } from '@/ui/form';
import { deleteVehicleEntryAction, saveEngineAction, saveMakeAction, saveModelAction } from './actions';

export const metadata: Metadata = { title: 'Véhicules' };

export default async function VehiclesPage({ searchParams }: { searchParams: Promise<{ marque?: string; modele?: string }> }) {
  const actor = await requireStaff('catalog.read');
  const params = await searchParams;
  const tree = await getVehicleTree(actor);
  const make = tree.find((m) => m.id === params.marque) ?? tree[0];
  const model = make?.models.find((m) => m.id === params.modele);
  const editable = can(actor, 'catalog.manage');
  const inline = 'flex-row flex-wrap items-end gap-3';
  return (
    <>
      <PageHeader title="Référentiel véhicules" subtitle="Marques, modèles et motorisations proposés dans le sélecteur du site.">
        {editable && <ButtonLink href="/admin/produits/import" variant="outline" size="sm">Importer un fichier</ButtonLink>}
      </PageHeader>
      <div className="grid items-start gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
        <Card title="Marques">
          <ul className="flex flex-col">
            {tree.map((m) => (
              <li key={m.id}><Link href={`/admin/vehicules?marque=${m.id}`} aria-current={m.id === make?.id ? 'true' : undefined} className="flex min-h-10 items-center justify-between rounded-sm px-2 no-underline hover:bg-steel-50 aria-[current]:bg-blue-50 aria-[current]:font-semibold">{m.name}<span className="text-xs text-steel-500">{m.models.length}{!m.isActive && ' · masquée'}</span></Link></li>
            ))}
          </ul>
          {editable && (
            <ActionForm action={saveMakeAction} success="toast" resetOnSuccess className="border-t border-steel-100 pt-3">
              <TextField label="Nouvelle marque" name="name" required /><input type="hidden" name="isActive" value="on" />
              <SubmitButton size="sm" variant="secondary" className="self-start">Ajouter</SubmitButton>
            </ActionForm>
          )}
        </Card>
        {make ? (
          <div className="flex min-w-0 flex-col gap-5">
            {editable && (
              <Card title={make.name}>
                <ActionForm key={make.id} action={saveMakeAction} success="toast" className={inline}>
                  <input type="hidden" name="id" value={make.id} />
                  <TextField label="Nom" name="name" defaultValue={make.name} required />
                  <CheckboxField label="Visible" name="isActive" defaultChecked={make.isActive} />
                  <SubmitButton size="sm" variant="neutral">Enregistrer</SubmitButton>
                </ActionForm>
                <ActionForm key={`model-${make.id}`} action={saveModelAction} success="toast" resetOnSuccess className={inline}>
                  <input type="hidden" name="makeId" value={make.id} /><input type="hidden" name="isActive" value="on" />
                  <TextField label="Nouveau modèle" name="name" required />
                  <SubmitButton size="sm" variant="secondary">Ajouter</SubmitButton>
                </ActionForm>
                <ActionButton action={deleteVehicleEntryAction} fields={{ level: 'make', id: make.id, back: '/admin/vehicules' }} variant="danger" className="self-start"
                  confirm={`Supprimer « ${make.name} », ses modèles et motorisations ? Si des produits ou véhicules clients y sont liés, la marque sera seulement masquée.`}>
                  Supprimer la marque
                </ActionButton>
              </Card>
            )}
            {make.models.map((mo) => (
              <Card key={mo.id} title={<span className="flex items-center gap-2">{mo.name}{!mo.isActive && <Pill>Masqué</Pill>}</span>} action={<Link href={`/admin/vehicules?marque=${make.id}&modele=${mo.id}`}>{model?.id === mo.id ? '' : 'Modifier'}</Link>}>
                <DataTable rows={mo.engines} rowKey={(e) => e.id} empty="Aucune motorisation" columns={[
                  { header: 'Motorisation', primary: true, cell: (e) => e.label },
                  { header: 'Années', cell: (e) => `${e.yearFrom} – ${e.yearTo ?? 'aujourd’hui'}` },
                  { header: 'Carburant', cell: (e) => (e.fuel ? FUELS[e.fuel] : '—') },
                  { header: 'Cylindrée', cell: (e) => (e.displacementCc ? `${e.displacementCc} cm³` : '—') },
                  { header: 'Code', cell: (e) => <span className="font-mono">{e.engineCode ?? '—'}</span> },
                  ...(editable ? [{
                    header: '', cell: (e: (typeof mo.engines)[number]) => (
                      <ActionButton action={deleteVehicleEntryAction} fields={{ level: 'engine', id: e.id, back: `/admin/vehicules?marque=${make.id}` }} variant="link"
                        confirm={`Supprimer la motorisation « ${e.label} » ? Si elle est référencée, elle sera seulement masquée.`}>
                        Supprimer
                      </ActionButton>
                    ),
                  }] : []),
                ]} />
                {editable && model?.id === mo.id && (
                  <>
                    <ActionForm action={saveModelAction} success="toast" className={inline}>
                      <input type="hidden" name="id" value={mo.id} /><input type="hidden" name="makeId" value={make.id} />
                      <TextField label="Nom du modèle" name="name" defaultValue={mo.name} required />
                      <CheckboxField label="Visible" name="isActive" defaultChecked={mo.isActive} />
                      <SubmitButton size="sm" variant="neutral">Enregistrer</SubmitButton>
                    </ActionForm>
                    <ActionButton action={deleteVehicleEntryAction} fields={{ level: 'model', id: mo.id, back: `/admin/vehicules?marque=${make.id}` }} variant="danger" className="self-start"
                      confirm={`Supprimer le modèle « ${mo.name} » et ses motorisations ? S’il est référencé, il sera seulement masqué.`}>
                      Supprimer le modèle
                    </ActionButton>
                    <ActionForm action={saveEngineAction} success="toast" resetOnSuccess className="grid gap-3 border-t border-steel-100 pt-4 sm:grid-cols-3">
                      <input type="hidden" name="modelId" value={mo.id} /><input type="hidden" name="isActive" value="on" />
                      <TextField label="Motorisation" name="label" placeholder="2.4 D-4D" required />
                      <TextField label="Année de début" name="yearFrom" inputMode="numeric" required />
                      <TextField label="Année de fin" name="yearTo" inputMode="numeric" hint="Vide si toujours produite" />
                      <SelectField label="Carburant" name="fuel" placeholder="—" options={Object.entries(FUELS).map(([value, label]) => ({ value, label }))} />
                      <TextField label="Cylindrée (cm³)" name="displacementCc" inputMode="numeric" />
                      <TextField label="Code moteur" name="engineCode" />
                      <SubmitButton size="sm" variant="secondary" className="self-start">Ajouter la motorisation</SubmitButton>
                    </ActionForm>
                  </>
                )}
              </Card>
            ))}
          </div>
        ) : <Card><p>Ajoutez une première marque ou importez un fichier.</p></Card>}
      </div>
    </>
  );
}
