import { runBackup, runDueBackups } from '@/modules/backups';
import { renderDocument, sendPaymentReminders } from '@/modules/billing';
import { hasMarketingConsent } from '@/modules/customers';
import { deliverNewsletter } from '@/modules/engagement';
import { sendAppointmentReminders } from '@/modules/garage';
import { notifyBackInStock } from '@/modules/inventory';
import { sendMaintenanceReminders } from '@/modules/interventions';
import {
  refreshWhatsAppTemplates, registerAttachmentRenderer, registerConsentCheck, sendNotification, submitWhatsAppTemplates,
} from '@/modules/notifications';
import { expireQuotes, renderQuoteRevision } from '@/modules/quotes';
import { checkDuePayments, expireOrders, reconcilePayments, sendCartReminders } from '@/modules/sales';
import { purgeAlerts } from '@/platform/alerts';
import { systemActor } from '@/platform/rbac';
import { recordHeartbeat, WORKER_HEARTBEAT } from '@/platform/health';
import { purgeRateLimits } from '@/platform/http/rate-limit';
import type { JobName, JobPayload } from '@/platform/jobs/definitions';

// Un message marketing ne part que si le client y a consenti sur ce canal (dernier choix enregistré).
registerConsentCheck(hasMarketingConsent);
// Documents joints aux messages WhatsApp, générés au moment de l'envoi à partir des données figées.
registerAttachmentRenderer(({ kind, id }) =>
  (kind === 'quote' ? renderQuoteRevision(id, { staff: true, customerId: null, token: null }) : renderDocument(kind, id)));

export type JobHandler<N extends JobName> = (payload: JobPayload<N>, meta: { jobId: string }) => Promise<void>;

/**
 * Traitements des tâches. Chaque traitement doit être IDEMPOTENT :
 * une tâche peut être exécutée plusieurs fois (réessai après expiration, redémarrage du worker).
 */
export const handlers: { [N in JobName]: JobHandler<N> } = {
  'system.heartbeat': async () => {
    await recordHeartbeat(WORKER_HEARTBEAT);
  },
  'backup.tick': async () => {
    await runDueBackups();
  },
  'backup.run': async (payload) => {
    await runBackup(payload);
  },
  'system.cleanup': async () => {
    await purgeRateLimits();
    await purgeAlerts();
  },
  'inventory.back_in_stock': ({ variantId }) => notifyBackInStock(variantId),
  'notifications.send': ({ notificationId }) => sendNotification(notificationId),
  'whatsapp.submit_templates': () => submitWhatsAppTemplates(),
  'whatsapp.refresh_templates': ({ force }) => refreshWhatsAppTemplates({ force }),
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
  'invoices.remind': async () => {
    await sendPaymentReminders();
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
