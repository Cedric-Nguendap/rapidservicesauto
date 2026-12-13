import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { getReturn, RETURN_STATUS_LABELS } from '@/modules/sales';
import { can } from '@/platform/rbac';
import { RETURN_TONES } from '@/app/_shared/returns';
import { Alert, Breadcrumbs, Card, DataTable, Details, fcfa, formatDateTime, PageHeader, Pill } from '@/ui/display';
import { ActionForm, SubmitButton, TextField } from '@/ui/form';
import { closeReturnAction, decideReturnAction, receiveReturnAction, refundReturnAction } from '../actions';

export const metadata: Metadata = { title: 'Retour' };

export default async function ReturnPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireStaff('orders.read');
  const { id } = await params;
  const r = /^[0-9a-f-]{36}$/i.test(id) ? await getReturn(actor, id) : null;
  if (!r) notFound();
  const manage = can(actor, 'orders.manage');
  const refundMax = r.value < r.refundable ? r.value : r.refundable;

  return (
    <>
      <Breadcrumbs items={[{ label: 'Retours', href: '/admin/retours' }, { label: r.number }]} />
      <PageHeader title={`Retour ${r.number}`} subtitle={
        <span className="flex flex-wrap items-center gap-2">
          Commande <Link href={`/admin/commandes/${r.order.id}` as Route} className="font-mono">{r.order.number}</Link> · {r.order.contactName}
          <Pill tone={RETURN_TONES[r.status]}>{RETURN_STATUS_LABELS[r.status]}</Pill>
        </span>
      } />
      {r.resolution && <Alert tone={r.status === 'rejected' ? 'danger' : 'info'} title="Réponse au client">{r.resolution}</Alert>}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex flex-col gap-5">
          <Card title="Articles retournés">
            <DataTable rows={r.lines} rowKey={(l) => l.id} columns={[
              { header: 'Article', primary: true, cell: (l) => <span className="flex flex-col"><span>{l.description}</span><span className="font-mono text-xs text-steel-500">{l.sku}</span></span> },
              { header: 'Quantité', cell: (l) => <span className="tabular-nums">{l.quantity}</span> },
              { header: 'Prix payé', cell: (l) => <span className="tabular-nums">{fcfa(l.unitPrice)}</span> },
              { header: 'Remis en stock', cell: (l) => (r.status === 'requested' || r.status === 'approved' ? '—' : <span className="tabular-nums">{l.restock}</span>) },
            ]} />
            <p className="flex justify-between bg-steel-100 p-3"><span>Valeur des articles</span><span className="font-display text-xl font-bold tabular-nums">{fcfa(r.value)}</span></p>
          </Card>

          {manage && r.status === 'requested' && (
            <Card title="Décision">
              <ActionForm action={decideReturnAction} success="toast" className="flex flex-col gap-3">
                <input type="hidden" name="id" value={r.id} />
                <TextField label="Message au client" name="note" hint="Obligatoire en cas de refus. Envoyé au client par e-mail et SMS." />
                <div className="flex flex-wrap gap-2">
                  <SubmitButton name="decision" value="approved">Accepter le retour</SubmitButton>
                  <SubmitButton name="decision" value="rejected" variant="danger">Refuser</SubmitButton>
                </div>
              </ActionForm>
            </Card>
          )}

          {manage && r.status === 'approved' && (
            <Card title="Réception des pièces">
              <p className="text-sm text-steel-700">Indiquez combien de pièces sont revendables : elles reviennent en stock. Les autres sont mises au rebut.</p>
              <ActionForm action={receiveReturnAction} success="toast" className="flex flex-col gap-3">
                <input type="hidden" name="id" value={r.id} />
                {r.lines.map((l) => (
                  <TextField key={l.id} label={`Remis en stock : ${l.description}`} name={`restock:${l.id}`} type="number" min={0} max={l.quantity} defaultValue={l.quantity} className="w-full sm:w-80" />
                ))}
                <SubmitButton className="self-start">Pièces reçues</SubmitButton>
              </ActionForm>
            </Card>
          )}

          {manage && r.status === 'received' && (
            <Card title="Solution">
              {can(actor, 'payments.manage') && refundMax > 0n && (
                <ActionForm action={refundReturnAction} success="toast" className="flex flex-row flex-wrap items-end gap-3">
                  <input type="hidden" name="id" value={r.id} />
                  <TextField label="Montant à rembourser (FCFA)" name="amount" inputMode="numeric" defaultValue={refundMax.toString()} required
                    hint={`Au plus ${fcfa(r.refundable)} encore remboursables sur la commande.`} />
                  <SubmitButton>Rembourser</SubmitButton>
                </ActionForm>
              )}
              <ActionForm action={closeReturnAction} success="toast" className="flex flex-row flex-wrap items-end gap-3 border-t border-steel-200 pt-4">
                <input type="hidden" name="id" value={r.id} />
                <TextField label="Sans remboursement : solution retenue" name="resolution" required hint="Échange, réparation, avoir… Envoyé au client." className="min-w-64 flex-1" />
                <SubmitButton variant="outline">Clôturer</SubmitButton>
              </ActionForm>
            </Card>
          )}
        </div>

        <Card title="Demande">
          <Details items={[
            ['Reçue le', formatDateTime(r.createdAt)],
            ['Motif', <span key="m" className="whitespace-pre-line">{r.reason}</span>],
            ['Client', [r.order.contactName, r.order.contactPhone].join(' · ')],
            ['Payé sur la commande', fcfa(r.order.amountPaid)],
            ['Déjà remboursé', fcfa(r.order.amountRefunded)],
            ...(r.refundAmount !== null ? [['Remboursé pour ce retour', fcfa(r.refundAmount)] as [string, string]] : []),
          ]} />
        </Card>
      </div>
    </>
  );
}
