/** Historique d'un client (pur) : état de règlement de chaque prestation et filtres de la fiche client. */

/** Réglée, reste à payer, pas encore facturée (en cours), annulée. */
export type SettlementState = 'paid' | 'due' | 'open' | 'cancelled';

export const HISTORY_FILTERS = { tout: 'Tout', payees: 'Payées', impayees: 'Non payées' } as const;
export type HistoryFilter = keyof typeof HISTORY_FILTERS;
export const isHistoryFilter = (value: unknown): value is HistoryFilter => typeof value === 'string' && value in HISTORY_FILTERS;

/** « Non payées » regroupe ce qui reste dû et ce qui n'est pas encore facturé ; une annulation n'est ni l'un ni l'autre. */
export function matchesFilter(state: SettlementState, filter: HistoryFilter): boolean {
  if (filter === 'payees') return state === 'paid';
  if (filter === 'impayees') return state === 'due' || state === 'open';
  return true;
}

/** Intervention : sans facture, elle est en cours (ou restituée sans facture) ; sinon la facture décide. */
export function interventionState(input: { cancelled: boolean; invoiceDue: bigint | null }): SettlementState {
  if (input.cancelled) return 'cancelled';
  if (input.invoiceDue === null) return 'open';
  return input.invoiceDue > 0n ? 'due' : 'paid';
}

/** Commande ou facture : le reste à payer décide. */
export function settlement(input: { cancelled: boolean; due: bigint }): SettlementState {
  if (input.cancelled) return 'cancelled';
  return input.due > 0n ? 'due' : 'paid';
}

/** Reste à payer d'une commande non facturée : rien une fois payée (ou remboursée), sinon le solde. */
export function orderDue(input: { paymentStatus: string; grandTotal: bigint; amountPaid: bigint }): bigint {
  if (['paid', 'partially_refunded', 'refunded'].includes(input.paymentStatus)) return 0n;
  const due = input.grandTotal - input.amountPaid;
  return due > 0n ? due : 0n;
}
