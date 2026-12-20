import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Wrench } from 'lucide-react';
import { requireStaff } from '@/modules/identity/session';
import { listInterventions, PHASES } from '@/modules/interventions';
import { can } from '@/platform/rbac';
import { PHASE_TONES } from '@/app/_shared/interventions';
import { EmptyState, formatDateTime, PageHeader, Pill } from '@/ui/display';

export const metadata: Metadata = { title: 'Mes interventions' };

/** Vue mécanicien, pensée pour le téléphone : les véhicules qui lui sont affectés, du plus ancien au plus récent. */
export default async function WorkshopPage() {
  const actor = await requireStaff('interventions.assigned', 'interventions.manage');
  if (!can(actor, 'interventions.assigned')) redirect('/admin/interventions'); // Un responsable suit tout l'atelier.
  const [current, ready] = await Promise.all([
    listInterventions(actor, { view: 'en_cours', pageSize: 50 }),
    listInterventions(actor, { view: 'prets', pageSize: 20 }),
  ]);
  const rows = [...current.rows, ...ready.rows];
  return (
    <>
      <PageHeader title="Mes interventions" subtitle={`${current.total} véhicule(s) en cours`} />
      {rows.length ? (
        <ul className="flex flex-col gap-3">
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={`/admin/interventions/${r.id}` as Route} className="chamfer flex flex-col gap-2 border border-steel-200 bg-white p-4 text-steel-900 no-underline hover:border-blue-600">
                <span className="flex items-start justify-between gap-3">
                  <span className="font-display text-xl font-bold uppercase">{r.vehicleText ?? r.number}</span>
                  <Pill tone={PHASE_TONES[r.phase]}>{PHASES[r.phase]}</Pill>
                </span>
                <span className="line-clamp-2 text-sm text-steel-700">{r.reportedProblem}</span>
                <span className="text-xs text-steel-500"><span className="font-mono">{r.number}</span> · reçu le {formatDateTime(r.checkedInAt)}{r.estimatedCompletionAt ? ` · fin estimée ${formatDateTime(r.estimatedCompletionAt)}` : ''}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="Aucune intervention" icon={Wrench}>Les véhicules qui vous sont affectés apparaîtront ici.</EmptyState>
      )}
    </>
  );
}
