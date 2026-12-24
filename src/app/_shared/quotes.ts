import type { QuoteStatus } from '@/modules/quotes';
import type { Tone } from '@/ui/display';
import { formatNumber } from '@/platform/money';

/** Couleur de la pastille de statut d'un devis. */
export const QUOTE_TONES: Record<QuoteStatus, Tone> = {
  draft: 'neutral', sent: 'warning', accepted: 'success', rejected: 'danger', expired: 'neutral', cancelled: 'neutral', converted: 'info',
};

/** Quantité stockée « 1.50 » → « 1,5 ». */
export const formatQuantity = (q: string) => formatNumber(Number(q), { maximumFractionDigits: 2 });

/** Lien du PDF d'une version de devis (`t` : jeton du client). */
export const quotePdfHref = (revisionId: string, token?: string) => `/api/documents/devis/${revisionId}${token ? `?t=${token}` : ''}`;
