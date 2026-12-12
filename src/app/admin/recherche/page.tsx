import type { Metadata } from 'next';
import Link from 'next/link';
import type { Route } from 'next';
import { redirect } from 'next/navigation';
import { SearchX } from 'lucide-react';
import { listInvoices } from '@/modules/billing';
import { listProducts } from '@/modules/catalog';
import { listCustomers } from '@/modules/customers';
import { requireStaff } from '@/modules/identity/session';
import { listOrders, ORDER_STATUS_LABELS, ORDER_STATUS_TONES } from '@/modules/sales';
import { can } from '@/platform/rbac';
import { Card, EmptyState, fcfa, formatDateTime, PageHeader, Pill } from '@/ui/display';

export const metadata: Metadata = { title: 'Recherche' };

const LIMIT = 6;
const row = 'flex min-h-11 items-center justify-between gap-3 rounded-sm px-2 py-1.5 no-underline hover:bg-steel-100';

/**
 * Recherche globale du back-office (Ctrl K) : commandes, clients, produits, factures,
 * chacun selon les droits. Un numéro de commande exact ouvre directement la commande.
 */
export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const actor = await requireStaff('orders.read', 'customers.read', 'catalog.read', 'invoices.read');
  const q = (await searchParams).q?.trim().slice(0, 100) ?? '';
  if (!q) return <><PageHeader title="Recherche" /><EmptyState icon={SearchX} title="Saisissez un numéro de commande, un client, un SKU ou une immatriculation." /></>;

  const [orderList, customerList, productList, invoiceList] = await Promise.all([
    can(actor, 'orders.read') ? listOrders(actor, { tab: 'toutes', q }, LIMIT) : null,
    can(actor, 'customers.read') ? listCustomers(actor, { q, pageSize: LIMIT }) : null,
    can(actor, 'catalog.read') ? listProducts(actor, { q, pageSize: LIMIT }) : null,
    can(actor, 'invoices.read') ? listInvoices(actor, { q, pageSize: LIMIT }) : null,
  ]);
  const exact = orderList?.rows.find((o) => o.number.toLowerCase() === q.toLowerCase());
  if (exact) redirect(`/admin/commandes/${exact.id}` as Route);

  const sections = [
    orderList && orderList.total > 0 && (
      <Card key="o" title={`Commandes (${orderList.total})`} action={orderList.total > LIMIT ? <Link href={`/admin/commandes?vue=toutes&q=${encodeURIComponent(q)}` as Route} className="text-sm">Tout voir</Link> : undefined}>
        <ul>{orderList.rows.map((o) => (
          <li key={o.id}><Link href={`/admin/commandes/${o.id}` as Route} className={row}>
            <span className="flex flex-col"><span className="font-mono font-semibold">{o.number}</span><span className="text-xs text-steel-500">{o.contactName} · {formatDateTime(o.placedAt)}</span></span>
            <span className="flex items-center gap-2"><span className="tabular-nums">{fcfa(o.grandTotal)}</span><Pill tone={ORDER_STATUS_TONES[o.status]}>{ORDER_STATUS_LABELS[o.status]}</Pill></span>
          </Link></li>
        ))}</ul>
      </Card>
    ),
    customerList && customerList.total > 0 && (
      <Card key="c" title={`Clients (${customerList.total})`} action={customerList.total > LIMIT ? <Link href={`/admin/clients?q=${encodeURIComponent(q)}` as Route} className="text-sm">Tout voir</Link> : undefined}>
        <ul>{customerList.rows.map((c) => (
          <li key={c.id}><Link href={`/admin/clients/${c.id}` as Route} className={row}>
            <span className="flex flex-col"><span className="font-semibold">{c.companyName ?? c.name}</span><span className="text-xs text-steel-500">{[c.phone, c.email].filter(Boolean).join(' · ') || '—'}</span></span>
            <span className="text-sm text-steel-700">{c.vehicles} véhicule(s)</span>
          </Link></li>
        ))}</ul>
      </Card>
    ),
    productList && productList.total > 0 && (
      <Card key="p" title={`Produits (${productList.total})`} action={productList.total > LIMIT ? <Link href={`/admin/produits?q=${encodeURIComponent(q)}` as Route} className="text-sm">Tout voir</Link> : undefined}>
        <ul>{productList.rows.map((p) => (
          <li key={p.id}><Link href={`/admin/produits/${p.id}` as Route} className={row}>
            <span className="flex flex-col"><span className="font-semibold">{p.name}</span><span className="font-mono text-xs text-steel-500">{p.sku}</span></span>
            <span className="text-sm text-steel-700">{p.available} dispo</span>
          </Link></li>
        ))}</ul>
      </Card>
    ),
    invoiceList && invoiceList.count > 0 && (
      <Card key="f" title={`Factures (${invoiceList.count})`} action={invoiceList.count > LIMIT ? <Link href={`/admin/factures?q=${encodeURIComponent(q)}` as Route} className="text-sm">Tout voir</Link> : undefined}>
        <ul>{invoiceList.rows.map((f) => (
          <li key={f.id}><a href={`/api/documents/facture/${f.id}`} target="_blank" rel="noopener" className={row}>
            <span className="flex flex-col"><span className="font-mono font-semibold">{f.number}</span><span className="text-xs text-steel-500">{f.customerName} · {f.reference}</span></span>
            <span className="tabular-nums">{fcfa(f.grandTotal)}</span>
          </a></li>
        ))}</ul>
      </Card>
    ),
  ].filter(Boolean);

  return (
    <>
      <PageHeader title="Recherche" subtitle={<>Résultats pour « {q} »</>} />
      {sections.length ? <div className="grid items-start gap-5 xl:grid-cols-2">{sections}</div> : <EmptyState icon={SearchX} title="Aucun résultat">Essayez un numéro de commande, un téléphone, un SKU, une référence OEM ou une immatriculation.</EmptyState>}
    </>
  );
}
