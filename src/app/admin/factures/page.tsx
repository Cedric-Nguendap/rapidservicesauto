import type { Metadata } from 'next';
import Link from 'next/link';
import type { Route } from 'next';
import { FileText } from 'lucide-react';
import { invoicesEnabled, listInvoices } from '@/modules/billing';
import { requireStaff } from '@/modules/identity/session';
import { parseLocalDateTime } from '@/platform/time';
import { buttonClass } from '@/ui/button';
import { Alert, DataTable, fcfa, formatDateTime, PageHeader, Pagination, Pill } from '@/ui/display';

export const metadata: Metadata = { title: 'Factures' };

const day = (value: string | undefined, offsetDays = 0) => {
  const date = value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? parseLocalDateTime(`${value}T00:00`) : null;
  return date ? new Date(date.getTime() + offsetDays * 86_400_000) : undefined;
};

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ q?: string; du?: string; au?: string; page?: string }> }) {
  const actor = await requireStaff('invoices.read');
  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const [{ rows, total, count, pageCount }, enabled] = await Promise.all([
    listInvoices(actor, { q: params.q, from: day(params.du), to: day(params.au, 1), page }),
    invoicesEnabled(),
  ]);
  const query = (p: number) => `/admin/factures?${new URLSearchParams({ ...Object.fromEntries(Object.entries(params).filter(([k, v]) => k !== 'page' && v)), page: String(p) })}`;

  return (
    <>
      <PageHeader title="Factures" subtitle={`${count} facture(s) · ${fcfa(total)} TTC`} />
      {!enabled && (
        <Alert tone="info" title="Facturation désactivée">
          Seuls les reçus de paiement sont émis. Activez les factures dans Paramètres › Facturation une fois la numérotation, les mentions légales et le taux de taxe validés avec votre conseil comptable.
        </Alert>
      )}
      <form className="flex flex-wrap items-end gap-2">
        <input name="q" type="search" defaultValue={params.q} placeholder="Numéro, commande ou client" aria-label="Rechercher" className="min-h-11 min-w-56 flex-1 rounded-sm border border-steel-300 px-3" />
        <label className="flex flex-col text-xs font-semibold text-steel-700">Du<input name="du" type="date" defaultValue={params.du} className="min-h-11 rounded-sm border border-steel-300 px-3 text-base font-normal" /></label>
        <label className="flex flex-col text-xs font-semibold text-steel-700">Au<input name="au" type="date" defaultValue={params.au} className="min-h-11 rounded-sm border border-steel-300 px-3 text-base font-normal" /></label>
        <button className={buttonClass('neutral')}>Filtrer</button>
      </form>
      <DataTable rows={rows} rowKey={(r) => r.id} empty="Aucune facture" columns={[
        { header: 'Numéro', primary: true, cell: (r) => <a href={`/api/documents/facture/${r.id}`} target="_blank" rel="noopener" className="inline-flex items-center gap-1.5 font-mono font-semibold"><FileText size={16} strokeWidth={1.75} aria-hidden="true" />{r.number}</a> },
        { header: 'Date', cell: (r) => formatDateTime(r.issuedAt) },
        { header: 'Client', cell: (r) => r.customerName },
        { header: 'Référence', cell: (r) => (r.orderId ? <Link href={`/admin/commandes/${r.orderId}` as Route} className="font-mono">{r.reference}</Link> : r.reference ?? '—') },
        { header: 'Total TTC', align: 'right', cell: (r) => <span className="font-semibold tabular-nums">{fcfa(r.grandTotal)}</span> },
        { header: 'Dont taxe', align: 'right', cell: (r) => (r.taxTotal > 0n ? fcfa(r.taxTotal) : '—') },
        { header: 'Avoirs', cell: (r) => (r.credited === 0n ? '—' : <Pill tone={r.credited >= r.grandTotal ? 'neutral' : 'warning'}>{r.credited >= r.grandTotal ? 'Annulée par avoir' : `−${fcfa(r.credited)}`}</Pill>) },
      ]} />
      <Pagination page={page} pageCount={pageCount} hrefFor={query} />
    </>
  );
}
