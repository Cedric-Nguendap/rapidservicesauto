import 'server-only';
import { and, desc, eq, ne } from 'drizzle-orm';
import { getDb } from '@/platform/db/client';
import { EVENTS, isEventCode } from '../domain/events';
import { notifications } from '../infra/schema';

/**
 * Messages envoyés à un client, pour son espace « Communications ».
 * Les messages de sécurité (codes, liens) ne sont pas listés : leur contenu n'est pas conservé.
 */
export async function listCustomerNotifications(customerId: string, limit = 20) {
  const rows = await getDb()
    .select({ id: notifications.id, eventCode: notifications.eventCode, channel: notifications.channel, recipient: notifications.recipient, status: notifications.status, createdAt: notifications.createdAt, sentAt: notifications.sentAt, deliveredAt: notifications.deliveredAt })
    .from(notifications)
    .where(and(eq(notifications.customerId, customerId), ne(notifications.category, 'security')))
    .orderBy(desc(notifications.createdAt))
    .limit(limit);
  return rows.map((r) => ({ ...r, label: isEventCode(r.eventCode) ? EVENTS[r.eventCode].label : r.eventCode }));
}
