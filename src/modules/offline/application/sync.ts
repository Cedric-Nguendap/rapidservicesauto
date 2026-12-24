import 'server-only';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { users } from '@/modules/identity/infra/schema';
import { adjustStock } from '@/modules/inventory';
import { addInterventionNote, changePhase, setTaskStatus } from '@/modules/interventions';
import { placeBackofficeOrder } from '@/modules/sales';
import { raiseAlert } from '@/platform/alerts';
import { recordAudit } from '@/platform/audit';
import { getDb, type Transaction } from '@/platform/db/client';
import { pgErrorCode } from '@/platform/db/helpers';
import { AppError } from '@/platform/errors';
import { logger } from '@/platform/logger';
import { can, requirePermission, toAuditActor, type Actor, type Permission } from '@/platform/rbac';
import { normalizePhone } from '@/platform/validation';
import {
  isOperationType, OPERATION_LABELS, OPERATION_SCHEMAS, provisionalReference, type OfflineOperation, type OperationResult, type OperationType,
} from '../domain/operations';
import { offlineOperations } from '../infra/schema';

type Row = typeof offlineOperations.$inferSelect;

export interface ReceivedOperation {
  id: string;
  type: string;
  payload: unknown;
  performedAt: Date;
}

const when = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Africa/Libreville' });

/**
 * Applique l'opération avec les cas d'usage habituels : mêmes droits, mêmes règles, même journal.
 * Renvoie le numéro de la commande ou de l'intervention concernée.
 */
async function perform(tx: Transaction, actor: Actor, operation: OfflineOperation, acceptPrices: boolean): Promise<string | null> {
  const origin = `Hors ligne ${provisionalReference(operation.id)}, saisi le ${when.format(new Date(operation.performedAt))}`;
  switch (operation.type) {
    case 'sale': {
      const { customerId, contactName, contactPhone, lines, method, note, vatRateBps } = operation.payload;
      const phone = contactPhone ? normalizePhone(contactPhone) : null;
      if (contactPhone && !phone) throw new AppError('VALIDATION_FAILED', 'Numéro de téléphone du client invalide.');
      const order = await placeBackofficeOrder(actor, {
        customerId, contactName, contactPhone: phone, contactEmail: null, lines,
        paymentMethod: 'cash_counter', collect: method, handOver: true, note: [origin, note].filter(Boolean).join(' · '),
        agreed: { prices: new Map(lines.map((l) => [l.variantId, BigInt(l.unitPrice)])), accept: acceptPrices, vatRateBps },
      }, tx);
      return order.number;
    }
    case 'stock': {
      const { variantId, quantity, reason } = operation.payload;
      await adjustStock(actor, { variantId, quantity, type: 'adjustment', reason: `${reason} (${origin})`, unitCost: null, requestId: operation.id }, tx);
      return null;
    }
    case 'intervention.note':
      await addInterventionNote(actor, operation.payload.interventionId, `${operation.payload.body}\n(${origin})`, 'internal', tx);
      return operation.payload.number;
    case 'intervention.task':
      await setTaskStatus(actor, operation.payload.taskId, operation.payload.status, tx);
      return operation.payload.number;
    case 'intervention.phase':
      // Sans note : pour un responsable, une note vaudrait dérogation à l'accord du client.
      await changePhase(actor, operation.payload.interventionId, operation.payload.to, null, tx);
      return operation.payload.number;
  }
}

type Outcome = { status: 'applied'; reference: string | null; error: null } | { status: 'conflict'; reference: null; error: string };
const refused = (error: string): Outcome => ({ status: 'conflict', reference: null, error });

/** Essaie l'opération dans un point de sauvegarde : un refus métier annule ses effets mais la saisie est conservée. */
async function attempt(tx: Transaction, actor: Actor, received: ReceivedOperation, acceptPrices = false): Promise<Outcome> {
  if (!isOperationType(received.type)) return refused('Type d’opération inconnu.');
  const parsed = OPERATION_SCHEMAS[received.type].safeParse(received.payload);
  if (!parsed.success) return refused('Saisie incomplète ou illisible.');
  const operation = { id: received.id, type: received.type, payload: parsed.data, performedAt: received.performedAt.toISOString() } as OfflineOperation;
  try {
    return { status: 'applied', reference: await tx.transaction((inner) => perform(inner, actor, operation, acceptPrices)), error: null };
  } catch (error) {
    if (error instanceof AppError && error.code !== 'INTERNAL') return refused(error.message);
    // Règle d'intégrité de la base (classe 23) : renvoyer la même saisie échouerait toujours.
    if (pgErrorCode(error)?.startsWith('23')) return refused('Un élément concerné n’existe plus ou a changé.');
    throw error; // Panne : tout est annulé, l'appareil renverra l'opération.
  }
}

const toResult = (row: Pick<Row, 'id' | 'reference' | 'error'> & { status: string }): OperationResult =>
  ({ id: row.id, status: row.status as OperationResult['status'], reference: row.reference, message: row.error });

