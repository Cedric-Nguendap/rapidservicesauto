import type { Route } from 'next';
import Link from 'next/link';
import { Wrench } from 'lucide-react';
import type { vehicleHistory } from '@/modules/interventions';
import { CUSTOMER_PHASES, PHASES } from '@/modules/interventions';
import { Card, EmptyState, fcfa, formatDate, Pill } from '@/ui/display';
import { PHASE_TONES } from './interventions';
import { formatNumber } from '@/platform/money';

type History = NonNullable<Awaited<ReturnType<typeof vehicleHistory>>>;

/**
 * Carnet d'entretien d'un véhicule : une carte par passage à l'atelier, du plus récent au plus ancien.
 * `staff` : libellés internes et liens vers le back-office ; sinon, vue client.
 */
export function VehicleHistory({ history, staff }: { history: History; staff: boolean }) {
  if (!history.entries.length) {
    return <EmptyState title="Aucun passage à l’atelier" icon={Wrench}>Les interventions réalisées sur ce véhicule apparaîtront ici.</EmptyState>;
  }
  return (
    <ol className="flex flex-col gap-4">
      {history.entries.map((e) => (
        <li key={e.id}>
          <Card title={formatDate(e.checkedInAt)}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Link href={(staff ? `/admin/interventions/${e.id}` : `/interventions/${e.number}`) as Route} className="font-mono">{e.number}</Link>
              <Pill tone={PHASE_TONES[e.phase]}>{staff ? PHASES[e.phase] : CUSTOMER_PHASES[e.phase]}</Pill>
            </div>
            {e.mileageIn !== null && <p className="text-sm text-steel-700">{formatNumber(e.mileageIn)} km à l’entrée</p>}
            {e.reportedProblem && <p className="text-sm whitespace-pre-line"><span className="font-semibold">Motif : </span>{e.reportedProblem}</p>}
            {e.tasks.length > 0 && (
              <div className="text-sm"><p className="font-semibold">Travaux réalisés</p><ul className="list-disc pl-5">{e.tasks.map((t, n) => <li key={n}>{t}</li>)}</ul></div>
            )}
            {e.parts.length > 0 && (
              <div className="text-sm"><p className="font-semibold">Pièces posées</p><ul className="list-disc pl-5">{e.parts.map((p, n) => <li key={n}>{p.quantity} × {p.description}</li>)}</ul></div>
            )}
            {e.observations && <p className="text-sm whitespace-pre-line"><span className="font-semibold">Observations : </span>{e.observations}</p>}
            {e.invoiceNumber && e.invoiceTotal !== null && (
              <p className="text-sm">
                {staff && e.invoiceId
                  ? <a href={`/api/documents/facture/${e.invoiceId}`} target="_blank" rel="noopener" className="font-mono">Facture {e.invoiceNumber}</a>
                  : <span className="font-mono">Facture {e.invoiceNumber}</span>} · {fcfa(e.invoiceTotal)}
              </p>
            )}
          </Card>
        </li>
      ))}
    </ol>
  );
}
