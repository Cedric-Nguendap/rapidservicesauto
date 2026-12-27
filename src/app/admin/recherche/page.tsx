import type { Metadata } from 'next';
import Link from 'next/link';
import type { Route } from 'next';
import { redirect } from 'next/navigation';
import { FileText, SearchX } from 'lucide-react';
import type { ReactNode } from 'react';
import { listInvoices } from '@/modules/billing';
import { listProducts } from '@/modules/catalog';
import { listCustomers } from '@/modules/customers';
import { requireStaff } from '@/modules/identity/session';
import { listInterventions, PHASES } from '@/modules/interventions';
import { listPayments, PAYMENT_RECORD_STATUS_LABELS, PAYMENT_RECORD_STATUS_TONES } from '@/modules/payments';
import { listPurchaseOrders, PO_STATUSES } from '@/modules/purchasing';
import { listQuotes, QUOTE_STATUSES } from '@/modules/quotes';
import { findByCustomerPurchaseOrder, findByNumber, PURCHASE_ORDER_DOC_LABELS } from '@/modules/reporting';
import { listOrders, listReturns, ORDER_STATUS_LABELS, ORDER_STATUS_TONES, RETURN_STATUS_LABELS } from '@/modules/sales';
import { can } from '@/platform/rbac';
import { PHASE_TONES } from '@/app/_shared/interventions';
import { QUOTE_TONES } from '@/app/_shared/quotes';
import { RETURN_TONES } from '@/app/_shared/returns';
import { Card, EmptyState, fcfa, formatDate, formatDateTime, PageHeader, Pill } from '@/ui/display';
import { PO_TONES } from '../fournisseurs/shared';
import { SEARCH_PERMISSIONS } from './permissions';

export const metadata: Metadata = { title: 'Recherche' };

const LIMIT = 6;
const row = 'flex min-h-11 items-center justify-between gap-3 rounded-sm px-2 py-1.5 no-underline hover:bg-steel-100';
const HINT = 'Un numéro (commande, intervention, facture, reçu, devis, bon de commande…), le bon de commande d’un client, un nom, un téléphone, un SKU ou une immatriculation.';

/** Mention du bon de commande client quand c'est lui qui correspond à la recherche. */
function PoTag({ po, q }: { po: string | null | undefined; q: string }) {
  if (!po || !po.toLowerCase().includes(q.toLowerCase())) return null;
  return <span className="rounded-sm bg-yellow-100 px-1.5 py-0.5 font-mono text-xs text-yellow-900">BC client {po}</span>;
}

function Section({ title, total, more, children }: { title: string; total: number; more?: string; children: ReactNode }) {
  return (
    <Card title={`${title} (${total})`} action={more && total > LIMIT ? <Link href={more as Route} className="text-sm">Tout voir</Link> : undefined}>
      <ul>{children}</ul>
    </Card>
  );
}

/**
 * Recherche globale du back-office (barre du haut, Ctrl K), selon les droits de chacun.
 * 1. Un numéro émis par nous ouvre directement sa fiche (ou la fiche parente d'un document).
 * 2. Un numéro de bon de commande client rassemble d'abord la commande, l'intervention et la facture qui le citent.
 * 3. Sinon, résultats par type : commandes, interventions, devis, factures, clients, produits, achats, retours, paiements.
 */
