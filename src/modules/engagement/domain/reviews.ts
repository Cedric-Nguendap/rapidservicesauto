/** Avis clients : règles pures (aucune dépendance à la base). */

export const REVIEW_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  pending: 'À modérer',
  approved: 'Publié',
  rejected: 'Refusé',
};

export const REVIEW_LIMITS = { title: 120, bodyMin: 10, body: 2000 } as const;

export interface ReviewInput {
  rating: number;
  title?: string | null;
  body: string;
}

/** Contrôle d'un avis saisi : renvoie le message d'erreur à afficher, ou `null`. */
export function checkReview(input: ReviewInput): string | null {
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) return 'Choisissez une note de 1 à 5 étoiles.';
  const body = input.body.trim();
  if (body.length < REVIEW_LIMITS.bodyMin) return `Votre avis doit faire au moins ${REVIEW_LIMITS.bodyMin} caractères.`;
  if (body.length > REVIEW_LIMITS.body) return `Votre avis ne doit pas dépasser ${REVIEW_LIMITS.body} caractères.`;
  if ((input.title?.trim().length ?? 0) > REVIEW_LIMITS.title) return `Le titre ne doit pas dépasser ${REVIEW_LIMITS.title} caractères.`;
  return null;
}

/** Nom affiché publiquement : prénom et initiale du nom (« Marie K. »), jamais le nom complet. */
export function publicName(name: string, anonymized: boolean): string {
  if (anonymized) return 'Client';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'Client';
  const [firstName, ...rest] = parts;
  const last = rest.at(-1);
  return last ? `${firstName} ${last[0]!.toUpperCase()}.` : firstName!;
}

export interface RatingSummary {
  count: number;
  /** Moyenne arrondie au dixième ; `null` sans avis. */
  average: number | null;
  /** Nombre d'avis par note, de 5 à 1 étoile. */
  distribution: { rating: number; count: number }[];
}

export function ratingSummary(ratings: number[]): RatingSummary {
  const count = ratings.length;
  const average = count ? Math.round((ratings.reduce((s, r) => s + r, 0) / count) * 10) / 10 : null;
  const distribution = [5, 4, 3, 2, 1].map((rating) => ({ rating, count: ratings.filter((r) => r === rating).length }));
  return { count, average, distribution };
}
