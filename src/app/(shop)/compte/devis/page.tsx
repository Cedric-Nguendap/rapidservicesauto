import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { ClipboardCheck } from 'lucide-react';
import { formatValidUntil, listCustomerQuotes, QUOTE_STATUSES } from '@/modules/quotes';
import { QUOTE_TONES } from '@/app/_shared/quotes';
import { ButtonLink } from '@/ui/button';
import { EmptyState, fcfa, formatDate, Pill } from '@/ui/display';
import { requireCustomer } from '../../context';

export const metadata: Metadata = { title: 'Mes devis', robots: { index: false } };

export default async function MyQuotesPage() {
  const { customer } = await requireCustomer('/compte/devis');
  const list = await listCustomerQuotes(customer.id);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-4xl font-bold text-blue-900 uppercase">Mes devis</h1>
        {list.length > 0 && <ButtonLink href="/garage/devis" size="sm">Demander un devis</ButtonLink>}
      </div>
      {list.length ? (
        <ul className="flex flex-col gap-3">
          {list.map((q) => (
            <li key={q.id}>
              <Link href={`/devis/${q.number}` as Route} className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-steel-200 bg-white p-4 text-steel-900 no-underline hover:border-blue-600">
                <span className="flex flex-col">
                  <span className="font-semibold tabular-nums">{fcfa(q.grandTotal)}</span>
                  <span className="text-sm text-steel-700">
                    <span className="font-mono">{q.number}</span>{q.vehicleText ? ` · ${q.vehicleText}` : ''} · reçu le {formatDate(q.sentAt)}
                    {q.status === 'sent' && ` · valable jusqu’au ${formatValidUntil(q.validUntil)}`}
                  </span>
                </span>
                <Pill tone={q.status === 'draft' ? 'info' : QUOTE_TONES[q.status]}>{q.status === 'draft' ? 'Nouvelle version en préparation' : QUOTE_STATUSES[q.status]}</Pill>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="Aucun devis" icon={ClipboardCheck} action={<ButtonLink href="/garage/devis" size="sm">Demander un devis</ButtonLink>}>
          Les devis du garage apparaîtront ici, à accepter ou refuser en ligne.
        </EmptyState>
      )}
    </>
  );
}
