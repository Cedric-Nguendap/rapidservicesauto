import 'server-only';
import { and, eq, gt, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { hasConsent, unsubscribeUrl } from '@/modules/customers';
import { customers } from '@/modules/customers/infra/schema';
import { isDeliverable, notify } from '@/modules/notifications';
import { getEnv } from '@/platform/config/env';
import { getDb } from '@/platform/db/client';
import { getSetting } from '@/platform/settings';
import { cartItems, carts } from '../infra/schema';

/** Au-delà, un panier n'est plus relancé : le client a vraisemblablement renoncé. */
const MAX_AGE_DAYS = 7;
const BATCH = 200;

/**
 * Relance des paniers abandonnés (tâche planifiée) : un seul e-mail par période d'inactivité, uniquement aux
 * clients connus ayant accepté les e-mails commerciaux. Paramètre `marketing.cart_reminder_hours` vide : aucune relance.
 * Une nouvelle activité sur le panier remet `reminder_sent_at` à zéro (voir cart.ts).
 */
export async function sendCartReminders(now = new Date()): Promise<number> {
  const hours = await getSetting('marketing.cart_reminder_hours');
  if (!hours) return 0;
  const db = getDb();
  const due = await db.select({ id: carts.id, lastActivityAt: carts.lastActivityAt, customerId: customers.id, name: customers.name, email: customers.email })
    .from(carts).innerJoin(customers, eq(customers.id, carts.customerId))
    .where(and(
      eq(carts.status, 'active'), isNull(carts.reminderSentAt), isNotNull(carts.customerId), isNull(customers.anonymizedAt),
      lt(carts.lastActivityAt, new Date(now.getTime() - hours * 3_600_000)), gt(carts.lastActivityAt, new Date(now.getTime() - MAX_AGE_DAYS * 86_400_000)),
      sql`exists (select 1 from ${cartItems} where ${cartItems.cartId} = ${carts.id})`,
    ))
    .limit(BATCH);

  let sent = 0;
  for (const cart of due) {
    // Pas de consentement ou pas d'adresse : on marque quand même le panier pour ne pas le réexaminer à chaque passage.
    const reachable = isDeliverable(cart.email) && (await hasConsent(cart.customerId, 'marketing_email'));
    await db.transaction(async (tx) => {
      const [claimed] = await tx.update(carts).set({ reminderSentAt: now })
        .where(and(eq(carts.id, cart.id), isNull(carts.reminderSentAt))).returning({ id: carts.id });
      if (!claimed || !reachable) return;
      await notify(tx, {
        event: 'marketing.cart_abandoned', channels: ['email'], to: { email: cart.email, customerId: cart.customerId },
        dedupeKey: `cart:${cart.id}:${cart.lastActivityAt.getTime()}`,
        data: { name: cart.name.split(' ')[0] ?? cart.name, url: `${getEnv().APP_URL}/panier`, unsubscribeUrl: unsubscribeUrl(cart.customerId, 'email') },
      });
      sent++;
    });
  }
  return sent;
}
