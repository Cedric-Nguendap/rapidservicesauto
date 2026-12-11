import 'server-only';
import { and, desc, eq, gte, ilike, lt, type SQL } from 'drizzle-orm';
import { getDb } from '@/platform/db/client';
import { requirePermission, type Actor } from '@/platform/rbac';
import { auditLogs } from './schema';

export async function listAuditLogs(
  actor: Actor,
  filter: { action?: string; entityId?: string; from?: Date | null; before?: bigint; limit?: number },
) {
  requirePermission(actor, 'audit.read');
  const where: SQL[] = [];
  if (filter.action) where.push(ilike(auditLogs.action, `${filter.action.replace(/[%_\\]/g, '\\$&')}%`));
  if (filter.entityId) where.push(eq(auditLogs.entityId, filter.entityId));
  if (filter.from) where.push(gte(auditLogs.occurredAt, filter.from));
  if (filter.before) where.push(lt(auditLogs.id, filter.before));
  return getDb().select().from(auditLogs).where(and(...where)).orderBy(desc(auditLogs.id)).limit(filter.limit ?? 50);
}
