import 'server-only';
import { and, count, eq } from 'drizzle-orm';
import type { Executor, Transaction } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { can, requirePermission, type Actor } from '@/platform/rbac';
import { OPEN_PHASES, PHASES } from '../domain/interventions';
import { interventionAssignments, interventions } from '../infra/schema';

type Intervention = typeof interventions.$inferSelect;

export const isManager = (actor: Actor) => can(actor, 'interventions.manage');

export function requireWorkshop(actor: Actor) {
  requirePermission(actor, 'interventions.manage', 'interventions.assigned');
}

/** Un mécanicien n'accède qu'aux interventions qui lui sont affectées ; pour les autres, elles n'existent pas. */
export async function assertAccess(executor: Executor, actor: Actor, interventionId: string) {
  if (isManager(actor)) return;
  const [row] = await executor.select({ n: count() }).from(interventionAssignments)
    .where(and(eq(interventionAssignments.interventionId, interventionId), eq(interventionAssignments.mechanicUserId, actor.userId ?? '')));
  if (!row?.n) throw new AppError('NOT_FOUND', 'Intervention introuvable.');
}

export async function lockIntervention(tx: Transaction, actor: Actor, id: string) {
  requireWorkshop(actor);
  const [row] = await tx.select().from(interventions).where(eq(interventions.id, id)).for('update');
  if (!row) throw new AppError('NOT_FOUND', 'Intervention introuvable.');
  await assertAccess(tx, actor, id);
  return row;
}

export function assertOpen(i: Intervention) {
  if (!OPEN_PHASES.includes(i.phase)) throw new AppError('PRECONDITION_FAILED', `Intervention « ${PHASES[i.phase].toLowerCase()} » : plus de modification possible.`);
}

