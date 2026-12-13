import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getReturnableOrder } from '@/modules/sales';
import { Alert, fcfa } from '@/ui/display';
import { ActionForm, SubmitButton, TextArea, TextField } from '@/ui/form';
import { getCartOwner } from '../../../context';
import { requestReturnAction } from '../../actions';

export const metadata: Metadata = { title: 'Demander un retour', robots: { index: false, follow: false } };

/** Demande de retour d'articles d'une commande remise (compte client ou lien de suivi). */
export default async function ReturnRequestPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ t?: string }> }) {
  const [{ number }, { t }] = await Promise.all([params, searchParams]);
  const { customerId } = await getCartOwner();
  const order = await getReturnableOrder(decodeURIComponent(number), { customerId, token: t ?? null });
  if (!order) notFound();
  const orderHref = `/commande/${order.number}${t ? `?t=${t}` : ''}`;
  const items = order.items.filter((i) => i.returnable > 0);

  return (
    <div className="container-rsa flex max-w-2xl flex-col gap-6 py-8 lg:py-12">
      <p className="text-sm"><Link href={orderHref as Route}>← Commande {order.number}</Link></p>
      <h1 className="font-display text-4xl font-bold text-blue-900 uppercase">Demander un retour</h1>
      <p className="text-steel-700">Indiquez les articles et la quantité à retourner. Nous étudions votre demande et vous répondons par e-mail ou SMS avant que vous ne rapportiez les pièces au garage.</p>
      {!items.length ? (
        <Alert tone="info" title="Aucun article à retourner">Tous les articles de cette commande font déjà l’objet d’un retour.</Alert>
      ) : (
        <ActionForm action={requestReturnAction} className="flex flex-col gap-4 rounded-sm border border-steel-200 bg-white p-6">
          <input type="hidden" name="orderId" value={order.id} />
          <input type="hidden" name="orderNumber" value={order.number} />
          <input type="hidden" name="token" value={t ?? ''} />
          <ul className="flex flex-col divide-y divide-steel-100">
            {items.map((i) => (
              <li key={i.id} className="flex flex-wrap items-end justify-between gap-3 py-3">
                <span className="flex min-w-0 flex-col">
                  <span className="font-semibold">{i.variantLabel ? `${i.productName} — ${i.variantLabel}` : i.productName}</span>
                  <span className="text-xs text-steel-500"><span className="font-mono">{i.sku}</span> · {fcfa(i.unitPrice)} · jusqu’à {i.returnable}</span>
                </span>
                <TextField label={`Quantité à retourner : ${i.productName}`} name={`qty:${i.id}`} type="number" min={0} max={i.returnable} defaultValue={0} className="w-36" />
              </li>
            ))}
          </ul>
          <TextArea label="Raison du retour" name="reason" rows={3} required hint="Par ex. : pièce ne correspondant pas à mon véhicule, article défectueux…" />
          <SubmitButton className="self-start" pendingLabel="Envoi…">Envoyer la demande</SubmitButton>
        </ActionForm>
      )}
    </div>
  );
}
