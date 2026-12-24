import type { Metadata } from 'next';
import Link from 'next/link';
import type { Route } from 'next';
import { requireStaff } from '@/modules/identity/session';
import { CUSTOMER_SOURCES, listCustomers } from '@/modules/customers';
import { can } from '@/platform/rbac';
import { buttonClass, ButtonLink } from '@/ui/button';
import { DataTable, fcfa, formatDate, PageHeader, Pagination, Pill } from '@/ui/display';
import { CheckboxField } from '@/ui/form';

export const metadata: Metadata = { title: 'Clients' };

export default async function CustomersPage({ searchParams }: { searchParams: Promise<{ q?: string; dettes?: string; page?: string }> }) {
  const actor = await requireStaff('customers.read');
  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const seesDebts = can(actor, 'invoices.read');
  const debtors = seesDebts && params.dettes === '1';
  const { rows, total, pageCount } = await listCustomers(actor, { q: params.q, debtors, page });
  return (
    <>
      <PageHeader title="Clients" subtitle={`${total} client(s)`}>
        {(can(actor, 'customers.manage') || can(actor, 'garage.manage')) && <ButtonLink href="/admin/clients/nouveau" size="sm">Nouveau client</ButtonLink>}
      </PageHeader>
      <form className="flex flex-wrap items-center gap-2">
        <input name="q" type="search" defaultValue={params.q} placeholder="Nom, téléphone, e-mail, immatriculation" aria-label="Rechercher" className="min-h-11 min-w-64 flex-1 rounded-sm border border-steel-300 px-3" />
        {seesDebts && <CheckboxField name="dettes" value="1" label="Avec une dette" defaultChecked={debtors} />}
        <button className={buttonClass('neutral')}>Rechercher</button>
      </form>
      <DataTable rows={rows} rowKey={(r) => r.id} empty="Aucun client" columns={[
        { header: 'Client', primary: true, cell: (r) => (
          <Link href={`/admin/clients/${r.id}` as Route} className="flex flex-col no-underline">
            <span className="font-semibold underline">{r.name}</span>{r.companyName && <span className="text-xs text-steel-500">{r.companyName}</span>}
          </Link>
        ) },
        { header: 'Téléphone', cell: (r) => r.phone ?? '—' },
        { header: 'E-mail', cell: (r) => r.email ?? '—' },
        { header: 'Véhicules', align: 'right', cell: (r) => r.vehicles },
        ...(seesDebts ? [{ header: 'Doit', align: 'right' as const, cell: (r: (typeof rows)[number]) => (r.debt > 0n ? <span className="font-semibold tabular-nums text-danger-700">{fcfa(r.debt)}</span> : '—') }] : []),
        { header: 'Origine', cell: (r) => <span className="flex gap-1.5">{CUSTOMER_SOURCES[r.source]}{r.hasAccount && <Pill tone="info">Compte</Pill>}</span> },
        { header: 'Créé le', cell: (r) => formatDate(r.createdAt) },
      ]} />
      <Pagination page={page} pageCount={pageCount} hrefFor={(p) => `/admin/clients?${new URLSearchParams({ ...(params.q ? { q: params.q } : {}), ...(debtors ? { dettes: '1' } : {}), page: String(p) })}`} />
    </>
  );
}
