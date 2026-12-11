import type { Metadata } from 'next';
import Link from 'next/link';
import { requireStaff } from '@/modules/identity/session';
import { listMovements, MOVEMENT_LABELS, type MovementType } from '@/modules/inventory';
import { buttonClass } from '@/ui/button';
import { DataTable, formatDateTime, PageHeader, Pagination, TabLinks } from '@/ui/display';
import { STOCK_TABS } from '../tabs';

export const metadata: Metadata = { title: 'Mouvements de stock' };

export default async function MovementsPage({ searchParams }: { searchParams: Promise<{ type?: string; page?: string }> }) {
  const actor = await requireStaff('stock.read');
  const params = await searchParams;
  const type = Object.keys(MOVEMENT_LABELS).find((t) => t === params.type) as MovementType | undefined;
  const page = Math.max(1, Number(params.page) || 1);
  const rows = await listMovements(actor, { type, page });
  return (
    <>
      <PageHeader title="Stock" />
      <TabLinks items={STOCK_TABS} current="/admin/stock/mouvements" />
      <form className="flex gap-2">
        <select name="type" defaultValue={type ?? ''} aria-label="Type" className="min-h-11 rounded-sm border border-steel-300 bg-white px-3">
          <option value="">Tous les types</option>{Object.entries(MOVEMENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <button className={buttonClass('neutral')}>Filtrer</button>
      </form>
      <DataTable rows={rows} rowKey={(m) => m.id.toString()} empty="Aucun mouvement" columns={[
        { header: 'Date', cell: (m) => formatDateTime(m.createdAt) },
        { header: 'Article', primary: true, cell: (m) => <Link href={`/admin/stock/${m.variantId}`}>{m.name}</Link> },
        { header: 'SKU', cell: (m) => <span className="font-mono text-xs">{m.sku}</span> },
        { header: 'Type', cell: (m) => MOVEMENT_LABELS[m.type] },
        { header: 'Quantité', align: 'right', cell: (m) => (m.quantity > 0 ? `+${m.quantity}` : m.quantity) },
        { header: 'Référence', cell: (m) => m.reference ?? m.reason ?? '—' },
        { header: 'Par', cell: (m) => m.by ?? 'Système' },
      ]} />
      <Pagination page={page} pageCount={rows.length === 50 ? page + 1 : page} hrefFor={(p) => `/admin/stock/mouvements?${new URLSearchParams({ ...(type ? { type } : {}), page: String(p) })}`} />
    </>
  );
}
