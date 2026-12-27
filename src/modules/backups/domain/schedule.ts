/**
 * Planification des sauvegardes, à l'heure du Gabon (UTC+1 toute l'année, sans heure d'été),
 * quel que soit le fuseau du serveur. Fonctions pures, partagées par le worker et l'écran d'administration.
 */
const OFFSET_MS = 3_600_000;
const DAY_MS = 86_400_000;

export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Nouvel essai après un échec, au plus MAX_ATTEMPTS fois par jour. */
export const RETRY_AFTER_MS = 30 * 60_000;
export const MAX_ATTEMPTS = 3;
/** Au-delà, une sauvegarde « en cours » est considérée comme interrompue (worker arrêté pendant l'opération). */
export const STALE_RUN_MS = 6 * 3_600_000;
/** Délai après lequel l'absence de sauvegarde réussie est signalée. */
export const LATE_AFTER_MS = 36 * 3_600_000;

/** Jour (AAAA-MM-JJ) à Libreville. */
export const localDay = (now: Date) => new Date(now.getTime() + OFFSET_MS).toISOString().slice(0, 10);

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const localMinutes = (now: Date) => {
  const shifted = new Date(now.getTime() + OFFSET_MS);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
};

/** Instant UTC de l'heure `time` (Libreville) du jour `day`. */
export const atLocal = (day: string, time: string) => new Date(`${day}T${time}:00+01:00`);

/** Sauvegarde du jour : planifiée (`scheduledFor` = aujourd'hui) ou manuelle lancée aujourd'hui. */
export interface Attempt {
  trigger: 'scheduled' | 'manual';
  status: 'running' | 'succeeded' | 'failed';
  startedAt: Date;
  finishedAt: Date | null;
}

/**
 * La sauvegarde du jour est faite (ou en cours) : une sauvegarde planifiée d'aujourd'hui, ou une sauvegarde
 * manuelle lancée après l'heure réglée, qui n'a pas échoué.
 */
export function coveredToday(now: Date, time: string, today: Attempt[]): boolean {
  const scheduledAt = atLocal(localDay(now), time).getTime();
  return today.some((a) => a.status !== 'failed' && (a.trigger === 'scheduled' || a.startedAt.getTime() >= scheduledAt));
}

/**
 * Jour à sauvegarder maintenant, ou null. L'heure réglée est atteinte, la sauvegarde du jour n'est ni faite ni
 * en cours, et après un échec on attend 30 minutes (3 essais planifiés par jour au plus).
 * Le worker arrêté à l'heure prévue rattrape la sauvegarde dès son redémarrage.
 */
export function dueDay(now: Date, time: string, today: Attempt[]): string | null {
  if (!TIME_PATTERN.test(time) || localMinutes(now) < minutesOf(time)) return null;
  if (coveredToday(now, time, today)) return null;
  const failures = today.filter((a) => a.trigger === 'scheduled' && a.status === 'failed');
  if (failures.length >= MAX_ATTEMPTS) return null;
  const last = failures.map((a) => a.finishedAt?.getTime() ?? 0).sort((a, b) => b - a)[0];
  if (last !== undefined && now.getTime() - last < RETRY_AFTER_MS) return null;
  return localDay(now);
}

/**
 * Prochaine sauvegarde planifiée : aujourd'hui à l'heure réglée si elle reste à faire, demain si elle est faite.
 * Heure passée et sauvegarde pas encore faite : `now` (elle part dans les prochaines minutes).
 */
export function nextRun(now: Date, time: string, today: Attempt[]): Date {
  if (coveredToday(now, time, today)) return atLocal(localDay(new Date(now.getTime() + DAY_MS)), time);
  const candidate = atLocal(localDay(now), time);
  return candidate.getTime() > now.getTime() ? candidate : now;
}

export type BackupHealth = 'disabled' | 'never' | 'ok' | 'late' | 'failed';

/** État affiché : désactivée, jamais réussie, à jour, en retard (plus de 36 h) ou dernier essai en échec. */
export function backupHealth(input: { enabled: boolean; lastSuccess: Date | null; lastStatus: Attempt['status'] | null; now: Date }): BackupHealth {
  if (!input.enabled) return 'disabled';
  if (input.lastStatus === 'failed') return 'failed';
  if (!input.lastSuccess) return 'never';
  return input.now.getTime() - input.lastSuccess.getTime() > LATE_AFTER_MS ? 'late' : 'ok';
}

/** « 1,4 Mo » */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '—';
  const units = ['o', 'Ko', 'Mo', 'Go', 'To'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: unit ? 1 : 0 }).format(value)} ${units[unit]}`;
}
