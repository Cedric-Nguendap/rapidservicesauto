import 'server-only';
import { and, count, desc, eq, sql } from 'drizzle-orm';
import { recordAudit } from '@/platform/audit';
import { getDb } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { enqueue } from '@/platform/jobs';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { EVENTS, isEventCode, type Channel, type EventCode, type EventDefinition } from '../domain/events';
import { notificationAttempts, notifications, notificationTemplates } from '../infra/schema';

export async function listTemplates(actor: Actor) {
  requirePermission(actor, 'settings.read');
  const overrides = await getDb().select().from(notificationTemplates);
  return (Object.entries(EVENTS) as [EventCode, EventDefinition][]).flatMap(([event, def]) =>
    (['email', 'sms'] as const)
      .filter((c) => def[c])
      .map((channel) => {
        const o = overrides.find((x) => x.eventCode === event && x.channel === channel);
        return {
          event,
          channel,
          label: def.label,
          category: def.category,
          variables: def.variables,
          subject: o?.subject ?? def.email?.subject ?? '',
          body: o?.body ?? (channel === 'email' ? def.email!.body : def.sms!),
          isActive: o?.isActive ?? true,
          customized: !!o,
        };
      }),
  );
}

export async function saveTemplate(
  actor: Actor,
  input: { event: string; channel: Channel; subject: string | null; body: string; isActive: boolean },
) {
  requirePermission(actor, 'settings.manage');
  if (!isEventCode(input.event)) throw new AppError('NOT_FOUND', 'Événement inconnu.');
  const allowed: readonly string[] = EVENTS[input.event].variables;
  const unknown = [...`${input.subject ?? ''}${input.body}`.matchAll(/\{\{\s*(\w+)\s*\}\}/g)]
    .map((m) => m[1]!)
    .filter((v) => !allowed.includes(v));
  if (unknown.length) {
    throw new AppError('VALIDATION_FAILED', `Variable inconnue : ${unknown.join(', ')}`, {
      fieldErrors: { body: `Variables possibles : ${allowed.join(', ')}` },
    });
  }
  await getDb().transaction(async (tx) => {
    const values = { subject: input.subject, body: input.body, isActive: input.isActive, updatedBy: actor.userId };
    await tx
      .insert(notificationTemplates)
      .values({ eventCode: input.event, channel: input.channel, ...values })
      .onConflictDoUpdate({ target: [notificationTemplates.eventCode, notificationTemplates.channel], set: values });
    await recordAudit(tx, {
      actor: toAuditActor(actor),
      action: 'notification_template.updated',
      entityType: 'notification_template',
      entityId: `${input.event}:${input.channel}`,
      after: input,
    });
  });
}

export type NotificationFilter = 'failed' | 'sent' | 'queued' | 'skipped';

export async function listNotifications(
  actor: Actor,
  { page = 1, status, pageSize = 30 }: { page?: number; status?: NotificationFilter; pageSize?: number },
) {
  requirePermission(actor, 'settings.read');
  const db = getDb();
  const where = status ? eq(notifications.status, status) : undefined;
  const [rows, [total]] = await Promise.all([
    db
      .select({
        id: notifications.id,
        eventCode: notifications.eventCode,
        channel: notifications.channel,
        recipient: notifications.recipient,
        status: notifications.status,
        skipReason: notifications.skipReason,
        createdAt: notifications.createdAt,
        sentAt: notifications.sentAt,
        deliveredAt: notifications.deliveredAt,
        readAt: notifications.readAt,
        lastError: sql<string | null>`(select a.error from ${notificationAttempts} a where a.notification_id = "notifications"."id" and not a.ok order by a.id desc limit 1)`,
      })
      .from(notifications)
      .where(where)
      .orderBy(desc(notifications.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ n: count() }).from(notifications).where(where),
  ]);
  return { rows, pageCount: Math.ceil((total?.n ?? 0) / pageSize) };
}

export async function retryNotification(actor: Actor, id: string) {
  requirePermission(actor, 'settings.manage');
  await getDb().transaction(async (tx) => {
    const [row] = await tx
      .update(notifications)
      // Nouvel envoi : avec la même clé, le fournisseur renverrait l'ancien résultat.
      .set({ status: 'queued', providerState: null, deliveredAt: null, readAt: null })
      .where(and(eq(notifications.id, id), eq(notifications.status, 'failed')))
      .returning({ id: notifications.id });
    if (!row) throw new AppError('CONFLICT', 'Cette notification ne peut pas être relancée.');
    await enqueue('notifications.send', { notificationId: id }, { tx });
  });
}

/** Notifications en échec définitif ou en attente de réessai (cloche du back-office). */
export async function countFailedNotifications(): Promise<number> {
  const [row] = await getDb().select({ n: count() }).from(notifications).where(eq(notifications.status, 'failed'));
  return row?.n ?? 0;
}
