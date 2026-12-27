import type { Metadata } from 'next';
import Link from 'next/link';
import type { Route } from 'next';
import { notFound } from 'next/navigation';
import { Download, FileText } from 'lucide-react';
import { creditableAmount, invoicesEnabled, listOrderDocuments } from '@/modules/billing';
import { listStaffWithPermission } from '@/modules/identity';
import { requireStaff } from '@/modules/identity/session';
import {
  orderDue, onlinePaymentAvailable, DELIVERY_STATUS_LABELS, DELIVERY_STATUS_TONES, FULFILLMENT_LABELS, getOrderForStaff, getReturnableOrder, listReturnsForOrder, ORDER_STATUS_LABELS, ORDER_STATUS_TONES, PAYMENT_METHOD_LABELS, RETURN_STATUS_LABELS, paymentLabel, paymentTone,
} from '@/modules/sales';
import { RETURN_TONES } from '@/app/_shared/returns';
import { createReturnAction } from '../../retours/actions';
import { invoiceFollowupAction, remindInvoiceAction } from '../../interventions/actions';
import { MobileMoneyRequest } from '../../_components/mobile-money-request';
import { listRefundsForPayments, PAYMENT_RECORD_STATUS_LABELS, PAYMENT_RECORD_STATUS_TONES, REFUND_STATUS_LABELS, failureLabel } from '@/modules/payments';
import { priceBasis, taxBreakdown } from '@/platform/money/tax';
import { can } from '@/platform/rbac';
import { Breadcrumbs, Alert, Card, DataTable, Details, fcfa, formatDate, formatDateTime, PageHeader, Pill } from '@/ui/display';
import { buttonClass } from '@/ui/button';
import { ActionButton, ActionForm, CheckboxField, SelectField, SubmitButton, TextField } from '@/ui/form';
import {
  assignDriverAction, cancelOrderAction, checkPaymentAction, collectPaymentAction, completeDeliveryAction, completePickupAction, failDeliveryAction, orderStepAction,
  collectCreditOrderAction, creditNoteAction, requestOrderMobileMoneyAction, invoiceOrderAction, orderPurchaseOrderAction, refundOrderAction,
} from '../actions';

export const metadata: Metadata = { title: 'Commande' };