export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const actor = await requireStaff(...SEARCH_PERMISSIONS);
  const q = (await searchParams).q?.trim().slice(0, 100) ?? '';
  if (!q) return <><PageHeader title="Recherche" /><EmptyState icon={SearchX} title="Que cherchez-vous ?">{HINT}</EmptyState></>;

  const direct = await findByNumber(actor, q);
  if (direct) redirect(direct as Route);

  const workshop = can(actor, 'interventions.manage', 'interventions.assigned');
  const [folder, orderList, interventionList, quoteList, invoiceList, customerList, productList, poList, returnList, paymentList] = await Promise.all([
    findByCustomerPurchaseOrder(actor, q),
    can(actor, 'orders.read') ? listOrders(actor, { tab: 'toutes', q }, LIMIT) : null,
    workshop ? listInterventions(actor, { view: 'toutes', q, pageSize: LIMIT }) : null,
    can(actor, 'quotes.read') ? listQuotes(actor, { view: 'tous', q, pageSize: LIMIT }) : null,
    can(actor, 'invoices.read') ? listInvoices(actor, { q, pageSize: LIMIT }) : null,
    can(actor, 'customers.read') ? listCustomers(actor, { q, pageSize: LIMIT }) : null,
    can(actor, 'catalog.read') ? listProducts(actor, { q, pageSize: LIMIT }) : null,
    can(actor, 'purchasing.read', 'purchasing.manage') ? listPurchaseOrders(actor, { view: 'tous', q, pageSize: LIMIT }) : null,
    can(actor, 'orders.read') ? listReturns(actor, { view: 'tous', q }) : null,
    can(actor, 'payments.read') ? listPayments(actor, { q }, LIMIT) : null,
  ]);
  const enc = encodeURIComponent(q);

  const sections = [
    orderList && orderList.total > 0 && (
      <Section key="o" title="Commandes" total={orderList.total} more={`/admin/commandes?vue=toutes&q=${enc}`}>
        {orderList.rows.map((o) => (
          <li key={o.id}><Link href={`/admin/commandes/${o.id}` as Route} className={row}>
            <span className="flex flex-col gap-0.5"><span className="font-mono font-semibold">{o.number}</span><span className="text-xs text-steel-500">{o.contactName} · {formatDateTime(o.placedAt)}</span><PoTag po={o.purchaseOrderNumber} q={q} /></span>
            <span className="flex items-center gap-2"><span className="tabular-nums">{fcfa(o.grandTotal)}</span><Pill tone={ORDER_STATUS_TONES[o.status]}>{ORDER_STATUS_LABELS[o.status]}</Pill></span>
          </Link></li>
        ))}
      </Section>
    ),
    interventionList && interventionList.total > 0 && (
      <Section key="i" title="Interventions" total={interventionList.total} more={`/admin/interventions?vue=toutes&q=${enc}`}>
        {interventionList.rows.map((i) => (
          <li key={i.id}><Link href={`/admin/interventions/${i.id}` as Route} className={row}>
            <span className="flex flex-col gap-0.5"><span className="font-mono font-semibold">{i.number}</span><span className="text-xs text-steel-500">{i.contactName}{i.vehicleText ? ` · ${i.vehicleText}` : ''} · {formatDate(i.checkedInAt)}</span><PoTag po={i.purchaseOrderNumber} q={q} /></span>
            <Pill tone={PHASE_TONES[i.phase]}>{PHASES[i.phase]}</Pill>
          </Link></li>
        ))}
      </Section>
    ),
    quoteList && quoteList.total > 0 && (
      <Section key="d" title="Devis" total={quoteList.total} more={`/admin/devis?vue=tous&q=${enc}`}>
        {quoteList.rows.map((d) => (
          <li key={d.id}><Link href={`/admin/devis/${d.id}` as Route} className={row}>
            <span className="flex flex-col"><span className="font-mono font-semibold">{d.number}</span><span className="text-xs text-steel-500">{d.contactName}{d.vehicleText ? ` · ${d.vehicleText}` : ''}</span></span>
            <span className="flex items-center gap-2"><span className="tabular-nums">{fcfa(d.grandTotal)}</span><Pill tone={QUOTE_TONES[d.status]}>{QUOTE_STATUSES[d.status]}</Pill></span>
          </Link></li>
        ))}
      </Section>
    ),
    invoiceList && invoiceList.count > 0 && (
      <Section key="f" title="Factures" total={invoiceList.count} more={`/admin/factures?q=${enc}`}>
        {invoiceList.rows.map((f) => (
          <li key={f.id}><a href={`/api/documents/facture/${f.id}`} target="_blank" rel="noopener" className={row}>
            <span className="flex flex-col gap-0.5"><span className="font-mono font-semibold">{f.number}</span><span className="text-xs text-steel-500">{f.customerName}{f.reference ? ` · ${f.reference}` : ''}</span><PoTag po={f.purchaseOrderNumber} q={q} /></span>
            <span className="tabular-nums">{fcfa(f.grandTotal)}</span>
          </a></li>
        ))}
      </Section>
    ),
    customerList && customerList.total > 0 && (
      <Section key="c" title="Clients" total={customerList.total} more={`/admin/clients?q=${enc}`}>
        {customerList.rows.map((c) => (
          <li key={c.id}><Link href={`/admin/clients/${c.id}` as Route} className={row}>
            <span className="flex flex-col"><span className="font-semibold">{c.companyName ?? c.name}</span><span className="text-xs text-steel-500">{[c.phone, c.email].filter(Boolean).join(' · ') || '—'}</span></span>
            <span className="text-sm text-steel-700">{c.vehicles} véhicule(s)</span>
          </Link></li>
        ))}
      </Section>
    ),
    productList && productList.total > 0 && (
      <Section key="p" title="Produits" total={productList.total} more={`/admin/produits?q=${enc}`}>
        {productList.rows.map((p) => (
          <li key={p.id}><Link href={`/admin/produits/${p.id}` as Route} className={row}>
            <span className="flex flex-col"><span className="font-semibold">{p.name}</span><span className="font-mono text-xs text-steel-500">{p.sku}</span></span>
            <span className="text-sm text-steel-700">{p.available} dispo</span>
          </Link></li>
        ))}
      </Section>
    ),
    poList && poList.total > 0 && (
      <Section key="a" title="Achats fournisseurs" total={poList.total} more={`/admin/achats?vue=tous&q=${enc}`}>
        {poList.rows.map((a) => (
          <li key={a.id}><Link href={`/admin/achats/${a.id}` as Route} className={row}>
            <span className="flex flex-col"><span className="font-mono font-semibold">{a.number}</span><span className="text-xs text-steel-500">{a.supplierName} · {formatDate(a.orderedAt ?? a.createdAt)}</span></span>
            <span className="flex items-center gap-2"><span className="tabular-nums">{fcfa(a.totalAmount)}</span><Pill tone={PO_TONES[a.status]}>{PO_STATUSES[a.status]}</Pill></span>
          </Link></li>
        ))}
      </Section>
    ),
    returnList && returnList.length > 0 && (
      <Section key="r" title="Retours" total={returnList.length} more={`/admin/retours?vue=tous&q=${enc}`}>
        {returnList.slice(0, LIMIT).map((r) => (
          <li key={r.id}><Link href={`/admin/retours/${r.id}` as Route} className={row}>
            <span className="flex flex-col"><span className="font-mono font-semibold">{r.number}</span><span className="text-xs text-steel-500">Commande {r.orderNumber} · {r.customerName}</span></span>
            <Pill tone={RETURN_TONES[r.status]}>{RETURN_STATUS_LABELS[r.status]}</Pill>
          </Link></li>
        ))}
      </Section>
    ),
    paymentList && paymentList.total > 0 && (
      <Section key="y" title="Paiements" total={paymentList.total} more={`/admin/paiements?q=${enc}`}>
        {paymentList.rows.map((y) => (
          <li key={y.id}><Link href={(y.orderId ? `/admin/commandes/${y.orderId}` : `/admin/paiements?q=${encodeURIComponent(y.reference)}`) as Route} className={row}>
            <span className="flex flex-col"><span className="font-mono font-semibold">{y.reference}</span><span className="text-xs text-steel-500">{y.orderNumber ? `Commande ${y.orderNumber}` : 'Facture d’atelier'}{y.customer ? ` · ${y.customer}` : ''}</span></span>
            <span className="flex items-center gap-2"><span className="tabular-nums">{fcfa(y.amount)}</span><Pill tone={PAYMENT_RECORD_STATUS_TONES[y.status]}>{PAYMENT_RECORD_STATUS_LABELS[y.status]}</Pill></span>
          </Link></li>
        ))}
      </Section>
    ),
  ].filter(Boolean);

  return (
    <>
      <PageHeader title="Recherche" subtitle={<>Résultats pour « {q} »</>} />
      {folder.length > 0 && (
        <Card title={`Bon de commande client « ${folder[0]!.purchaseOrderNumber} »`} className="border-yellow-500">
          <p className="text-sm text-steel-700">{[...new Set(folder.map((d) => d.customer))].join(', ')} · {folder.length} document(s) citent ce bon de commande.</p>
          <ul className="flex flex-col divide-y divide-steel-100">
            {folder.map((d) => {
              const content = (
                <>
                  <span className="flex flex-col"><span className="text-xs font-semibold tracking-wider text-steel-500 uppercase">{PURCHASE_ORDER_DOC_LABELS[d.kind]}</span><span className="flex items-center gap-1.5 font-mono font-semibold">{d.external && <FileText size={14} aria-hidden="true" />}{d.number}</span></span>
                  <span className="flex flex-col items-end text-sm"><span className="tabular-nums">{d.amount !== null ? fcfa(d.amount) : ''}</span><span className="text-steel-500">{formatDate(d.date)}</span></span>
                </>
              );
              return (
                <li key={`${d.kind}-${d.id}`}>
                  {d.href && d.external ? <a href={d.href} target="_blank" rel="noopener" className={row}>{content}</a>
                    : d.href ? <Link href={d.href as Route} className={row}>{content}</Link> : <span className={row}>{content}</span>}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      {sections.length ? <div className="grid items-start gap-5 xl:grid-cols-2">{sections}</div>
        : !folder.length && <EmptyState icon={SearchX} title="Aucun résultat">{HINT}</EmptyState>}
    </>
  );
}
