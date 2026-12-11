import 'server-only';
import type { Executor } from '@/platform/db/client';
import { redact } from '@/platform/logger';
import { auditLogs } from './schema';

export type AuditActor =
  | { type: 'user'; userId: string }
  | { type: 'system' }
  | { type: 'webhook'; source: string }
  | { type: 'job'; job: string };

export interface AuditEntry {
  actor: AuditActor;
  /** Verbe en notation pointée : « order.status_changed », « setting.updated »… */
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  reason?: string;
  context?: { ip?: string | null; userAgent?: string | null; requestId?: string | null };
}

/**
 * Enregistre une entrée d'audit. À appeler DANS la transaction de l'opération auditée :
 * si l'opération échoue, l'entrée disparaît avec elle ; si l'audit échoue, l'opération échoue.
 * Les champs sensibles (mots de passe, jetons…) sont masqués avant écriture.
 */
export async function recordAudit(executor: Executor, entry: AuditEntry): Promise<void> {
  const changes =
    entry.before === undefined && entry.after === undefined && entry.reason === undefined
      ? null
      : (redact({ before: entry.before, after: entry.after, reason: entry.reason }) as {
          before?: unknown;
          after?: unknown;
          reason?: string;
        });

  await executor.insert(auditLogs).values({
    actorType: entry.actor.type,
    actorUserId: entry.actor.type === 'user' ? entry.actor.userId : null,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    changes,
    ip: entry.context?.ip ?? null,
    userAgent: entry.context?.userAgent?.slice(0, 500) ?? null,
    requestId: entry.context?.requestId ?? null,
  });
}
