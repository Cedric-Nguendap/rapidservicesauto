/** Règles des retours (pures). */

export const RETURN_STATUS_LABELS = {
  requested: 'Demandé', approved: 'Accepté', rejected: 'Refusé', received: 'Reçu', refunded: 'Remboursé', closed: 'Clôturé',
} as const;
export type ReturnStatus = keyof typeof RETURN_STATUS_LABELS;

/** Demandes encore ouvertes : leurs quantités ne peuvent pas être redemandées. */
export const OPEN_RETURN_STATUSES: ReturnStatus[] = ['requested', 'approved'];

/** Transitions permises (la réception, le remboursement et la clôture passent par leurs cas d'usage dédiés). */
const NEXT: Record<ReturnStatus, ReturnStatus[]> = {
  requested: ['approved', 'rejected'], approved: ['received', 'rejected'], received: ['refunded', 'closed'], rejected: [], refunded: [], closed: [],
};
export const canMoveReturn = (from: ReturnStatus, to: ReturnStatus) => NEXT[from].includes(to);

export interface ReturnableItem { id: string; quantity: number; qtyReturned: number; pending: number }

/** Quantité encore retournable d'une ligne : achetée − déjà retournée − déjà demandée dans un retour ouvert. */
export const returnable = (i: ReturnableItem) => Math.max(0, i.quantity - i.qtyReturned - i.pending);

/** Contrôle d'une demande : au moins un article, quantités entières dans la limite retournable. */
export function checkReturnLines(items: readonly ReturnableItem[], lines: readonly { orderItemId: string; quantity: number }[]): string | null {
  const wanted = lines.filter((l) => l.quantity !== 0);
  if (!wanted.length) return 'Choisissez au moins un article à retourner.';
  for (const line of wanted) {
    const item = items.find((i) => i.id === line.orderItemId);
    if (!item) return 'Article absent de la commande.';
    if (!Number.isInteger(line.quantity) || line.quantity < 0) return 'Quantité invalide.';
    if (line.quantity > returnable(item)) return `Au plus ${returnable(item)} pour cet article.`;
  }
  return null;
}
