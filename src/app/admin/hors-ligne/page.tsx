import type { Metadata } from 'next';
import { describeOperation } from '@/features/offline/describe';
import { DeviceCard } from '@/features/offline/device-card';
import { requireStaff } from '@/modules/identity/session';
import { canWorkOffline, listOfflineConflicts } from '@/modules/offline';
import { provisionalReference } from '@/modules/offline/domain/operations';
import { can } from '@/platform/rbac';
import { Alert, Card, formatDateTime, PageHeader } from '@/ui/display';
import { ActionButton, ActionForm, SubmitButton, TextField } from '@/ui/form';
import { applyConflictAction, dismissConflictAction } from './actions';

export const metadata: Metadata = { title: 'Hors ligne' };

export default async function OfflineSettingsPage() {
  const actor = await requireStaff();
  const conflicts = await listOfflineConflicts(actor);
  const managesPayments = can(actor, 'payments.manage');
  return (
    <>
      <PageHeader title="Hors ligne" subtitle="Continuer à travailler pendant une coupure d’Internet." />
      <div className="grid items-start gap-5 xl:grid-cols-2">
        {canWorkOffline(actor)
          ? <DeviceCard userId={actor.userId!} />
          : <Card title="Cet appareil"><p className="text-steel-700">Votre rôle n’a pas d’écran disponible hors ligne.</p></Card>}
        <Card title="Ce qui marche sans Internet">
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
            <li>Consulter les produits, prix, stocks, clients et rendez-vous de la dernière copie</li>
            <li>Vendre au comptoir et imprimer un bon provisoire</li>
            <li>Enregistrer des entrées et sorties de stock</li>
            <li>Suivre l’atelier : étapes, tâches et notes</li>
          </ul>
          <p className="text-sm text-steel-700">Pas de Mobile Money, de SMS, de facture ni de commande du site pendant la coupure. Les postes ne voient pas les saisies des autres avant le retour de la connexion.</p>
        </Card>
      </div>
      <Card title={`Saisies à vérifier (${conflicts.length})`}>
        {conflicts.length === 0 ? <p className="text-sm text-steel-700">Aucune : toutes les saisies hors ligne reçues ont été appliquées.</p> : (
          <p className="text-sm text-steel-700">Ces saisies sont arrivées mais n’ont pas pu être appliquées. Stock insuffisant : corrigez d’abord le stock réel, puis réessayez.</p>
        )}
        <ul className="flex flex-col divide-y divide-steel-200">
          {conflicts.map((c) => {
            const isSale = c.operation?.type === 'sale';
            return (
              <li key={c.id} className="flex flex-col gap-3 py-5">
                <p><strong>{c.label}</strong> <span className="font-mono text-sm">{provisionalReference(c.id)}</span> · {c.author}, {formatDateTime(c.performedAt)}</p>
                {c.operation && <p className="text-sm">{describeOperation(c.operation)}</p>}
                <Alert tone="warning">{c.error}</Alert>
                <div className="flex flex-wrap gap-3">
                  <ActionButton action={applyConflictAction} fields={{ id: c.id, kind: 'retry' }} variant="secondary">Réessayer</ActionButton>
                  {isSale && managesPayments && (
                    <ActionButton action={applyConflictAction} fields={{ id: c.id, kind: 'accept_prices' }}
                      confirm="Enregistrer la vente aux prix encaissés hors ligne, même s’ils diffèrent des prix actuels ?">Accepter les prix encaissés</ActionButton>
                  )}
                </div>
                {(!isSale || managesPayments) && (
                  <details>
                    <summary className="cursor-pointer text-sm text-blue-600 underline">Classer sans suite</summary>
                    <ActionForm action={dismissConflictAction} success="toast" className="mt-3 max-w-lg"
                      confirm={isSale ? 'Classer cette vente ? Elle ne sera jamais enregistrée : ni le stock ni la caisse ne seront corrigés.' : 'Classer cette saisie ? Elle ne sera jamais appliquée.'} confirmTone="danger">
                      <input type="hidden" name="id" value={c.id} />
                      <TextField label="Motif" name="reason" maxLength={300} required />
                      <SubmitButton variant="danger" size="sm" className="self-start">Classer</SubmitButton>
                    </ActionForm>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
    </>
  );
}
