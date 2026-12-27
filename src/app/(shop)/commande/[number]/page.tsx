import type { Metadata } from 'next';
import Link from 'next/link';
import type { Route } from 'next';
import { notFound } from 'next/navigation';
import { Check, CircleX, FileText } from 'lucide-react';
import { listOrderDocuments } from '@/modules/billing';
import {
  customerCanCancel, customerReturnWindow, onlinePaymentAvailable, FULFILLMENT_LABELS, getOrderForCustomer, listReturnsForOrder, RETURN_STATUS_LABELS, ORDER_STATUS_LABELS, ORDER_STATUS_TONES, orderSteps, PAYMENT_METHOD_LABELS, paymentLabel, paymentTone,
} from '@/modules/sales';
import { RETURN_TONES } from '@/app/_shared/returns';
import { priceBasis, taxBreakdown } from '@/platform/money/tax';
import { ButtonLink } from '@/ui/button';
import { Alert, Card, Details, fcfa, formatDate, formatDateTime, Pill } from '@/ui/display';
import { BackButton } from '@/ui/back-button';
import { ActionButton } from '@/ui/form';
import { cn } from '@/ui/cn';
import { getCartOwner, getShopInfo } from '../../context';
import { cancelMyOrderAction } from '../actions';

export const metadata: Metadata = { title: 'Suivi de commande', robots: { index: false, follow: false } };

function CodeBlock({ label, code, hint }: { label: string; code: string; hint: string }) {
  return (
    <div className="chamfer flex flex-col gap-1 bg-yellow-500 p-5 text-blue-900">
      <span className="text-sm font-semibold tracking-wider uppercase">{label}</span>
      <span className="font-mono text-4xl font-bold tracking-[0.3em]">{code}</span>
      <span className="text-sm">{hint}</span>
    </div>
  );
}

