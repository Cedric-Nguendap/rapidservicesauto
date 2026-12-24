/** Entretiens à prévoir (rappels) : règles pures. Les dates d'échéance sont des jours calendaires « AAAA-MM-JJ ». */
import { formatNumber } from '@/platform/money';

export const MAINTENANCE_STATUSES = ['planned', 'reminded', 'done', 'cancelled'] as const;
export type MaintenanceStatus = (typeof MAINTENANCE_STATUSES)[number];

export const MAINTENANCE_STATUS_LABELS: Record<MaintenanceStatus, string> = {
  planned: 'Prévu',
  reminded: 'Rappel envoyé',
  done: 'Réalisé',
  cancelled: 'Annulé',
};

/** Rappels encore à suivre (affichés au client comme « à prévoir »). */
export const OPEN_MAINTENANCE: MaintenanceStatus[] = ['planned', 'reminded'];

/** Un rappel en retard de plus de ce nombre de jours n'est plus envoyé (le client a vraisemblablement fait l'entretien ailleurs). */
export const STALE_AFTER_DAYS = 30;

const DAY = 86_400_000;
const toDay = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
export const isoDay = (date: Date) => date.toISOString().slice(0, 10);

export interface MaintenanceInput {
  task: string;
  dueDate: string;
  dueMileage?: number | null;
}

/** Contrôle d'une échéance saisie : message d'erreur, ou `null`. */
export function checkMaintenance(input: MaintenanceInput, today: string): string | null {
  if (!input.task.trim()) return 'Indiquez l’entretien à prévoir.';
  if (input.task.trim().length > 160) return 'Libellé trop long (160 caractères maximum).';
  // Aller-retour : rejette aussi les dates inexistantes (30 février) que Date accepte en les décalant.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate) || Number.isNaN(toDay(input.dueDate)) || isoDay(new Date(toDay(input.dueDate))) !== input.dueDate) {
    return 'Date d’échéance invalide.';
  }
  if (toDay(input.dueDate) <= toDay(today)) return 'L’échéance doit être dans le futur.';
  if (toDay(input.dueDate) > toDay(today) + 5 * 366 * DAY) return 'Échéance trop lointaine (5 ans maximum).';
  if (input.dueMileage != null && (!Number.isInteger(input.dueMileage) || input.dueMileage <= 0 || input.dueMileage > 2_000_000)) return 'Kilométrage invalide.';
  return null;
}

/** Fenêtre d'envoi : échéance dans les `daysBefore` prochains jours, sans dépasser le retard toléré. */
export function reminderWindow(today: string, daysBefore: number): { from: string; to: string } {
  return {
    from: isoDay(new Date(toDay(today) - STALE_AFTER_DAYS * DAY)),
    to: isoDay(new Date(toDay(today) + daysBefore * DAY)),
  };
}

/** Libellé envoyé au client : « vidange (avant 15 000 km) ». */
export const reminderTask = (task: string, dueMileage: number | null) =>
  dueMileage ? `${task} (ou à ${formatNumber(dueMileage)} km)` : task;
