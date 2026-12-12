/**
 * Périodes du tableau de bord, à l'heure de Libreville (UTC+1, sans heure d'été).
 * Fonctions pures : la date courante est toujours passée en paramètre.
 */
export const PERIODS = { jour: 'Aujourd’hui', '7j': '7 jours', '30j': '30 jours', '12m': '12 mois' } as const;
export type Period = keyof typeof PERIODS;
export const isPeriod = (value: string | undefined): value is Period => !!value && Object.hasOwn(PERIODS, value);
export const PERIOD_SHORT: Record<Period, string> = { jour: 'aujourd’hui', '7j': '7 j', '30j': '30 j', '12m': '12 mois' };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const OFFSET = HOUR; // Africa/Libreville

export const startOfLocalDay = (date: Date) => new Date(Math.floor((date.getTime() + OFFSET) / DAY) * DAY - OFFSET);

/** Période courante et période précédente de même durée (pour la comparaison). */
export function periodRange(period: Period, now: Date) {
  const to = now;
  const from = period === 'jour' ? startOfLocalDay(now) : new Date(now.getTime() - { '7j': 7, '30j': 30, '12m': 365 }[period] * DAY);
  const length = to.getTime() - from.getTime();
  return { from, to, prevFrom: new Date(from.getTime() - length), prevTo: from };
}

/** Évolution en pour cent, arrondie ; null si la période précédente est vide (comparaison sans objet). */
export function changePercent(current: bigint, previous: bigint): number | null {
  if (previous <= 0n) return null;
  return Math.round(Number(((current - previous) * 1000n) / previous) / 10);
}

/** Lundis (date locale AAAA-MM-JJ) des `count` dernières semaines, de la plus ancienne à la courante. */
export function lastWeekStarts(now: Date, count: number): string[] {
  const local = new Date(startOfLocalDay(now).getTime() + OFFSET); // minuit local exprimé en UTC
  const monday = new Date(local.getTime() - ((local.getUTCDay() + 6) % 7) * DAY);
  return Array.from({ length: count }, (_, i) => new Date(monday.getTime() - (count - 1 - i) * 7 * DAY).toISOString().slice(0, 10));
}
