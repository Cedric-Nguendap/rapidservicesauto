import type { Metadata } from 'next';
import { FileText, MapPin, Phone } from 'lucide-react';
import { requireStaff } from '@/modules/identity/session';
import { DELIVERY_STATUS_LABELS, DELIVERY_STATUS_TONES, listMyDeliveries } from '@/modules/sales';
import { getSetting } from '@/platform/settings';
import { EmptyState, fcfa, PageHeader, Pill } from '@/ui/display';
import { ActionButton, ActionForm, CheckboxField, SubmitButton, TextField } from '@/ui/form';
import { deliveredAction, departAction, failedAction } from './actions';

export const metadata: Metadata = { title: 'Mes livraisons' };

export default async function MyRoutePage() {
  const actor = await requireStaff('deliveries.assigned');
  const [rows, codeRequired] = await Promise.all([listMyDeliveries(actor), getSetting('fulfillment.delivery_code_required')]);
  const todo = rows.filter((r) => r.status === 'assigned' || r.status === 'in_transit');
  const done = rows.filter((r) => !todo.includes(r));
  return (
    <>
      <PageHeader title="Mes livraisons" subtitle={`${todo.length} à faire`} />
      {!todo.length && <EmptyState title="Aucune livraison à faire">Les commandes qui vous sont affectées apparaîtront ici.</EmptyState>}
      <ul className="flex flex-col gap-4">
        {todo.map((r) => (
          <li key={r.id} className="flex flex-col gap-4 rounded-sm border border-steel-200 bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <span className="font-mono text-lg font-bold">{r.number}</span>
              <Pill tone={DELIVERY_STATUS_TONES[r.status]}>{DELIVERY_STATUS_LABELS[r.status]}</Pill>
            </div>
            {r.address && (
              <p className="flex gap-2 text-sm"><MapPin size={18} className="mt-0.5 flex-none text-blue-600" aria-hidden="true" />
                <span><strong>{r.address.recipientName}</strong> · {r.address.zoneName}<br />{[r.address.street, r.address.district, r.address.city].filter(Boolean).join(', ')}
                  {r.address.landmark && <><br />Repère : {r.address.landmark}</>}{r.address.additionalInfo && <><br />{r.address.additionalInfo}</>}</span>
              </p>
            )}
            <a href={`tel:${r.address?.phone ?? r.contactPhone}`} className="flex min-h-11 items-center gap-2 font-semibold"><Phone size={18} aria-hidden="true" />{r.address?.phone ?? r.contactPhone}</a>
            {r.customerNote && <p className="rounded-sm bg-steel-50 p-3 text-sm">« {r.customerNote} »</p>}
            <a href={`/api/documents/bon-de-livraison/${r.orderId}`} target="_blank" rel="noopener" className="flex min-h-11 items-center gap-2 font-semibold">
              <FileText size={18} strokeWidth={1.75} aria-hidden="true" />Bon de livraison à faire signer (PDF)
            </a>
            <p className="text-sm">{r.amountDue > 0n ? <>À encaisser : <strong className="text-lg">{fcfa(r.amountDue)}</strong></> : r.paymentStatus === 'unpaid' ? 'Vente à crédit : rien à encaisser.' : 'Déjà payée : rien à encaisser.'}</p>
            {r.status === 'assigned' && <ActionButton action={departAction} fields={{ orderId: r.orderId }} variant="primary" size="lg" className="w-full">Je pars livrer</ActionButton>}
            {r.status === 'in_transit' && (
              <>
                <ActionForm action={deliveredAction} success="toast" className="border-t border-steel-100 pt-4">
                  <input type="hidden" name="orderId" value={r.orderId} />
                  {codeRequired && <TextField label="Code donné par le client" name="code" inputMode="numeric" maxLength={6} autoComplete="off" required />}
                  {r.amountDue > 0n && <CheckboxField name="collected" label={`J’ai encaissé ${fcfa(r.amountDue)}`} />}
                  <SubmitButton size="lg" className="w-full">Livrée</SubmitButton>
                </ActionForm>
                <details>
                  <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-danger-700">Impossible de livrer</summary>
                  <ActionForm action={failedAction} success="toast">
                    <input type="hidden" name="orderId" value={r.orderId} />
                    <TextField label="Motif" name="reason" placeholder="Client absent, adresse introuvable…" required />
                    <SubmitButton variant="outline">Signaler</SubmitButton>
                  </ActionForm>
                </details>
              </>
            )}
          </li>
        ))}
      </ul>
      {done.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="font-display text-xl font-bold uppercase">Dernières 24 h</h2>
          <ul className="flex flex-col gap-1 text-sm">{done.map((r) => <li key={r.id}><span className="font-mono">{r.number}</span> · {DELIVERY_STATUS_LABELS[r.status]}{r.failureReason && r.status === 'failed' && ` (${r.failureReason})`} · <a href={`/api/documents/bon-de-livraison/${r.orderId}`} target="_blank" rel="noopener">bon de livraison</a></li>)}</ul>
        </section>
      )}
    </>
  );
}
