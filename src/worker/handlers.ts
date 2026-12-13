import { hasConsent } from '@/modules/customers';
import { deliverNewsletter } from '@/modules/engagement';
import { sendAppointmentReminders } from '@/modules/garage';
import { notifyBackInStock } from '@/modules/inventory';
import { sendMaintenanceReminders } from '@/modules/interventions';
import { registerConsentCheck, sendNotification } from '@/modules/notifications';
import { expireQuotes } from '@/modules/quotes';
import { checkDuePayments, expireOrders, reconcilePayments, sendCartReminders } from '@/modules/sales';
import { purgeAlerts } from '@/platform/alerts';
import { systemActor } from '@/platform/rbac';
import { recordHeartbeat, WORKER_HEARTBEAT } from '@/platform/health';
import { purgeRateLimits } from '@/platform/http/rate-limit';
import type { JobName, JobPayload } from '@/platform/jobs/definitions';

// Un message marketing ne part que si le client y a consenti sur ce canal (dernier choix enregistré).
registerConsentCheck((customerId, channel) => hasConsent(customerId, channel === 'email' ? 'marketing_email' : 'marketing_sms'));

export type JobHandler<N extends JobName> = (payload: JobPayload<N>, meta: { jobId: string }) => Promise<void>;

/**
 * Traitements des tâches. Chaque traitement doit être IDEMPOTENT :
 * une tâche peut être exécutée plusieurs fois (réessai après expiration, redémarrage du worker).
 */
export const handlers: { [N in JobName]: JobHandler<N> } = {
  'system.heartbeat': async () => {
    await recordHeartbeat(WORKER_HEARTBEAT);
  },
  'system.cleanup': async () => {
    await purgeRateLimits();
    await purgeAlerts();
  },
  'inventory.back_in_stock': ({ variantId }) => notifyBackInStock(variantId),
  'notifications.send': ({ notificationId }) => sendNotification(notificationId),
  'payments.check_pending': async () => {
    await checkDuePayments();
  },
  'payments.reconcile': async () => {
    const to = new Date();
    await reconcilePayments(systemActor('payments.reconcile'), { from: new Date(to.getTime() - 2 * 86_400_000), to });
  },
  'appointments.remind': async () => {
    await sendAppointmentReminders();
  },
  'quotes.expire': async () => {
    await expireQuotes();
  },
  'orders.expire': async () => {
    await expireOrders();
  },
  'carts.remind': async () => {
    await sendCartReminders();
  },
  'maintenance.remind': async () => {
    await sendMaintenanceReminders();
  },
  'newsletter.send': async ({ campaignId }) => {
    await deliverNewsletter(campaignId);
  },
};
