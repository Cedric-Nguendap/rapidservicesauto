import type { AuditActor } from '@/platform/audit';
import { AppError } from '@/platform/errors';
import type { Permission } from './permissions';

export * from './permissions';

/**
 * Auteur d'une opération. Transmis explicitement à chaque cas d'usage : les droits sont contrôlés
 * dans la logique métier, jamais uniquement dans le routage (§4, §21).
 */
export interface Actor {
  type: 'user' | 'system' | 'guest';
  userId: string | null;
  name: string;
  isStaff: boolean;
  permissions: ReadonlySet<string>;
  job?: string;
}

export const systemActor = (job: string): Actor => ({
  type: 'system',
  userId: null,
  name: 'Système',
  isStaff: false,
  permissions: new Set(['*']),
  job,
});

export const guestActor: Actor = {
  type: 'guest',
  userId: null,
  name: 'Visiteur',
  isStaff: false,
  permissions: new Set(),
};

export function can(actor: Actor, ...anyOf: Permission[]): boolean {
  return actor.permissions.has('*') || anyOf.some((permission) => actor.permissions.has(permission));
}

/** Exige au moins une des permissions. */
export function requirePermission(actor: Actor, ...anyOf: Permission[]): void {
  if (actor.type === 'guest') throw new AppError('UNAUTHENTICATED', 'Connectez-vous pour continuer.');
  if (!can(actor, ...anyOf)) {
    throw new AppError('FORBIDDEN', "Vous n'avez pas les droits nécessaires pour cette action.");
  }
}

export function toAuditActor(actor: Actor): AuditActor {
  if (actor.userId) return { type: 'user', userId: actor.userId };
  return actor.job ? { type: 'job', job: actor.job } : { type: 'system' };
}
