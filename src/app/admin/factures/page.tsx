import type { Metadata } from 'next';
import Link from 'next/link';
import type { Route } from 'next';
import { FileText } from 'lucide-react';
import { invoicesEnabled, listInvoices, type InvoiceStatusFilter } from '@/modules/billing';
import { requireStaff } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { parseLocalDateTime } from '@/platform/time';
import { buttonClass } from '@/ui/button';
import { Alert, DataTable, fcfa, formatDate, formatDateTime, PageHeader, Pagination, Pill, TabLinks } from '@/ui/display';

export const metadata: Metadata = { title: 'Factures' };

const day = (value: string | undefined, offsetDays = 0) => {
  const date = value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? parseLocalDateTime(`${value}T00:00`) : null;
  return date ? new Date(date.getTime() + offsetDays * 86_400_000) : undefined;
};

const STATUS_TABS: { value: InvoiceStatusFilter | undefined; label: string }[] = [
  { value: undefined, label: 'Toutes' }, { value: 'unpaid', label: 'Impayées' }, { value: 'overdue', label: 'En retard' },
];
const isStatus = (v: string | undefined): v is InvoiceStatusFilter => v === 'unpaid' || v === 'overdue';

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ q?: string; du?: string; au?: string; statut?: string; page?: string }> }) {
  const actor = await requireStaff('invoices.read');
  // Liens vers la commande ou l'intervention : seulement vers les écrans autorisés.
  const seeOrders = can(actor, 'orders.read');
  const seeInterventions = can(actor, 'interventions.manage');
  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const status = isStatus(params.statut) ? params.statut : undefined;
  const [{ rows, total, due, count, pageCount }, enabled] = await Promise.all([
    listInvoices(actor, { q: params.q, from: day(params.du), to: day(params.au, 1), status, page }),
    invoicesEnabled(),
  ]);
  const tabs = STATUS_TABS.map((t) => ({
    ...t, href: `/admin/factures?${new URLSearchParams(Object.entries({ ...params, statut: t.value ?? '', page: '' }).filter(([, v]) => v) as [string, string][])}`,
  }));
  const query = (p: number) => `/admin/factures?${new URLSearchParams({ ...Object.fromEntries(Object.entries(params).filter(([k, v]) => k !== 'page' && v)), page: String(p) })}`;

  return (
    <>
      <PageHeader title="Factures" subtitle={`${count} facture(s) · ${fcfa(total)}${due > 0n ? ` · reste à payer ${fcfa(due)}` : ''}`} />
      <TabLinks items={tabs} current={tabs.find((t) => t.value === status)!.href} />
      {!enabled && (
        <Alert tone="info" title="Facturation désactivée">
          Seuls les reçus de paiement sont émis. Activez les factures dans Paramètres › Facturation une fois la numérotation, les mentions légales et la TVA validées avec votre conseil comptable.
        </Alert>
      )}
      <form className="flex flex-wrap items-end gap-2">
        {status && <input type="hidden" name="statut" value={status} />}
        <input name="q" type="search" defaultValue={params.q} placeholder="Numéro, commande ou client" aria-label="Rechercher" className="min-h-11 min-w-56 flex-1 rounded-sm border border-steel-300 px-3" />
        <label className="flex flex-col text-xs font-semibold text-steel-700">Du<input name="du" type="date" defaultValue={params.du} className="min-h-11 rounded-sm border border-steel-300 px-3 text-base font-normal" /></label>
        <label className="flex flex-col text-xs font-semibold text-steel-700">Au<input name="au" type="date" defaultValue={params.au} className="min-h-11 rounded-sm border border-steel-300 px-3 text-base font-normal" /></label>
        <button className={buttonClass('neutral')}>Filtrer</button>
      </form>
      <DataTable rows={rows} rowKey={(r) => r.id} empty="Aucune facture" columns={[
        { header: 'Numéro', primary: true, cell: (r) => <a href={`/api/documents/facture/${r.id}`} target="_blank" rel="noopener" className="inline-flex items-center gap-1.5 font-mono font-semibold"><FileText size={16} strokeWidth={1.75} aria-hidden="true" />{r.number}</a> },
        { header: 'Date', cell: (r) => formatDateTime(r.issuedAt) },
        { header: 'Client', cell: (r) => r.customerName },
        { header: 'Référence', cell: (r) => (
          <span className="flex flex-col">
            {r.orderId && seeOrders ? <Link href={`/admin/commandes/${r.orderId}` as Route} className="font-mono">{r.reference}</Link> : r.interventionId && seeInterventions ? <Link href={`/admin/interventions/${r.interventionId}` as Route} className="font-mono">{r.reference}</Link> : r.reference ?? '—'}
            {r.purchaseOrderNumber && <span className="text-xs text-steel-500">BC {r.purchaseOrderNumber}</span>}
          </span>
        ) },
        { header: 'Total', align: 'right', cell: (r) => <span className="font-semibold tabular-nums">{fcfa(r.grandTotal)}</span> },
        { header: 'Dont TVA', align: 'right', cell: (r) => (r.taxTotal > 0n ? fcfa(r.taxTotal) : '—') },
        { header: 'Reste à payer', align: 'right', cell: (r) => (r.due > 0n ? <span className="font-semibold tabular-nums text-danger-700">{fcfa(r.due)}</span> : <Pill tone="success">Réglée</Pill>) },
        { header: 'Échéance', cell: (r) => (r.due > 0n && r.dueDate ? <span className={r.overdue ? 'font-semibold text-danger-700' : undefined}>{formatDate(new Date(`${r.dueDate}T12:00:00Z`))}{r.overdue ? ' · en retard' : ''}</span> : '—') },
        { header: 'Avoirs', cell: (r) => (r.credited === 0n ? '—' : <Pill tone={r.credited >= r.grandTotal ? 'neutral' : 'warning'}>{r.credited >= r.grandTotal ? 'Annulée par avoir' : `−${fcfa(r.credited)}`}</Pill>) },
      ]} />
      <Pagination page={page} pageCount={pageCount} hrefFor={query} />
    </>
  );
}
