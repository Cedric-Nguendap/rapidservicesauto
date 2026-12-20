import { OPERATION_LABELS, provisionalReference } from '@/modules/offline/domain/operations';
import { Card, DataTable, formatDateTime, Pill, type Tone } from '@/ui/display';
import { describeOperation } from '../describe';
import type { OutboxEntry, OutboxStatus } from '../vault';

const STATUS: Record<OutboxStatus, [string, Tone]> = {
  pending: ['En attente', 'info'], conflict: ['À vérifier', 'warning'], applied: ['Envoyée', 'success'], dismissed: ['Classée', 'neutral'],
};

export function OutboxTab({ entries }: { entries: OutboxEntry[] }) {
  return (
    <>
      <Card title="Mes saisies sur cet appareil">
        <p className="text-sm text-steel-700">
          « En attente » : envoi automatique au retour de la connexion. « À vérifier » : le serveur l’a reçue mais n’a pas pu l’appliquer ; elle se traite dans le back-office, menu « Hors ligne ».
        </p>
      </Card>
      <DataTable rows={entries} rowKey={(e) => e.id} empty="Aucune saisie hors ligne." columns={[
        { header: 'Saisie', primary: true, cell: (e) => <>{OPERATION_LABELS[e.operation.type]} <span className="font-mono text-xs text-steel-500">{provisionalReference(e.id)}</span></> },
        { header: 'Contenu', cell: (e) => describeOperation(e.operation) },
        { header: 'Heure', cell: (e) => formatDateTime(new Date(e.performedAt)) },
        { header: 'État', cell: (e) => <span className="flex flex-col items-start gap-1"><Pill tone={STATUS[e.status][1]}>{STATUS[e.status][0]}{e.reference && ` · ${e.reference}`}</Pill>{e.message && <span className="text-sm text-steel-700">{e.message}</span>}</span> },
      ]} />
    </>
  );
}
