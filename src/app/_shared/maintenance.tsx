import type { ReactNode } from 'react';
import { CalendarClock } from 'lucide-react';
import type { listMaintenance, MaintenanceStatus } from '@/modules/interventions';
import { MAINTENANCE_STATUS_LABELS } from '@/modules/interventions';
import { Card, formatDate, Pill } from '@/ui/display';
import { formatNumber } from '@/platform/money';

export type MaintenanceRows = Awaited<ReturnType<typeof listMaintenance>>;

const TONES: Record<MaintenanceStatus, 'info' | 'warning' | 'success' | 'neutral'> = { planned: 'info', reminded: 'warning', done: 'success', cancelled: 'neutral' };
export const isOpenMaintenance = (r: MaintenanceRows[number]) => r.status === 'planned' || r.status === 'reminded';

/**
 * Entretiens à prévoir d'un véhicule. Vue client : seulement les échéances à suivre.
 * Vue équipe : toutes, avec leur statut, des actions par ligne (`actions`) et un pied (`footer`).
 */
export function MaintenanceCard({ rows, staff, actions, footer }: {
  rows: MaintenanceRows; staff: boolean; actions?: (row: MaintenanceRows[number]) => ReactNode; footer?: ReactNode;
}) {
  const visible = staff ? rows : rows.filter(isOpenMaintenance);
  if (!staff && !visible.length) return null;
  return (
    <Card title="Entretiens à prévoir">
      {visible.length ? (
        <ul className="flex flex-col divide-y divide-steel-100">
          {visible.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <span className="flex items-start gap-3">
                <CalendarClock size={20} strokeWidth={1.75} className="mt-0.5 flex-none text-blue-600" aria-hidden="true" />
                <span className="flex flex-col">
                  <span className="font-semibold">{r.task}</span>
                  <span className="text-sm text-steel-700">Avant le {formatDate(new Date(`${r.dueDate}T12:00:00Z`))}{r.dueMileage ? ` ou à ${formatNumber(r.dueMileage)} km` : ''}</span>
                </span>
              </span>
              {staff && <span className="flex flex-wrap items-center gap-2"><Pill tone={TONES[r.status]}>{MAINTENANCE_STATUS_LABELS[r.status]}</Pill>{actions?.(r)}</span>}
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-steel-500">Aucune échéance planifiée.</p>}
      {footer ?? (!staff && <p className="text-sm text-steel-700">Nous vous enverrons un rappel avant l’échéance si vous avez accepté nos messages (Mon compte → Communications).</p>)}
    </Card>
  );
}
