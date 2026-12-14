import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { Download, FileText } from 'lucide-react';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { getPurchaseOrder, PO_STATUSES } from '@/modules/purchasing';
import { can } from '@/platform/rbac';
import { Alert, Breadcrumbs, Card, DataTable, Details, fcfa, formatDate, formatDateTime, PageHeader, Pill } from '@/ui/display';
import { ActionButton, ActionForm, SubmitButton, TextField } from '@/ui/form';
import { buttonClass } from '@/ui/button';
import { closePurchaseOrderAction, deletePurchaseOrderDraftAction, receivePurchaseOrderAction } from '../../fournisseurs/actions';
import { PO_TONES } from '../../fournisseurs/shared';
import { PurchaseOrderEditor } from './po-editor';

export const metadata: Metadata = { title: 'Bon de commande' };

export default async function PurchaseOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireStaff('purchasing.read', 'purchasing.manage');
  const { id } = await params;
  const po = /^[0-9a-f-]{36}$/i.test(id) ? await getPurchaseOrder(actor, id) : null;
  if (!po) notFound();
  const manage = can(actor, 'purchasing.manage');
  const draft = po.status === 'draft';
  const awaiting = po.status === 'sent' || po.status === 'partially_received';

  return (
    <>
      <Breadcrumbs items={[{ label: 'Bons de commande', href: '/admin/achats' }, { label: po.number }]} />
      <PageHeader title={`Bon de commande ${po.number}`} subtitle={
        <span className="flex flex-wrap items-center gap-2">
          <Link href={`/admin/fournisseurs/${po.supplier.id}` as Route}>{po.supplier.name}</Link>
          <Pill tone={PO_TONES[po.status]}>{PO_STATUSES[po.status]}</Pill>
        </span>
      }>
        <a href={`/api/documents/bon-de-commande/${po.id}`} target="_blank" rel="noopener" className={buttonClass('outline', 'md')}>
          <FileText size={18} strokeWidth={1.75} aria-hidden="true" />Aperçu
        </a>
        <a href={`/api/documents/bon-de-commande/${po.id}?telecharger=1`} download={`${po.number}.pdf`} className={buttonClass('primary', 'md')}>
          <Download size={18} strokeWidth={1.75} aria-hidden="true" />Télécharger le PDF
        </a>
      </PageHeader>
      {po.closingNote && <Alert tone="info" title={po.status === 'cancelled' ? 'Annulé' : 'Clôturé'}>{po.closingNote}</Alert>}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex flex-col gap-5">
          {draft && manage ? (
            <Card title="Articles commandés">
              <PurchaseOrderEditor id={po.id} expectedAt={po.expectedAt} notes={po.notes}
                lines={po.lines.map((l) => ({ variantId: l.variantId, description: l.description, sku: l.sku, quantity: String(l.quantityOrdered), unitCost: l.unitCost.toString() }))} />
            </Card>
          ) : (
            <Card title="Articles commandés">
              <DataTable rows={po.lines} rowKey={(r) => r.id} empty="Aucun article." columns={[
                { header: 'Article', primary: true, cell: (r) => <span className="flex flex-col"><span>{r.description}</span><span className="font-mono text-xs text-steel-500">{r.sku}</span></span> },
                { header: 'Commandé', cell: (r) => <span className="tabular-nums">{r.quantityOrdered}</span> },
                { header: 'Reçu', cell: (r) => <span className="tabular-nums">{r.quantityReceived}</span> },
                { header: 'Coût unitaire', cell: (r) => <span className="tabular-nums">{fcfa(r.unitCost)}</span> },
                { header: 'Total', cell: (r) => <span className="font-semibold tabular-nums">{fcfa(r.lineTotal)}</span> },
              ]} />
              <p className="flex justify-between bg-steel-100 p-3"><span>Total du bon</span><span className="font-display text-xl font-bold tabular-nums">{fcfa(po.totalAmount)}</span></p>
            </Card>
          )}

          {awaiting && manage && (
            <Card title="Réceptionner la marchandise">
              <p className="text-sm text-steel-700">Saisissez ce qui est réellement arrivé : le stock augmente au coût d’achat du bon. Le reste reste attendu.</p>
              <ActionForm action={receivePurchaseOrderAction} success="toast" resetOnSuccess className="flex flex-col gap-3">
                <input type="hidden" name="id" value={po.id} />
                <ul className="flex flex-col divide-y divide-steel-100">
                  {po.lines.filter((l) => l.remaining > 0).map((l) => (
                    <li key={l.id} className="flex flex-wrap items-end justify-between gap-3 py-2">
                      <span className="flex min-w-0 flex-col"><span className="font-semibold">{l.description}</span><span className="text-xs text-steel-500">Reste à recevoir : {l.remaining}</span></span>
                      <TextField label={`Reçu : ${l.description}`} name={`qty:${l.id}`} type="number" min={0} max={l.remaining} defaultValue={l.remaining} className="w-32" />
                    </li>
                  ))}
                </ul>
                <TextField label="Remarque (colis abîmé, reliquat…)" name="notes" />
                <SubmitButton className="self-start" pendingLabel="Enregistrement…">Enregistrer la réception</SubmitButton>
              </ActionForm>
            </Card>
          )}

          {po.receipts.length > 0 && (
            <Card title={`Réceptions (${po.receipts.length})`}>
              <ol className="flex flex-col gap-3">
                {po.receipts.map((r) => (
                  <li key={r.id} className="rounded-sm bg-steel-100 p-3">
                    <p className="flex flex-wrap justify-between gap-2"><a href={`/api/documents/bon-de-reception/${r.id}`} target="_blank" rel="noopener" className="inline-flex items-center gap-1.5 font-mono font-semibold"><FileText size={16} strokeWidth={1.75} aria-hidden="true" />{r.number}</a><span className="text-sm text-steel-500">{formatDateTime(r.receivedAt)}{r.receivedByName ? ` · ${r.receivedByName}` : ''}</span></p>
                    <ul className="mt-1 text-sm">{r.lines.map((l) => <li key={l.id}>{l.quantity} × {l.description}</li>)}</ul>
                    {r.notes && <p className="mt-1 text-sm text-steel-700">{r.notes}</p>}
                  </li>
                ))}
              </ol>
            </Card>
          )}
        </div>

        <div className="flex flex-col gap-5">
          <Card title="Informations">
            <Details items={[
              ['Fournisseur', po.supplier.name],
              ['Contact', [po.supplier.contactName, po.supplier.phone].filter(Boolean).join(' · ') || null],
              ['Conditions', po.supplier.paymentTerms],
              ['Créé', `${formatDateTime(po.createdAt)}${po.createdByName ? ` par ${po.createdByName}` : ''}`],
              ['Envoyé le', po.orderedAt ? formatDateTime(po.orderedAt) : null],
              ['Livraison prévue', po.expectedAt ? formatDate(new Date(`${po.expectedAt}T12:00:00`)) : null],
              ['Notes', po.notes],
            ]} />
          </Card>
          {manage && (po.status === 'draft' || po.status === 'sent' || po.status === 'partially_received') && (
            <Card title={po.status === 'partially_received' ? 'Clôturer' : 'Annuler'}>
              <ActionForm action={closePurchaseOrderAction} success="toast" className="flex flex-col gap-3">
                <input type="hidden" name="id" value={po.id} />
                <input type="hidden" name="op" value={po.status === 'partially_received' ? 'close' : 'cancel'} />
                <TextField label="Motif" name="reason" required
                  hint={po.status === 'partially_received' ? 'Le reste ne sera pas livré : le bon passe « reçu ».' : 'Rien n’a encore été reçu.'} />
                <SubmitButton variant="danger" size="sm" className="self-start">{po.status === 'partially_received' ? 'Clôturer le bon' : 'Annuler le bon'}</SubmitButton>
              </ActionForm>
              {draft && (
                <div className="border-t border-steel-100 pt-4">
                  <p className="mb-2 text-sm text-steel-500">Un brouillon jamais envoyé peut aussi être effacé sans laisser de trace dans la liste.</p>
                  <ActionButton action={deletePurchaseOrderDraftAction} fields={{ id: po.id }} variant="danger"
                    confirm={`Supprimer le brouillon ${po.number} ? Ses lignes seront effacées.`}>
                    Supprimer le brouillon
                  </ActionButton>
                </div>
              )}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
