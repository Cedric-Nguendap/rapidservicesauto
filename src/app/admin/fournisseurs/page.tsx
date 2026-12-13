import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { requireStaff } from '@/modules/identity/session';
import { listSuppliers } from '@/modules/purchasing';
import { can } from '@/platform/rbac';
import { ButtonLink, buttonClass } from '@/ui/button';
import { DataTable, PageHeader, Pill, TabLinks } from '@/ui/display';
import { PURCHASING_TABS } from './shared';

export const metadata: Metadata = { title: 'Fournisseurs' };

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<{ q?: string; inactifs?: string }> }) {
  const actor = await requireStaff('purchasing.read', 'purchasing.manage');
  const params = await searchParams;
  const rows = await listSuppliers(actor, { q: params.q, includeInactive: params.inactifs === '1' });
  return (
    <>
      <PageHeader title="Fournisseurs et achats" subtitle={`${rows.length} fournisseur${rows.length > 1 ? 's' : ''}`}>
        {can(actor, 'purchasing.manage') && <ButtonLink href="/admin/fournisseurs/nouveau" size="sm">Nouveau fournisseur</ButtonLink>}
      </PageHeader>
      <TabLinks items={PURCHASING_TABS} current="/admin/fournisseurs" />
      <form className="flex flex-wrap items-center gap-2">
        <input name="q" type="search" defaultValue={params.q} placeholder="Nom ou code" aria-label="Rechercher" className="min-h-11 min-w-64 flex-1 rounded-sm border border-steel-300 px-3" />
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="inactifs" value="1" defaultChecked={params.inactifs === '1'} className="size-5 accent-blue-600" /> Inclure les inactifs</label>
        <button className={buttonClass('neutral')}>Rechercher</button>
      </form>
      <DataTable rows={rows} rowKey={(r) => r.id} empty="Aucun fournisseur." columns={[
        { header: 'Fournisseur', primary: true, cell: (r) => (
          <Link href={`/admin/fournisseurs/${r.id}` as Route} className="flex flex-col no-underline">
            <span className="font-semibold underline">{r.name}</span>
            <span className="font-mono text-xs text-steel-500">{r.code}</span>
          </Link>
        ) },
        { header: 'Contact', cell: (r) => <span className="flex flex-col"><span>{r.phone ?? '—'}</span><span className="text-xs text-steel-500">{r.email ?? ''}</span></span> },
        { header: 'Délai', cell: (r) => (r.leadTimeDays !== null ? `${r.leadTimeDays} j` : '—') },
        { header: 'Bons en cours', cell: (r) => <span className="tabular-nums">{r.openOrders}</span> },
        { header: 'Statut', cell: (r) => (r.isActive ? <Pill tone="success">Actif</Pill> : <Pill>Inactif</Pill>) },
      ]} />
    </>
  );
}
