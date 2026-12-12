/** Règles des prestations du garage (pures). */

export const PRICING_TYPES = { fixed: 'Prix fixe', indicative: 'Prix indicatif (à partir de)', on_quote: 'Sur devis' } as const;
export type PricingType = keyof typeof PRICING_TYPES;

export const RESOURCE_TYPES = { lift: 'Pont élévateur', diagnostic_station: 'Poste de diagnostic', alignment_bench: 'Banc de parallélisme', generic: 'Poste polyvalent' } as const;
export type ResourceType = keyof typeof RESOURCE_TYPES;

export interface ServiceRules { pricingType: PricingType; price: bigint | null; durationMinutes: number | null; bookableOnline: boolean }

/** Cohérence d'une prestation : erreurs par champ, vide si valide. */
export function checkService(s: ServiceRules): Record<string, string> {
  const errors: Record<string, string> = {};
  if (s.pricingType !== 'on_quote' && (s.price === null || s.price <= 0n)) errors.price = 'Indiquez le prix';
  if (s.pricingType === 'on_quote' && s.price !== null) errors.price = 'Une prestation sur devis n’a pas de prix affiché';
  if (s.bookableOnline && !s.durationMinutes) errors.durationMinutes = 'Durée obligatoire pour la réservation en ligne';
  return errors;
}

/** Durée lisible : « 1 h 30 », « 45 min ». */
export function formatDuration(minutes: number | null): string | null {
  if (!minutes) return null;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h} h${m ? ` ${String(m).padStart(2, '0')}` : ''}` : `${m} min`;
}
