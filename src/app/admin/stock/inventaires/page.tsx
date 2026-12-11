import type { Metadata } from 'next';
import Link from 'next/link';
import { getCategoryOptions } from '@/modules/catalog';
import { requireStaff } from '@/modules/identity/session';
import { listCounts } from '@/modules/inventory';
import { can } from '@/platform/rbac';
import { Card, DataTable, formatDateTime, PageHeader, Pill, TabLinks } from '@/ui/display';
import { ActionForm, SelectField, SubmitButton } from '@/ui/form';
import { startCountAction } from '../actions';
import { STOCK_TABS } from '../tabs';

export const metadata: Metadata = { title: 'Inventaires' };
const STATUS = { counting: ['En cours', 'warning'], validated: ['Validé', 'success'], cancelled: ['Annulé', 'neutral'] } as const;

export default async function CountsPage() {
  const actor = await requireStaff('stock.read');
  const [counts, categories] = await Promise.all([listCounts(actor), getCategoryOptions()]);
  return (
    <>
      <PageHeader title="Stock" />
      <TabLinks items={STOCK_TABS} current="/admin/stock/inventaires" />
      {can(actor, 'stock.manage') && (
        <Card title="Nouvel inventaire">
          <ActionForm action={startCountAction} className="flex-row flex-wrap items-end">
            <SelectField label="Périmètre" name="categoryId" placeholder="Tout le stock" options={categories} />
            <SubmitButton size="sm">Commencer le comptage</SubmitButton>
          </ActionForm>
          <p className="text-sm text-steel-500">Les quantités attendues sont figées au démarrage ; à la validation, seul l’écart compté est appliqué, ce qui préserve les ventes faites pendant le comptage.</p>
        </Card>
      )}
      <DataTable rows={counts} rowKey={(c) => c.id} empty="Aucun inventaire" columns={[
        { header: 'Numéro', primary: true, cell: (c) => <Link href={`/admin/stock/inventaires/${c.id}`} className="font-mono">{c.number}</Link> },
        { header: 'Démarré', cell: (c) => formatDateTime(c.createdAt) },
        { header: 'Par', cell: (c) => c.by ?? '—' },
        { header: 'Avancement', cell: (c) => `${c.counted} / ${c.lines}` },
        { header: 'État', cell: (c) => <Pill tone={STATUS[c.status][1]}>{STATUS[c.status][0]}</Pill> },
      ]} />
    </>
  );
}