async function receive(actor: Actor, userId: string, received: ReceivedOperation): Promise<OperationResult> {
  return getDb().transaction(async (tx) => {
    // Une horloge d'appareil en avance ne doit pas dater une saisie dans le futur.
    const performedAt = new Date(Math.min(received.performedAt.getTime(), Date.now()));
    // L'insertion réserve l'identifiant : un second envoi simultané attend ici, puis retrouve le résultat du premier.
    const [created] = await tx.insert(offlineOperations)
      .values({ id: received.id, userId, type: received.type, payload: received.payload ?? {}, performedAt, status: 'applied' })
      .onConflictDoNothing().returning({ id: offlineOperations.id });
    if (!created) {
      const [known] = await tx.select().from(offlineOperations).where(eq(offlineOperations.id, received.id));
      if (!known || known.userId !== userId) throw new AppError('FORBIDDEN', 'Opération d’un autre compte.');
      return toResult(known);
    }
    const outcome = await attempt(tx, actor, { ...received, performedAt });
    await tx.update(offlineOperations).set(outcome).where(eq(offlineOperations.id, received.id));
    if (outcome.status === 'conflict' && received.type === 'sale') {
      await raiseAlert(tx, {
        kind: 'order', permission: 'orders.manage', url: '/admin/hors-ligne',
        title: `Vente hors ligne à vérifier ${provisionalReference(received.id)}`, body: outcome.error,
      });
    }
    return toResult({ id: received.id, ...outcome });
  });
}

/** Reçoit les opérations d'un appareil, dans l'ordre de saisie. Une panne sur l'une n'empêche pas les suivantes. */
export async function syncOperations(actor: Actor, operations: ReceivedOperation[]): Promise<OperationResult[]> {
  if (!actor.userId || !actor.isStaff) throw new AppError('UNAUTHENTICATED', 'Connectez-vous pour envoyer vos saisies.');
  const results: OperationResult[] = [];
  for (const operation of [...operations].sort((a, b) => a.performedAt.getTime() - b.performedAt.getTime())) {
    try {
      results.push(await receive(actor, actor.userId, operation));
    } catch (error) {
      if (!(error instanceof AppError)) logger.error('Opération hors ligne non enregistrée', { error, operationId: operation.id });
      results.push({ id: operation.id, status: 'retry', reference: null, message: error instanceof AppError ? error.message : 'Erreur du serveur : nouvel essai automatique.' });
    }
  }
  return results;
}

/* ---------- Opérations refusées, à traiter ---------- */

const MANAGED_BY: Record<OperationType, Permission> = {
  sale: 'orders.manage',
  stock: 'stock.manage',
  'intervention.note': 'interventions.manage',
  'intervention.task': 'interventions.manage',
  'intervention.phase': 'interventions.manage',
};

/** Ses propres saisies refusées, et celles de l'équipe dans les domaines que la personne gère. */
export async function listOfflineConflicts(actor: Actor) {
  if (!actor.isStaff || !actor.userId) return [];
  const managed = (Object.keys(MANAGED_BY) as OperationType[]).filter((type) => can(actor, MANAGED_BY[type]));
  const rows = await getDb().select({ operation: offlineOperations, author: users.name }).from(offlineOperations)
    .innerJoin(users, eq(users.id, offlineOperations.userId))
    .where(and(
      eq(offlineOperations.status, 'conflict'),
      or(eq(offlineOperations.userId, actor.userId), managed.length ? inArray(offlineOperations.type, managed) : undefined),
    ))
    .orderBy(desc(offlineOperations.performedAt)).limit(200);
  return rows.map(({ operation: { id, type, payload, error, performedAt }, author }) => {
    const parsed = isOperationType(type) ? OPERATION_SCHEMAS[type].safeParse(payload) : null;
    return {
      id, author, performedAt, error: error ?? '', label: isOperationType(type) ? OPERATION_LABELS[type] : type,
      operation: parsed?.success ? ({ id, type, payload: parsed.data, performedAt: performedAt.toISOString() } as OfflineOperation) : null,
    };
  });
}

export type ConflictDecision = { kind: 'retry' } | { kind: 'accept_prices' } | { kind: 'dismiss'; reason: string };

/**
 * Traite une opération refusée : nouvel essai (après correction du stock, par exemple), acceptation des prix encaissés,
 * ou classement sans suite avec un motif.
 */
export async function resolveOfflineConflict(actor: Actor, id: string, decision: ConflictDecision): Promise<{ status: 'applied' | 'dismissed'; reference: string | null }> {
  return getDb().transaction(async (tx) => {
    const [row] = await tx.select().from(offlineOperations).where(eq(offlineOperations.id, id)).for('update');
    if (!row) throw new AppError('NOT_FOUND', 'Opération introuvable.');
    if (!actor.isStaff || row.userId !== actor.userId) requirePermission(actor, isOperationType(row.type) ? MANAGED_BY[row.type] : 'staff.manage');
    if (row.status !== 'conflict') throw new AppError('CONFLICT', 'Cette opération est déjà traitée.');

    const resolved = { resolvedBy: actor.userId, resolvedAt: new Date() };
    const audit = { actor: toAuditActor(actor), entityType: 'offline_operation', entityId: id, before: { type: row.type, error: row.error } };
    if (decision.kind === 'dismiss') {
      // De l'argent a été encaissé : seul un responsable des paiements peut écarter une vente.
      if (row.type === 'sale') requirePermission(actor, 'payments.manage');
      await tx.update(offlineOperations).set({ ...resolved, status: 'dismissed', resolution: decision.reason }).where(eq(offlineOperations.id, id));
      await recordAudit(tx, { ...audit, action: 'offline.dismissed', reason: decision.reason });
      return { status: 'dismissed', reference: null };
    }
    if (decision.kind === 'accept_prices') requirePermission(actor, 'payments.manage');
    const outcome = await attempt(tx, actor, row, decision.kind === 'accept_prices');
    if (outcome.status === 'conflict') throw new AppError('CONFLICT', outcome.error);
    await tx.update(offlineOperations).set({ ...outcome, ...resolved, resolution: decision.kind }).where(eq(offlineOperations.id, id));
    await recordAudit(tx, { ...audit, action: 'offline.applied', after: { decision: decision.kind, reference: outcome.reference } });
    return { status: 'applied', reference: outcome.reference };
  });
}
