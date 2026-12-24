import { PHASES } from '@/modules/interventions/domain/interventions';
import { saleTotal, type OfflineOperation } from '@/modules/offline/domain/operations';
import { fcfa } from '@/ui/display';

export const METHOD_LABELS = { cash_counter: 'Espèces', card_terminal: 'Carte (TPE)', other: 'Autre' } as const;

/** Contenu d'une saisie, en une phrase : ce que la personne a fait, sans jargon. */
export function describeOperation(operation: OfflineOperation): string {
  switch (operation.type) {
    case 'sale': {
      const { lines, method, contactName, vatRateBps } = operation.payload;
      return `${lines.map((l) => `${l.quantity} × ${l.name}`).join(', ')} · ${fcfa(saleTotal(lines, vatRateBps))} en ${METHOD_LABELS[method].toLowerCase()}${contactName ? ` · ${contactName}` : ''}`;
    }
    case 'stock':
      return `${operation.payload.name} : ${operation.payload.quantity > 0 ? '+' : '−'}${Math.abs(operation.payload.quantity)} · ${operation.payload.reason}`;
    case 'intervention.note':
      return `${operation.payload.number} : « ${operation.payload.body} »`;
    case 'intervention.task':
      return `${operation.payload.number} : ${operation.payload.description}, ${operation.payload.status === 'done' ? 'terminée' : 'à refaire'}`;
    case 'intervention.phase':
      return `${operation.payload.number} : passage à « ${PHASES[operation.payload.to]} »`;
  }
}
