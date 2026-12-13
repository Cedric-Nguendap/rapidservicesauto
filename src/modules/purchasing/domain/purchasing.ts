/** Règles des achats (pures) : statuts des bons de commande, réception, proposition de réapprovisionnement. */

export const PO_STATUSES = {
  draft: 'Brouillon', sent: 'Envoyé', partially_received: 'Reçu en partie', received: 'Reçu', cancelled: 'Annulé',
} as const;
export type PoStatus = keyof typeof PO_STATUSES;

/** Statuts où l'on attend encore de la marchandise. */
export const AWAITING: PoStatus[] = ['sent', 'partially_received'];

export interface OrderedLine { id: string; quantityOrdered: number; quantityReceived: number }

/** Reste à recevoir d'une ligne. */
export const remaining = (l: Pick<OrderedLine, 'quantityOrdered' | 'quantityReceived'>) => l.quantityOrdered - l.quantityReceived;

/**
 * Vérifie une réception : quantités entières, jamais au-delà du reste à recevoir, au moins une ligne.
 * Renvoie les erreurs par ligne (identifiant → message) et un message global éventuel.
 */
export function checkReceipt(lines: readonly OrderedLine[], received: ReadonlyMap<string, number>): { errors: Record<string, string>; problem: string | null } {
  const errors: Record<string, string> = {};
  let total = 0;
  for (const [lineId, quantity] of received) {
    const line = lines.find((l) => l.id === lineId);
    if (!line) errors[lineId] = 'Ligne inconnue';
    else if (!Number.isInteger(quantity) || quantity < 0) errors[lineId] = 'Quantité invalide';
    else if (quantity > remaining(line)) errors[lineId] = `Au plus ${remaining(line)}`;
    else total += quantity;
  }
  if (Object.keys(errors).length) return { errors, problem: 'Quantités reçues invalides.' };
  return { errors, problem: total === 0 ? 'Indiquez au moins une quantité reçue.' : null };
}

/** Statut après une réception : tout reçu, ou en partie. */
export const statusAfterReceipt = (lines: readonly Pick<OrderedLine, 'quantityOrdered' | 'quantityReceived'>[]): PoStatus =>
  lines.every((l) => remaining(l) === 0) ? 'received' : 'partially_received';

/**
 * Quantité proposée pour réapprovisionner un article sous son seuil d'alerte :
 * de quoi remonter à deux fois le seuil, en tenant compte de ce qui est déjà commandé. Simple proposition, modifiable.
 */
export function suggestedQuantity(input: { available: number; threshold: number; incoming: number }): number {
  return Math.max(0, input.threshold * 2 - input.available - input.incoming);
}

/** Total d'un bon de commande. */
export const orderTotal = (lines: readonly { quantityOrdered: number; unitCost: bigint }[]) =>
  lines.reduce((s, l) => s + BigInt(l.quantityOrdered) * l.unitCost, 0n);

/** Code fournisseur normalisé : majuscules, chiffres et tirets. */
export const normalizeCode = (code: string) => code.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