export default async function OrderPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ t?: string; nouvelle?: string; paye?: string; retour?: string }> }) {
  const [{ number }, query] = await Promise.all([params, searchParams]);
  const { customerId } = await getCartOwner();
  const order = await getOrderForCustomer(decodeURIComponent(number), { customerId, token: query.t ?? null });
  if (!order) notFound();
  const tax = taxBreakdown({ grandTotal: order.grandTotal, taxTotal: order.taxIncluded, taxRateBps: order.taxRateBps, pricesIncludeTax: order.pricesIncludeTax });
  const [shop, documents, returns, returnWindow, onlineOn] = await Promise.all([getShopInfo(), listOrderDocuments(order.id), listReturnsForOrder(order.id), customerReturnWindow(order), onlinePaymentAvailable()]);
  const docUrl = (kind: string, id: string) => `/api/documents/${kind}/${id}?t=${order.token}`;
  const docs = [
    ...documents.receipts.map((r) => ({ id: r.id, href: docUrl('recu', r.id), label: `Reçu ${r.number}`, amount: r.amount })),
    ...(documents.invoice ? [{ id: documents.invoice.id, href: docUrl('facture', documents.invoice.id), label: `Facture ${documents.invoice.number}`, amount: documents.invoice.grandTotal }] : []),
    ...documents.creditNotes.map((n) => ({ id: n.id, href: docUrl('avoir', n.id), label: `Avoir ${n.number}`, amount: -n.amount })),
  ];
  const steps = orderSteps(order.fulfillmentMethod);
  const reached = new Set(order.history.map((h) => h.toStatus));
  const current = steps.findIndex((s) => s.status === order.status);
  const address = order.shippingAddress;

  return (
    <div className="container-rsa flex flex-col gap-6 py-6 lg:py-10">
      {query.paye && order.paymentStatus === 'paid' && (
        <Alert tone="success" title="Paiement reçu, merci !">Votre commande est confirmée. Votre reçu est disponible dans « Documents ».</Alert>
      )}
      {order.paymentMethod === 'mobile_money_online' && ['unpaid', 'pending'].includes(order.paymentStatus) && order.status !== 'cancelled' && (
        <Alert tone="warning" title={order.paymentStatus === 'pending' ? 'Paiement en cours de validation' : 'Commande en attente de paiement'}>
          <span className="mt-2 block"><ButtonLink href={`/commande/${order.number}/paiement${query.t ? `?t=${query.t}` : ''}`} size="sm">{order.paymentStatus === 'pending' ? 'Suivre le paiement' : `Payer ${fcfa(order.grandTotal - order.amountPaid)}`}</ButtonLink></span>
        </Alert>
      )}
      {order.paymentMethod !== 'mobile_money_online' && order.paymentMethod !== 'on_account' && order.paymentStatus === 'unpaid' && order.amountPaid > 0n && !['cancelled', 'completed'].includes(order.status) && (
        <Alert tone="info" title={`Acompte reçu : ${fcfa(order.amountPaid)}`}>
          Reste à payer : <strong>{fcfa(order.grandTotal - order.amountPaid)}</strong>, au garage, à la remise ou par Mobile Money.
          {onlineOn && <span className="mt-2 block"><ButtonLink href={`/commande/${order.number}/paiement${query.t ? `?t=${query.t}` : ''}`} size="sm">Payer {fcfa(order.grandTotal - order.amountPaid)} par Mobile Money</ButtonLink></span>}
        </Alert>
      )}
      {order.credit && order.credit.due > 0n && order.status !== 'cancelled' && (
        <Alert tone={order.credit.overdue ? 'danger' : 'warning'} title={`Reste à payer : ${fcfa(order.credit.due)}`}>
          Paiement différé, facture {order.credit.number}{order.credit.dueDate ? ` à régler avant le ${formatDate(new Date(`${order.credit.dueDate}T12:00:00Z`))}` : ''}.
          <span className="mt-2 block"><ButtonLink href={`/commande/${order.number}/paiement${query.t ? `?t=${query.t}` : ''}`} size="sm">Payer {fcfa(order.credit.due)} par Mobile Money</ButtonLink></span>
        </Alert>
      )}
      {query.retour && (
        <Alert tone="success" title={`Demande de retour ${query.retour} envoyée`}>Nous étudions votre demande et vous répondons par e-mail ou SMS. Ne rapportez les pièces qu’après notre accord.</Alert>
      )}
      {query.nouvelle && order.status !== 'cancelled' && (
        <Alert tone="success" title="Merci, votre commande est enregistrée">
          Un récapitulatif vous a été envoyé{order.contactEmail ? ' par e-mail et' : ''} par SMS. {customerId ? 'Retrouvez-la dans votre compte.' : 'Gardez ce lien : il vous permet de suivre votre commande.'}
        </Alert>
      )}
      <BackButton href={customerId ? '/compte/commandes' : '/suivi'} label={customerId ? 'Mes commandes' : 'Retour'} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-steel-500">Commande du {formatDateTime(order.placedAt)}</p>
          <h1 className="font-mono text-3xl font-bold text-blue-900 sm:text-4xl">{order.number}</h1>
        </div>
        <span className="flex gap-2"><Pill tone={ORDER_STATUS_TONES[order.status]}>{ORDER_STATUS_LABELS[order.status]}</Pill><Pill tone={paymentTone(order)}>{paymentLabel(order)}</Pill></span>
      </div>

      {order.status === 'cancelled' ? (
        <Alert tone="danger" title="Commande annulée">{order.cancelReason}</Alert>
      ) : (
        <ol className="grid grid-cols-4 gap-2" aria-label="Avancement de la commande">
          {steps.map((s, i) => {
            const done = i <= current || reached.has(s.status);
            return (
              <li key={s.status} aria-current={i === current ? 'step' : undefined} className="flex flex-col gap-2">
                <span className={cn('h-1.5 rounded-full', done ? 'bg-blue-600' : 'bg-steel-200')} />
                <span className={cn('flex items-center gap-1 text-xs font-semibold sm:text-sm', done ? 'text-blue-900' : 'text-steel-500')}>
                  {done && <Check size={14} aria-hidden="true" />}{s.label}
                </span>
              </li>
            );
          })}
        </ol>
      )}

      {order.pickupCode && <CodeBlock label="Code de retrait" code={order.pickupCode} hint="Donnez ce code au comptoir pour récupérer votre commande." />}
      {order.handoverCode && <CodeBlock label="Code de remise" code={order.handoverCode} hint="Donnez ce code au livreur uniquement quand vous avez reçu votre commande." />}
      {order.status === 'confirmed' && order.paymentStatus === 'unpaid' && order.reservedUntil && (
        <p className="text-sm text-steel-700">Articles réservés jusqu’au {formatDateTime(order.reservedUntil)}. Nous vous prévenons dès que la commande est {order.fulfillmentMethod === 'pickup' ? 'prête' : 'en route'}.</p>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Card title={`Articles (${order.items.reduce((n, i) => n + i.quantity, 0)})`}>
          <ul className="flex flex-col divide-y divide-steel-100">
            {order.items.map((i) => (
              <li key={i.id} className="flex justify-between gap-3 py-3 text-sm">
                <span className="min-w-0"><span className="font-semibold">{i.productName}</span><br /><span className="font-mono text-xs text-steel-500">{i.sku}</span> · {i.quantity} × {fcfa(i.unitPrice)}{priceBasis(order)}</span>
                <span className="font-semibold tabular-nums">{fcfa(i.lineTotal)}</span>
              </li>
            ))}
          </ul>
          <dl className="flex flex-col gap-2 border-t border-steel-200 pt-3 text-sm">
            <div className="flex justify-between"><dt>Sous-total{priceBasis(order)}</dt><dd className="tabular-nums">{fcfa(order.subtotal)}</dd></div>
            {order.discountTotal > 0n && <div className="flex justify-between text-success-700"><dt>Code {order.couponCode}</dt><dd className="tabular-nums">−{fcfa(order.discountTotal)}</dd></div>}
            <div className="flex justify-between"><dt>{FULFILLMENT_LABELS[order.fulfillmentMethod]}</dt><dd className="tabular-nums">{order.shippingTotal > 0n ? fcfa(order.shippingTotal) : 'Gratuit'}</dd></div>
            {tax.before.map(([label, amount]) => <div key={label} className="flex justify-between"><dt>{label}</dt><dd className="tabular-nums">{fcfa(amount)}</dd></div>)}
            <div className="flex items-baseline justify-between border-t border-steel-200 pt-2"><dt className="font-semibold">{tax.totalLabel}</dt><dd className="font-display text-2xl font-bold tabular-nums">{fcfa(order.grandTotal)}</dd></div>
            {tax.after.map(([label, amount]) => <div key={label} className="flex justify-between text-steel-500"><dt>{label}</dt><dd className="tabular-nums">{fcfa(amount)}</dd></div>)}
          </dl>
          {(returns.length > 0 || returnWindow.open) && (
            <div className="flex flex-col gap-2 border-t border-steel-200 pt-3">
              <p className="font-semibold">Retours</p>
              {returns.map((r) => (
                <p key={r.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span><span className="font-mono">{r.number}</span> · {formatDateTime(r.createdAt)}{r.resolution ? ` · ${r.resolution}` : ''}</span>
                  <Pill tone={RETURN_TONES[r.status]}>{RETURN_STATUS_LABELS[r.status]}</Pill>
                </p>
              ))}
              {returnWindow.open && returnWindow.until && (
                <span className="text-xs text-steel-500">Demande en ligne possible jusqu’au {formatDateTime(returnWindow.until)}.</span>
              )}
              {returnWindow.open && (
                <ButtonLink href={`/commande/${order.number}/retour${query.t ? `?t=${query.t}` : ''}` as Route} variant="outline" size="sm" className="self-start">Demander un retour</ButtonLink>
              )}
            </div>
          )}
        </Card>
        <div className="flex flex-col gap-5">
          <Card title={FULFILLMENT_LABELS[order.fulfillmentMethod]}>
            {address ? (
              <address className="text-sm not-italic">
                {address.recipientName} · {address.phone}<br />{[address.street, address.district, address.city].filter(Boolean).join(', ')}
                {address.landmark && <><br />Repère : {address.landmark}</>}<br /><span className="text-steel-500">Zone : {address.zoneName}</span>
                {order.delivery?.failureReason && order.delivery.status === 'failed' && <><br /><span className="text-danger-700">Dernière tentative : {order.delivery.failureReason}</span></>}
              </address>
            ) : (
              <Details items={[['Adresse', shop.address], ['Horaires', shop.hours]]} />
            )}
          </Card>
          <Card title="Paiement">
            <Details items={[['Moyen', PAYMENT_METHOD_LABELS[order.paymentMethod]], ['Statut', paymentLabel(order)],
              ...order.payments.filter((p) => p.status === 'completed').map((p): [string, React.ReactNode] => [`Paiement ${p.reference}`, fcfa(p.amount)])]} />
          </Card>
          {docs.length > 0 && (
            <Card title="Documents">
              <ul className="flex flex-col gap-1">
                {docs.map((d) => (
                  <li key={d.id}>
                    <a href={d.href} target="_blank" rel="noopener" className="flex min-h-11 items-center justify-between gap-3 rounded-sm px-2 text-sm font-semibold no-underline hover:bg-steel-100">
                      <span className="flex items-center gap-2"><FileText size={18} strokeWidth={1.75} aria-hidden="true" className="text-blue-600" />{d.label}</span>
                      <span className="tabular-nums text-steel-700">{d.amount < 0n ? '−' : ''}{fcfa(d.amount < 0n ? -d.amount : d.amount)}</span>
                    </a>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-steel-500">PDF à télécharger ou imprimer.</p>
            </Card>
          )}
          {customerCanCancel(order.status, order.paymentStatus) && (
            <ActionButton action={cancelMyOrderAction} fields={{ orderId: order.id, token: query.t ?? '' }} variant="outline" confirm="Annuler cette commande ? Les articles réservés seront remis en vente.">
              <CircleX size={16} aria-hidden="true" />Annuler la commande
            </ActionButton>
          )}
          <p className="text-sm text-steel-700">Une question ? <Link href={`/contact?commande=${order.number}` as Route}>Contactez-nous</Link> en indiquant le numéro de commande.</p>
        </div>
      </div>
    </div>
  );
}
