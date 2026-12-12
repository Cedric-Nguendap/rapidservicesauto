import type { Metadata } from 'next';
import Link from 'next/link';
import type { Route } from 'next';
import { notFound } from 'next/navigation';
import { listStaffWithPermission } from '@/modules/identity';
import { requireStaff } from '@/modules/identity/session';
import {
  DELIVERY_STATUS_LABELS, DELIVERY_STATUS_TONES, FULFILLMENT_LABELS, getOrderForStaff, ORDER_STATUS_LABELS, ORDER_STATUS_TONES, PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS, PAYMENT_STATUS_TONES,
} from '@/modules/sales';
import { can } from '@/platform/rbac';
import { Card, DataTable, Details, fcfa, formatDateTime, PageHeader, Pill } from '@/ui/display';
import { ActionButton, ActionForm, CheckboxField, SelectField, SubmitButton, TextField } from '@/ui/form';
import {
  assignDriverAction, cancelOrderAction, collectPaymentAction, completeDeliveryAction, completePickupAction, failDeliveryAction, orderStepAction,
} from '../actions';

export const metadata: Metadata = { title: 'Commande' };

const COLLECT = [{ value: 'cash_counter', label: 'Espèces' }, { value: 'card_terminal', label: 'Carte (TPE)' }, { value: 'bank_transfer', label: 'Virement' }, { value: 'other', label: 'Autre' }];

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireStaff('orders.read');
  const order = await getOrderForStaff(actor, (await params).id);
  if (!order) notFound();
  const manage = can(actor, 'orders.manage');
  const collect = can(actor, 'payments.collect');
  const fields = { orderId: order.id };
  const unpaid = order.paymentStatus === 'unpaid';
  const drivers = order.delivery && manage ? await listStaffWithPermission('deliveries.assigned') : [];
  const address = order.shippingAddress;
  const cancellable = manage && unpaid && ['pending_payment', 'confirmed', 'preparing', 'ready_for_pickup'].includes(order.status);

  return (
    <>
      <PageHeader title={<span className="font-mono">{order.number}</span>} subtitle={
        <span className="flex flex-wrap items-center gap-2">
          <Pill tone={ORDER_STATUS_TONES[order.status]}>{ORDER_STATUS_LABELS[order.status]}</Pill>
          <Pill tone={PAYMENT_STATUS_TONES[order.paymentStatus]}>{PAYMENT_STATUS_LABELS[order.paymentStatus]}</Pill>
          <span>{FULFILLMENT_LABELS[order.fulfillmentMethod]} · {PAYMENT_METHOD_LABELS[order.paymentMethod]} · passée le {formatDateTime(order.placedAt)}</span>
        </span>
      } />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="flex flex-col gap-5">
          <Card title="Articles">
            <DataTable rows={order.items} rowKey={(i) => i.id} columns={[
              { header: 'Article', primary: true, cell: (i) => <span className="flex flex-col"><span className="font-semibold">{i.productName}</span><span className="font-mono text-xs text-steel-500">{i.sku}{i.availability !== 'stock' && ' · sur commande'}</span></span> },
              { header: 'Qté', align: 'right', cell: (i) => i.quantity },
              { header: 'Prix', align: 'right', cell: (i) => fcfa(i.unitPrice) },
              { header: 'Total', align: 'right', cell: (i) => <span className="font-semibold">{fcfa(i.lineTotal)}</span> },
            ]} />
            <Details items={[
              ['Sous-total', fcfa(order.subtotal)], ['Remise', order.discountTotal > 0n ? `−${fcfa(order.discountTotal)} (${order.couponCode})` : null],
              ['Livraison', order.fulfillmentMethod === 'delivery' ? fcfa(order.shippingTotal) : null], ['Total TTC', <strong key="t">{fcfa(order.grandTotal)}</strong>],
              ['Dont taxe', order.taxIncluded > 0n ? fcfa(order.taxIncluded) : null], ['Payé', fcfa(order.amountPaid)],
            ]} />
          </Card>
          <Card title="Historique">
            <ol className="flex flex-col gap-3 border-l-2 border-steel-200 pl-4">
              {order.history.map((h) => (
                <li key={h.id} className="text-sm">
                  <span className="font-semibold">{ORDER_STATUS_LABELS[h.toStatus]}</span> · {formatDateTime(h.createdAt)}
                  <span className="text-steel-500"> · {h.by ?? (h.actorType === 'job' ? 'Automatique' : 'Client')}</span>
                  {h.reason && <p className="text-steel-700">{h.reason}</p>}
                </li>
              ))}
            </ol>
          </Card>
          {order.payments.length > 0 && (
            <Card title="Paiements">
              <DataTable rows={order.payments} rowKey={(p) => p.id} columns={[
                { header: 'Référence', primary: true, cell: (p) => <span className="font-mono">{p.reference}</span> },
                { header: 'Moyen', cell: (p) => PAYMENT_METHOD_LABELS[p.method] },
                { header: 'Montant', align: 'right', cell: (p) => fcfa(p.amount) },
                { header: 'Encaissé par', cell: (p) => p.collectedBy ?? '—' },
                { header: 'Le', cell: (p) => formatDateTime(p.completedAt ?? p.createdAt) },
              ]} />
            </Card>
          )}
        </div>

        <div className="flex flex-col gap-5">
          <Card title="Actions">
            {order.status === 'confirmed' && manage && <ActionButton action={orderStepAction} fields={{ ...fields, step: 'preparing' }} variant="primary" size="md">Commencer la préparation</ActionButton>}
            {order.status === 'preparing' && manage && order.fulfillmentMethod === 'pickup' && (
              <ActionButton action={orderStepAction} fields={{ ...fields, step: 'ready' }} variant="primary" size="md">Prête au retrait (envoie le code)</ActionButton>
            )}
            {order.delivery && manage && ['pending', 'assigned', 'failed'].includes(order.delivery.status) && !['completed', 'cancelled'].includes(order.status) && (
              <ActionForm action={assignDriverAction} success="toast" className="flex-row items-end gap-2">
                <input type="hidden" name="orderId" value={order.id} />
                <SelectField label="Livreur" name="driverUserId" className="flex-1" defaultValue={order.delivery.driverUserId ?? ''} options={[{ value: '', label: 'Aucun' }, ...drivers.map((d) => ({ value: d.id, label: d.name }))]} />
                <SubmitButton variant="neutral" size="md">Affecter</SubmitButton>
              </ActionForm>
            )}
            {order.status === 'preparing' && order.delivery?.driverUserId && can(actor, 'orders.manage', 'deliveries.manage') && (
              <ActionButton action={orderStepAction} fields={{ ...fields, step: 'dispatch' }} variant="primary" size="md">Départ en livraison (envoie le code)</ActionButton>
            )}
            {order.status === 'ready_for_pickup' && manage && (
              <ActionForm action={completePickupAction} success="toast">
                <input type="hidden" name="orderId" value={order.id} />
                <TextField label="Code de retrait donné par le client" name="code" inputMode="numeric" maxLength={6} autoComplete="off" required />
                {unpaid && <SelectField label={`Encaissement de ${fcfa(order.grandTotal)}`} name="collect" options={COLLECT} hint="Obligatoire : la commande n’est pas payée." />}
                <SubmitButton>Remettre au client</SubmitButton>
              </ActionForm>
            )}
            {order.status === 'shipped' && can(actor, 'orders.manage', 'deliveries.manage') && (
              <div className="flex flex-col gap-4">
                <ActionForm action={completeDeliveryAction} success="toast">
                  <input type="hidden" name="orderId" value={order.id} />
                  <TextField label="Code de remise" name="code" inputMode="numeric" maxLength={6} autoComplete="off" />
                  {unpaid && <CheckboxField name="collected" label={`${fcfa(order.grandTotal)} encaissés par le livreur`} />}
                  <SubmitButton variant="secondary" size="sm">Valider la livraison</SubmitButton>
                </ActionForm>
                <ActionForm action={failDeliveryAction} success="toast" className="border-t border-steel-100 pt-4">
                  <input type="hidden" name="orderId" value={order.id} />
                  <TextField label="Motif de l’échec" name="reason" placeholder="Client absent, adresse introuvable…" required />
                  <SubmitButton variant="outline" size="sm">Signaler un échec</SubmitButton>
                </ActionForm>
              </div>
            )}
            {unpaid && collect && !['cancelled', 'completed', 'shipped', 'ready_for_pickup'].includes(order.status) && (
              <ActionForm action={collectPaymentAction} success="toast" className="flex-row items-end gap-2 border-t border-steel-100 pt-4">
                <input type="hidden" name="orderId" value={order.id} />
                <SelectField label={`Encaisser ${fcfa(order.grandTotal)}`} name="method" className="flex-1" options={COLLECT} />
                <SubmitButton variant="neutral" size="md">Encaisser</SubmitButton>
              </ActionForm>
            )}
            {cancellable && (
              <details className="border-t border-steel-100 pt-3">
                <summary className="cursor-pointer text-sm font-semibold text-danger-700">Annuler la commande</summary>
                <ActionForm action={cancelOrderAction} success="toast" className="pt-3" confirm="Annuler la commande ? Le stock sera libéré et le client prévenu.">
                  <input type="hidden" name="orderId" value={order.id} />
                  <TextField label="Motif (envoyé au client)" name="reason" required />
                  <SubmitButton variant="danger" size="sm">Confirmer l’annulation</SubmitButton>
                </ActionForm>
              </details>
            )}
            {['completed', 'cancelled'].includes(order.status) && <p className="text-sm text-steel-500">Aucune action : commande {ORDER_STATUS_LABELS[order.status].toLowerCase()}.</p>}
            {!['completed', 'cancelled'].includes(order.status) && order.paymentStatus !== 'unpaid' && order.status !== 'cancelled' && order.paymentStatus !== 'paid' && (
              <p className="text-sm text-steel-500">Paiement en cours de confirmation.</p>
            )}
          </Card>
          <Card title="Client" action={<Link href={`/admin/clients/${order.customerId}` as Route} className="text-sm">Fiche client</Link>}>
            <Details items={[['Nom', order.contactName], ['Téléphone', <a key="p" href={`tel:${order.contactPhone}`}>{order.contactPhone}</a>], ['E-mail', order.contactEmail], ['Message', order.customerNote]]} />
          </Card>
          {order.delivery && address && (
            <Card title="Livraison" action={<Pill tone={DELIVERY_STATUS_TONES[order.delivery.status]}>{DELIVERY_STATUS_LABELS[order.delivery.status]}</Pill>}>
              <address className="text-sm not-italic">
                {address.recipientName} · {address.phone}<br />{[address.street, address.district, address.city].filter(Boolean).join(', ')}
                {address.landmark && <><br />Repère : {address.landmark}</>}{address.additionalInfo && <><br />{address.additionalInfo}</>}
              </address>
              <Details items={[['Zone', address.zoneName], ['Livreur', order.delivery.driver], ['Tentatives', String(order.delivery.attemptCount)], ['Dernier échec', order.delivery.failureReason]]} />
            </Card>
          )}
          {order.reservedUntil && unpaid && order.status !== 'cancelled' && (
            <p className="text-sm text-steel-700">Réservation jusqu’au {formatDateTime(order.reservedUntil)} : sans paiement, la commande sera annulée automatiquement.</p>
          )}
        </div>
      </div>
    </>
  );
}
