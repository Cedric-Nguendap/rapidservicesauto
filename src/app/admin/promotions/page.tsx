import type { Metadata } from 'next';
import Link from 'next/link';
import type { Route } from 'next';
import { getCategoryOptions, listBrands } from '@/modules/catalog';
import { requireStaff } from '@/modules/identity/session';
import { listPromotions, SCOPES } from '@/modules/pricing';
import { toLocalInput } from '@/platform/time';
import { Card, DataTable, fcfa, formatDateTime, PageHeader, Pill, TabLinks } from '@/ui/display';
import { ActionButton, ActionForm, CheckboxField, SelectField, SubmitButton, TextArea, TextField } from '@/ui/form';
import { deletePromotionAction, savePromotionAction } from './actions';
import { PROMOTION_TABS, STATUS } from './tabs';
import { formatNumber } from '@/platform/money';

export const metadata: Metadata = { title: 'Promotions' };

const discount = (p: { type: string; value: number }) => (p.type === 'percentage' ? `−${formatNumber(p.value / 100)} %` : `−${fcfa(BigInt(p.value))}`);

export default async function PromotionsPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const actor = await requireStaff('promotions.manage');
  const [list, categories, brands] = await Promise.all([listPromotions(actor), getCategoryOptions(), listBrands({ includeInactive: true })]);
  const wantedId = (await searchParams).id;
  const current = list.find((p) => p.id === wantedId);
  const targetIds = new Set(current?.targets.map((t) => t.id));
  return (
    <>
      <PageHeader title="Promotions et codes promo" subtitle="Les promotions s’appliquent automatiquement au prix affiché ; un article ne reçoit que la meilleure remise." />
      <TabLinks items={PROMOTION_TABS} current="/admin/promotions" />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
        <DataTable rows={list} rowKey={(r) => r.id} empty="Aucune promotion" columns={[
          { header: 'Promotion', primary: true, cell: (r) => <Link href={`/admin/promotions?id=${r.id}` as Route} className="font-semibold">{r.name}</Link> },
          { header: 'Remise', cell: discount },
          { header: 'Portée', cell: (r) => (r.scope === 'all' ? SCOPES.all : <span title={r.targets.map((t) => t.label).join(', ')}>{SCOPES[r.scope]} ({r.targets.length})</span>) },
          { header: 'Période', cell: (r) => <span className="text-sm">{formatDateTime(r.startsAt)}<br />{r.endsAt ? `→ ${formatDateTime(r.endsAt)}` : 'sans fin'}</span> },
          { header: 'Statut', cell: (r) => <Pill tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Pill> },
        ]} />
        <Card title={current ? `Modifier « ${current.name} »` : 'Nouvelle promotion'} action={current && <Link href="/admin/promotions">Nouvelle</Link>}>
          <ActionForm key={current?.id ?? 'new'} action={savePromotionAction} success="toast" resetOnSuccess={!current}>
            {current && <input type="hidden" name="id" value={current.id} />}
            <TextField label="Nom" name="name" defaultValue={current?.name} required hint="Interne, non affiché aux clients." />
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField label="Type" name="type" defaultValue={current?.type ?? 'percentage'} options={[{ value: 'percentage', label: 'Pourcentage' }, { value: 'fixed_amount', label: 'Montant fixe (FCFA)' }]} />
              <TextField label="Remise" name="value" inputMode="decimal" required defaultValue={current ? String(current.type === 'percentage' ? current.value / 100 : current.value).replace('.', ',') : ''} hint="15 pour −15 %, ou 2000 FCFA" />
              <TextField label="Début" name="startsAt" type="datetime-local" required defaultValue={toLocalInput(current?.startsAt ?? new Date())} />
              <TextField label="Fin" name="endsAt" type="datetime-local" defaultValue={toLocalInput(current?.endsAt)} hint="Vide = sans fin" />
            </div>
            <SelectField label="S’applique à" name="scope" defaultValue={current?.scope ?? 'all'} options={Object.entries(SCOPES).map(([value, label]) => ({ value, label }))} />
            <details open={current?.scope === 'category'}>
              <summary className="cursor-pointer text-sm font-semibold">Catégories (si « Catégories »)</summary>
              <div className="flex max-h-48 flex-col overflow-y-auto pt-2">
                {categories.map((c) => <CheckboxField key={c.value} label={c.label} name="categories[]" value={c.value} defaultChecked={targetIds.has(c.value)} />)}
              </div>
            </details>
            <details open={current?.scope === 'brand'}>
              <summary className="cursor-pointer text-sm font-semibold">Marques (si « Marques »)</summary>
              <div className="flex max-h-48 flex-col overflow-y-auto pt-2">
                {brands.map((b) => <CheckboxField key={b.id} label={b.name} name="brands[]" value={b.id} defaultChecked={targetIds.has(b.id)} />)}
                {!brands.length && <p className="text-sm text-steel-500">Aucune marque.</p>}
              </div>
            </details>
            <TextArea label="SKU des produits (si « Produits »)" name="skus" rows={2} placeholder="RSA-FR-00218, RSA-FR-00412"
              defaultValue={current?.scope === 'product' ? current.targets.map((t) => /\(([^)]*)\)$/.exec(t.label)?.[1]?.split(', ')[0] ?? '').join(', ') : ''} />
            <CheckboxField label="Active" name="isActive" defaultChecked={current?.isActive ?? true} />
            <SubmitButton size="sm" className="self-start">Enregistrer</SubmitButton>
          </ActionForm>
          {current && (
            <div className="border-t border-steel-100 pt-4">
              <ActionButton action={deletePromotionAction} fields={{ id: current.id }} variant="danger"
                confirm={`Supprimer la promotion « ${current.name} » ? Les commandes passées gardent leurs prix.`}>
                Supprimer la promotion
              </ActionButton>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
