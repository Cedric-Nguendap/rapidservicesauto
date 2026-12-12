import { notifyBackInStock } from '@/modules/inventory';
import { sendNotification } from '@/modules/notifications';
import { checkDuePayments, expireOrders, reconcilePayments } from '@/modules/sales';
import { systemActor } from '@/platform/rbac';
import { recordHeartbeat, WORKER_HEARTBEAT } from '@/platform/health';
import { purgeRateLimits } from '@/platform/http/rate-limit';
import type { JobName, JobPayload } from '@/platform/jobs/definitions';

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
  'orders.expire': async () => {
    await expireOrders();
  },
};