const COLLECT = [{ value: 'cash_counter', label: 'Espèces' }, { value: 'card_terminal', label: 'Carte (TPE)' }, { value: 'bank_transfer', label: 'Virement' }, { value: 'other', label: 'Autre' }];

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireStaff('orders.read');
  const order = await getOrderForStaff(actor, (await params).id);
  if (!order) notFound();
  const tax = taxBreakdown({ grandTotal: order.grandTotal, taxTotal: order.taxIncluded, taxRateBps: order.taxRateBps, pricesIncludeTax: order.pricesIncludeTax });
  const manage = can(actor, 'orders.manage');
  const collect = can(actor, 'payments.collect');
  const fields = { orderId: order.id };
  const unpaid = order.paymentStatus === 'unpaid';
  const due = orderDue(order);
  // Encaissement possible tant que la commande n'est pas remise (la remise encaisse le reste) ni en livraison.
  const payable = unpaid && collect && due > 0n && !['cancelled', 'completed', 'shipped'].includes(order.status);
  // Vente à crédit : remise sans encaissement, facture émise à la remise puis réglée plus tard.
  const onAccount = order.paymentMethod === 'on_account';
  const credit = order.credit;
  const drivers = order.delivery && manage ? await listStaffWithPermission('deliveries.assigned') : [];
  const address = order.shippingAddress;
  const cancellable = manage && ['unpaid', 'refunded'].includes(order.paymentStatus) && ['pending_payment', 'confirmed', 'preparing', 'ready_for_pickup'].includes(order.status);
  const refundList = await listRefundsForPayments(order.payments.map((p) => p.id));
  const refundable = order.amountPaid - order.amountRefunded - refundList.filter((r) => r.status === 'requested' || r.status === 'submitted').reduce((s, r) => s + r.amount, 0n);
  const canRefund = can(actor, 'payments.manage') && refundable > 0n;
  const [documents, billingOn, returns, returnableOrder, onlineOn] = await Promise.all([
    listOrderDocuments(order.id), invoicesEnabled(), listReturnsForOrder(order.id),
    manage && order.status === 'completed' ? getReturnableOrder(order.number, { actor }) : null,
    collect ? onlinePaymentAvailable() : false,
  ]);
  const receiptOf = new Map(documents.receipts.map((r) => [r.paymentId, r]));
  const manageInvoices = can(actor, 'invoices.manage');
  const invoiceable = manageInvoices && billingOn && !documents.invoice && order.status !== 'cancelled' && ['paid', 'partially_refunded'].includes(order.paymentStatus);
  const creditable = documents.invoice ? creditableAmount(documents.invoice.grandTotal, documents.invoice.credited) : 0n;
  const uncredited = documents.invoice && order.amountRefunded > documents.invoice.credited;
  // Bon de livraison (ou de retrait) : dès que la commande est confirmée, à imprimer et faire signer à la remise.
  const noteLabel = order.fulfillmentMethod === 'delivery' ? 'bon de livraison' : 'bon de retrait';
  const hasNote = !['pending_payment', 'cancelled'].includes(order.status);
  const docLink = (kind: string, id: string, label: string) => (
    <a href={`/api/documents/${kind}/${id}`} target="_blank" rel="noopener" className="inline-flex items-center gap-1.5 font-mono font-semibold"><FileText size={16} strokeWidth={1.75} aria-hidden="true" />{label}</a>
  );

  return (
    <>
      <Breadcrumbs items={[{ label: 'Commandes', href: '/admin/commandes' }, { label: order.number }]} />
      <PageHeader title={<span className="font-mono">{order.number}</span>} subtitle={
        <span className="flex flex-wrap items-center gap-2">
          <Pill tone={ORDER_STATUS_TONES[order.status]}>{ORDER_STATUS_LABELS[order.status]}</Pill>
          <Pill tone={paymentTone(order)}>{paymentLabel(order)}</Pill>
          <span>{FULFILLMENT_LABELS[order.fulfillmentMethod]} · {PAYMENT_METHOD_LABELS[order.paymentMethod]} · passée le {formatDateTime(order.placedAt)}</span>
        </span>
      }>
        {hasNote && (
          <>
            <a href={`/api/documents/bon-de-livraison/${order.id}`} target="_blank" rel="noopener" className={buttonClass('outline', 'md')}>
              <FileText size={18} strokeWidth={1.75} aria-hidden="true" />Imprimer le {noteLabel}
            </a>
            <a href={`/api/documents/bon-de-livraison/${order.id}?telecharger=1`} download className={buttonClass('secondary', 'md')}>
              <Download size={18} strokeWidth={1.75} aria-hidden="true" />Télécharger (PDF)
            </a>
          </>
        )}
      </PageHeader>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="flex flex-col gap-5">
          <Card title="Articles">
            <DataTable rows={order.items} rowKey={(i) => i.id} columns={[
              { header: 'Article', primary: true, cell: (i) => <span className="flex flex-col"><span className="font-semibold">{i.productName}</span><span className="font-mono text-xs text-steel-500">{i.sku}{i.availability !== 'stock' && ' · sur commande'}</span></span> },
              { header: 'Qté', align: 'right', cell: (i) => i.quantity },
              { header: `Prix${priceBasis(order)}`, align: 'right', cell: (i) => fcfa(i.unitPrice) },
              { header: `Total${priceBasis(order)}`, align: 'right', cell: (i) => <span className="font-semibold">{fcfa(i.lineTotal)}</span> },
            ]} />
            <Details items={[
              ['Sous-total', fcfa(order.subtotal)], ['Remise', order.discountTotal > 0n ? `−${fcfa(order.discountTotal)} (${order.couponCode})` : null],
              ['Livraison', order.fulfillmentMethod === 'delivery' ? fcfa(order.shippingTotal) : null],
              ...tax.before.map(([label, amount]): [string, string] => [label, fcfa(amount)]), [tax.totalLabel, <strong key="t">{fcfa(order.grandTotal)}</strong>],
              ...tax.after.map(([label, amount]): [string, string] => [label, fcfa(amount)]), ['Payé', fcfa(order.amountPaid)],
            ]} />
          </Card>
          {(returns.length > 0 || returnableOrder) && (
            <Card title="Retours">
              {returns.length > 0 && (
                <ul className="flex flex-col divide-y divide-steel-100">
                  {returns.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                      <Link href={`/admin/retours/${r.id}` as Route} className="font-mono font-semibold">{r.number}</Link>
                      <span className="text-steel-500">{formatDateTime(r.createdAt)}</span>
                      <Pill tone={RETURN_TONES[r.status]}>{RETURN_STATUS_LABELS[r.status]}</Pill>
                    </li>
                  ))}
                </ul>
              )}
              {returnableOrder && returnableOrder.items.some((i) => i.returnable > 0) && (
                <details className="mt-3">
                  <summary className="cursor-pointer font-semibold text-blue-700">Enregistrer un retour pour le client</summary>
                  <ActionForm action={createReturnAction} success="toast" resetOnSuccess className="mt-3 flex flex-col gap-3">
                    <input type="hidden" name="orderId" value={order.id} />
                    {returnableOrder.items.filter((i) => i.returnable > 0).map((i) => (
                      <TextField key={i.id} label={`${i.productName} (jusqu’à ${i.returnable})`} name={`qty:${i.id}`} type="number" min={0} max={i.returnable} defaultValue={0} />
                    ))}
                    <TextField label="Motif" name="reason" required />
                    <SubmitButton variant="secondary" className="self-start" pendingLabel="Enregistrement…">Enregistrer le retour</SubmitButton>
                  </ActionForm>
                </details>
              )}
            </Card>
          )}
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
                { header: 'Référence', primary: true, cell: (p) => <span className="font-mono whitespace-nowrap">{p.reference}</span> },
                { header: 'Moyen', cell: (p) => PAYMENT_METHOD_LABELS[p.method] },
                { header: 'Montant', align: 'right', cell: (p) => fcfa(p.amount) },
                { header: 'Statut', cell: (p) => (
                  <span className="flex flex-col gap-1">
                    <Pill tone={PAYMENT_RECORD_STATUS_TONES[p.status]}>{PAYMENT_RECORD_STATUS_LABELS[p.status]}</Pill>
                    {p.status === 'failed' && <span className="text-xs text-danger-700">{failureLabel(p.failureCode)}</span>}
                    {['initiated', 'submitted', 'pending'].includes(p.status) && p.provider === 'pawapay' && <ActionButton action={checkPaymentAction} fields={{ paymentId: p.id }} variant="link">Vérifier maintenant</ActionButton>}
                  </span>
                ) },
                { header: 'Par, le', cell: (p) => <span className="flex flex-col text-sm">{p.collectedBy ?? (p.provider === 'pawapay' ? 'Mobile Money' : '—')}<span className="whitespace-nowrap text-steel-500">{formatDateTime(p.completedAt ?? p.createdAt)}</span></span> },
                { header: 'Reçu', cell: (p) => { const r = receiptOf.get(p.id); return r ? <span className="whitespace-nowrap">{docLink('recu', r.id, r.number)}</span> : '—'; } },
              ]} />
            </Card>
          )}
          {(refundList.length > 0 || canRefund) && (
            <Card title="Remboursements">
              {refundList.length > 0 && (
                <DataTable rows={refundList} rowKey={(r) => r.id} columns={[
                  { header: 'Référence', primary: true, cell: (r) => <span className="font-mono">{r.reference}</span> },
                  { header: 'Montant', align: 'right', cell: (r) => fcfa(r.amount) },
                  { header: 'Statut', cell: (r) => <span>{REFUND_STATUS_LABELS[r.status]}{r.failureCode && <span className="text-xs text-danger-700"> · {r.failureCode}</span>}</span> },
                  { header: 'Motif', cell: (r) => r.reason },
                  { header: 'Par', cell: (r) => r.by ?? '—' },
                ]} />
              )}
              {canRefund && (
                <ActionForm action={refundOrderAction} success="toast" confirm="Confirmer le remboursement ?" className="sm:flex-row sm:items-end">
                  <input type="hidden" name="orderId" value={order.id} />
                  <TextField label="Montant (FCFA)" name="amount" inputMode="numeric" defaultValue={refundable.toString()} required className="sm:w-48" />
                  <TextField label="Motif" name="reason" required className="flex-1" />
                  <SubmitButton variant="outline" size="md">Rembourser</SubmitButton>
                </ActionForm>
              )}
              <p className="text-xs text-steel-500">Mobile Money : remboursé sur le numéro d’origine via l’opérateur. Espèces ou carte : rendez l’argent au comptoir, le remboursement est enregistré tel quel.</p>
            </Card>
          )}
          <Card title="Documents">
            {documents.receipts.length + (documents.invoice ? 1 : 0) === 0 && <p className="text-sm text-steel-500">Aucun document : le reçu est émis automatiquement à chaque paiement.</p>}
            <ul className="flex flex-col gap-2 text-sm">
              {documents.receipts.map((r) => <li key={r.id} className="flex justify-between gap-3">{docLink('recu', r.id, r.number)}<span className="tabular-nums">{fcfa(r.amount)} · {formatDateTime(r.issuedAt)}</span></li>)}
              {documents.invoice && <li className="flex justify-between gap-3">{docLink('facture', documents.invoice.id, documents.invoice.number)}<span className="tabular-nums">{fcfa(documents.invoice.grandTotal)} · {formatDateTime(documents.invoice.issuedAt)}</span></li>}
              {documents.creditNotes.map((n) => <li key={n.id} className="flex justify-between gap-3">{docLink('avoir', n.id, n.number)}<span className="tabular-nums">−{fcfa(n.amount)} · {n.reason}</span></li>)}
            </ul>
            {invoiceable && <ActionButton action={invoiceOrderAction} fields={fields} variant="secondary" size="sm" confirm="Émettre la facture ? Elle ne pourra plus être modifiée, seulement corrigée par un avoir.">Émettre la facture</ActionButton>}
            {!billingOn && !documents.invoice && <p className="text-xs text-steel-500">Facturation désactivée (Paramètres › Facturation) : seuls les reçus sont émis.</p>}
            {uncredited && <Alert tone="warning" title="Avoir à émettre">Le montant remboursé dépasse les avoirs émis sur la facture.</Alert>}
            {documents.invoice && manageInvoices && creditable > 0n && (
              <ActionForm action={creditNoteAction} success="toast" confirm="Émettre cet avoir ?" className="sm:flex-row sm:items-end">
                <input type="hidden" name="invoiceId" value={documents.invoice.id} />
                <TextField label="Montant de l’avoir (FCFA)" name="amount" inputMode="numeric" defaultValue={(uncredited ? order.amountRefunded - documents.invoice.credited : creditable).toString()} required className="sm:w-48" />
                <TextField label="Motif" name="reason" required className="flex-1" />
                <SubmitButton variant="outline" size="md">Émettre un avoir</SubmitButton>
              </ActionForm>
            )}
          </Card>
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
                {unpaid && !onAccount && <SelectField label={`Encaissement du reste : ${fcfa(due)}`} name="collect" options={COLLECT} hint="Obligatoire : la commande n’est pas entièrement payée." />}
                {unpaid && onAccount && collect && <SelectField label="Encaisser maintenant (facultatif)" name="collect" options={[{ value: '', label: 'Non : facture à régler plus tard' }, ...COLLECT]} hint="Vente à crédit : la facture est émise à la remise." />}
                <SubmitButton>Remettre au client</SubmitButton>
              </ActionForm>
            )}
            {order.status === 'shipped' && can(actor, 'orders.manage', 'deliveries.manage') && (
              <div className="flex flex-col gap-4">
                <ActionForm action={completeDeliveryAction} success="toast">
                  <input type="hidden" name="orderId" value={order.id} />
                  <TextField label="Code de remise" name="code" inputMode="numeric" maxLength={6} autoComplete="off" />
                  {unpaid && !onAccount && <CheckboxField name="collected" label={`${fcfa(due)} encaissés par le livreur`} />}
                  {unpaid && onAccount && <p className="text-sm text-steel-700">Vente à crédit : rien à encaisser, la facture est émise à la remise.</p>}
                  <SubmitButton variant="secondary" size="sm">Valider la livraison</SubmitButton>
                </ActionForm>
                <ActionForm action={failDeliveryAction} success="toast" className="border-t border-steel-100 pt-4">
                  <input type="hidden" name="orderId" value={order.id} />
                  <TextField label="Motif de l’échec" name="reason" placeholder="Client absent, adresse introuvable…" required />
                  <SubmitButton variant="outline" size="sm">Signaler un échec</SubmitButton>
                </ActionForm>
              </div>
            )}
            {payable && (
              <div className="flex flex-col gap-3 border-t border-steel-100 pt-4">
                <p className="flex flex-wrap justify-between gap-2 text-sm">
                  <span>Total {fcfa(order.grandTotal)}{order.amountPaid > 0n && <> · payé {fcfa(order.amountPaid)}</>}</span>
                  <strong className="tabular-nums">Reste {fcfa(due)}</strong>
                </p>
                <ActionForm key={due.toString()} action={collectPaymentAction} success="toast" className="flex flex-col gap-3">
                  <input type="hidden" name="orderId" value={order.id} />
                  <div className="grid grid-cols-2 gap-3">
                    <TextField label="Montant (FCFA)" name="amount" inputMode="numeric" defaultValue={due.toString()} readOnly={onAccount} />
                    <SelectField label="Moyen" name="method" options={COLLECT} />
                  </div>
                  <p className="text-xs text-steel-500">{onAccount ? 'Vente à crédit : paiement complet ici ; un acompte se règle sur la facture après la remise.' : 'Un montant inférieur au reste enregistre un acompte (reçu d’acompte).'}</p>
                  <SubmitButton variant="neutral" size="md" className="self-start">Encaisser</SubmitButton>
                </ActionForm>
                {onlineOn && <MobileMoneyRequest action={requestOrderMobileMoneyAction} fields={{ orderId: order.id }} phone={order.contactPhone} due={due} />}
              </div>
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
          {onAccount && (
            <Card title="Vente à crédit" action={credit ? <Pill tone={credit.due === 0n ? 'success' : credit.overdue ? 'danger' : 'warning'}>{credit.due === 0n ? 'Réglée' : credit.overdue ? 'En retard' : `Reste ${fcfa(credit.due)}`}</Pill> : <Pill tone="info">Sur compte</Pill>}>
              {!credit ? (
                <p className="text-sm text-steel-700">Le client paiera plus tard : la commande se remet sans encaissement et la facture est émise à la remise, avec l’échéance prévue sur sa fiche.</p>
              ) : (
                <>
                  <Details items={[
                    ['Facture', docLink('facture', credit.id, credit.number)],
                    ['Payé', fcfa(credit.paid)], ['Reste à payer', <strong key="d" className="tabular-nums">{fcfa(credit.due)}</strong>],
                    ['Échéance', credit.dueDate ? formatDate(new Date(`${credit.dueDate}T12:00:00Z`)) : '—'],
                    ...(credit.remindersSent > 0 ? [['Relances', `${credit.remindersSent}${credit.lastReminderAt ? `, la dernière le ${formatDateTime(credit.lastReminderAt)}` : ''}`] as [string, string]] : []),
                  ]} />
                  {credit.note && <p className="text-sm whitespace-pre-line text-steel-700">{credit.note}</p>}
                  {credit.due > 0n && collect && (
                    <ActionForm key={credit.due.toString()} action={collectCreditOrderAction} success="toast" className="flex flex-col gap-3 border-t border-steel-200 pt-3">
                      <input type="hidden" name="orderId" value={order.id} />
                      <div className="grid grid-cols-2 gap-3">
                        <TextField label="Montant (FCFA)" name="amount" inputMode="numeric" defaultValue={credit.due.toString()} />
                        <SelectField label="Moyen" name="method" options={COLLECT} />
                      </div>
                      <p className="text-xs text-steel-500">Un montant inférieur au reste enregistre un acompte.</p>
                      <SubmitButton size="md" variant="neutral" className="self-start">Encaisser</SubmitButton>
                    </ActionForm>
                  )}
                  {credit.due > 0n && collect && onlineOn && <MobileMoneyRequest action={requestOrderMobileMoneyAction} fields={{ orderId: order.id }} phone={order.contactPhone} due={credit.due} />}
                  {credit.due > 0n && collect && (
                    <details className="border-t border-steel-200 pt-3">
                      <summary className="cursor-pointer text-sm font-semibold text-blue-600">Échéance et relance</summary>
                      <ActionForm action={invoiceFollowupAction} success="toast" className="flex flex-col gap-3 pt-3">
                        <input type="hidden" name="invoiceId" value={credit.id} />
                        <TextField label="Échéance de paiement" name="dueDate" type="date" defaultValue={credit.dueDate ?? ''} className="sm:max-w-56" />
                        <TextField label="Accord avec le client" name="note" defaultValue={credit.note ?? ''} maxLength={500} />
                        <SubmitButton size="sm" variant="secondary" className="self-start">Enregistrer</SubmitButton>
                      </ActionForm>
                      <ActionButton action={remindInvoiceAction} fields={{ invoiceId: credit.id }} variant="link" confirm="Envoyer maintenant une relance de paiement au client ?">Relancer le client maintenant</ActionButton>
                    </details>
                  )}
                </>
              )}
            </Card>
          )}
          <Card title="Client" action={<Link href={`/admin/clients/${order.customerId}` as Route} className="text-sm">Fiche client</Link>}>
            <Details items={[['Nom', order.contactName], ['Téléphone', <a key="p" href={`tel:${order.contactPhone}`}>{order.contactPhone}</a>], ['E-mail', order.contactEmail], ['Message', order.customerNote], ['Bon de commande', order.purchaseOrderNumber]]} />
            {manage && !documents.invoice && order.status !== 'cancelled' && (
              <ActionForm action={orderPurchaseOrderAction} success="toast" className="flex flex-row flex-wrap items-end gap-2 border-t border-steel-200 pt-3">
                <input type="hidden" name="orderId" value={order.id} />
                <TextField label="N° de bon de commande du client" name="purchaseOrderNumber" defaultValue={order.purchaseOrderNumber ?? ''} maxLength={60} className="min-w-48 flex-1" />
                <SubmitButton size="sm" variant="secondary">Enregistrer</SubmitButton>
              </ActionForm>
            )}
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
