import type { Metadata } from 'next';
import Link from 'next/link';
import { CATEGORY_ICONS, getCategoryOptions, getCategoryTree, listBrands, type CategoryNode } from '@/modules/catalog';
import { requireStaff } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { Card, PageHeader, Pill } from '@/ui/display';
import { ActionButton, ActionForm, CheckboxField, SelectField, SubmitButton, TextArea, TextField } from '@/ui/form';
import { PartIcon } from '@/ui/part-icon';
import { deleteBrandAction, deleteCategoryAction, saveBrandAction, saveCategoryAction } from './actions';

export const metadata: Metadata = { title: 'Catégories et marques' };

function Tree({ nodes, current }: { nodes: CategoryNode[]; current?: string }) {
  return (
    <ul className="flex flex-col gap-1 pl-4 first:pl-0">
      {nodes.map((n) => (
        <li key={n.id}>
          <Link href={`/admin/categories?id=${n.id}`} aria-current={n.id === current ? 'true' : undefined} className="flex min-h-10 items-center gap-2 rounded-sm px-2 no-underline hover:bg-steel-50 aria-[current]:bg-blue-50">
            {n.icon && <PartIcon name={n.icon} size={18} />}<span>{n.name}</span>{!n.isActive && <Pill>Masquée</Pill>}
          </Link>
          {n.children.length > 0 && <Tree nodes={n.children} current={current} />}
        </li>
      ))}
    </ul>
  );
}

export default async function CategoriesPage({ searchParams }: { searchParams: Promise<{ id?: string; marque?: string }> }) {
  const actor = await requireStaff('catalog.read');
  const params = await searchParams;
  const [tree, options, brands] = await Promise.all([getCategoryTree({ includeInactive: true }), getCategoryOptions(), listBrands({ includeInactive: true })]);
  const all = (nodes: CategoryNode[]): CategoryNode[] => nodes.flatMap((n) => [n, ...all(n.children)]);
  const current = all(tree).find((c) => c.id === params.id);
  const brand = brands.find((b) => b.id === params.marque);
  const editable = can(actor, 'catalog.manage');
  return (
    <>
      <PageHeader title="Catégories et marques" />
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card title="Catégories" action={editable && current && <Link href="/admin/categories">Nouvelle catégorie</Link>}>
          {tree.length ? <Tree nodes={tree} current={current?.id} /> : <p className="text-sm text-steel-500">Aucune catégorie.</p>}
        </Card>
        {editable && (
          <Card title={current ? `Modifier « ${current.name} »` : 'Nouvelle catégorie'}>
            <ActionForm key={current?.id ?? 'new'} action={saveCategoryAction} success="toast" resetOnSuccess={!current}>
              {current && <input type="hidden" name="id" value={current.id} />}
              <TextField label="Nom" name="name" defaultValue={current?.name} required />
              <SelectField label="Catégorie parente" name="parentId" defaultValue={current?.parentId ?? ''} placeholder="Aucune (rayon principal)" options={options.filter((o) => o.value !== current?.id)} hint="3 niveaux maximum." />
              <SelectField label="Pictogramme" name="icon" defaultValue={current?.icon ?? ''} placeholder="Aucun" options={Object.entries(CATEGORY_ICONS).map(([value, label]) => ({ value, label }))} />
              <TextArea label="Description" name="description" rows={2} defaultValue={current?.description ?? ''} />
              <TextField label="Ordre d’affichage" name="position" type="number" defaultValue={current?.position ?? 0} />
              <CheckboxField label="Visible sur le site" name="isActive" defaultChecked={current?.isActive ?? true} />
              <SubmitButton size="sm" className="self-start">Enregistrer</SubmitButton>
            </ActionForm>
            {current && (
              <div className="border-t border-steel-100 pt-4">
                <ActionButton action={deleteCategoryAction} fields={{ id: current.id }} variant="danger"
                  confirm={`Supprimer la catégorie « ${current.name} » ? Elle doit être vide (ni produit, ni sous-catégorie).`}>
                  Supprimer la catégorie
                </ActionButton>
              </div>
            )}
          </Card>
        )}
        <Card title="Marques de pièces" action={editable && brand && <Link href="/admin/categories">Nouvelle marque</Link>}>
          <ul className="flex flex-wrap gap-2">
            {brands.map((b) => <li key={b.id}><Link href={`/admin/categories?marque=${b.id}`} className="inline-flex min-h-10 items-center gap-2 rounded-sm border border-steel-200 px-3 text-sm no-underline">{b.name}<span className="text-steel-500">{b.products}</span>{!b.isActive && <Pill>Masquée</Pill>}</Link></li>)}
          </ul>
          {editable && (
            <ActionForm key={brand?.id ?? 'new-brand'} action={saveBrandAction} success="toast" resetOnSuccess={!brand} className="border-t border-steel-100 pt-4">
              {brand && <input type="hidden" name="id" value={brand.id} />}
              <TextField label={brand ? `Modifier « ${brand.name} »` : 'Nouvelle marque'} name="name" defaultValue={brand?.name} required />
              <CheckboxField label="Visible sur le site" name="isActive" defaultChecked={brand?.isActive ?? true} />
              <SubmitButton size="sm" className="self-start">Enregistrer</SubmitButton>
            </ActionForm>
          )}
          {editable && brand && (
            <ActionButton action={deleteBrandAction} fields={{ id: brand.id }} variant="danger" className="self-start"
              confirm={`Supprimer la marque « ${brand.name} » ? Si des produits l’utilisent, elle sera seulement masquée.`}>
              Supprimer la marque
            </ActionButton>
          )}
        </Card>
      </div>
    </>
  );
}
