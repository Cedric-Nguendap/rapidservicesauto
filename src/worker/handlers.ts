import { notifyBackInStock } from '@/modules/inventory';
import { sendNotification } from '@/modules/notifications';
import { expireOrders } from '@/modules/sales';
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
  'orders.expire': async () => {
    await expireOrders();
  },
};
