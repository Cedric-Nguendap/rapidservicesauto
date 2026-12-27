import { z } from 'zod';

/**
 * Catalogue des tâches asynchrones : nom, format des données, politique de réessai, planification.
 * Partagé par les producteurs (web, modules métier) et par le worker.
 * Les traitements eux-mêmes sont enregistrés dans src/worker/handlers.ts.
 */

export interface JobDefinition<S extends z.ZodType = z.ZodType> {
  payload: S;
  description: string;
  retryLimit: number;
  retryDelaySeconds: number;
  retryBackoff: boolean;
  expireInSeconds: number;
  /** Planification cron (fuseau TZ du worker). Absente = tâche déclenchée par un événement. */
  cron?: string;
}

const define = <S extends z.ZodType>(definition: JobDefinition<S>) => definition;

export const jobDefinitions = {
  'system.heartbeat': define({
    payload: z.object({}).strict(),
    description: 'Signale que le worker est vivant (lu par /api/health).',
    retryLimit: 0,
    retryDelaySeconds: 0,
    retryBackoff: false,
    expireInSeconds: 60,
    cron: '* * * * *',
  }),
  'backup.tick': define({
    payload: z.object({}).strict(),
    description: 'Lance la sauvegarde du jour dès que l’heure réglée dans Paramètres › Sauvegardes (heure du Gabon) est atteinte.',
    retryLimit: 0,
    retryDelaySeconds: 0,
    retryBackoff: false,
    expireInSeconds: 240,
    cron: '*/5 * * * *',
  }),
  'backup.run': define({
    payload: z.object({
      trigger: z.enum(['scheduled', 'manual']),
      day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
      requestedBy: z.uuid().nullable(),
    }).strict(),
    description: 'Sauvegarde complète : base de données, fichiers, copie hors serveur (une seule à la fois).',
    // Pas de réessai automatique : un échec est signalé, le planificateur refait un essai 30 minutes plus tard.
    retryLimit: 0,
    retryDelaySeconds: 0,
    retryBackoff: false,
    expireInSeconds: 4 * 3600,
  }),
  'system.cleanup': define({
    payload: z.object({}).strict(),
    description: 'Purge les compteurs de débit et les données techniques expirées.',
    retryLimit: 1,
    retryDelaySeconds: 60,
    retryBackoff: false,
    expireInSeconds: 300,
    cron: '15 3 * * *',
  }),
  'inventory.back_in_stock': define({
    payload: z.object({ variantId: z.uuid() }).strict(),
    description: 'Prévient les clients inscrits du retour en stock d’un article.',
    retryLimit: 5,
    retryDelaySeconds: 60,
    retryBackoff: true,
    expireInSeconds: 120,
  }),
  'orders.expire': define({
    payload: z.object({}).strict(),
    description: 'Annule les commandes non payées dont la réservation de stock a expiré.',
    retryLimit: 1,
    retryDelaySeconds: 60,
    retryBackoff: false,
    expireInSeconds: 240,
    cron: '*/5 * * * *',
  }),
  'appointments.remind': define({
    payload: z.object({}).strict(),
    description: 'Envoie le rappel des rendez-vous confirmés (délai réglé dans les paramètres du garage).',
    retryLimit: 1,
    retryDelaySeconds: 60,
    retryBackoff: false,
    expireInSeconds: 240,
    cron: '*/10 * * * *',
  }),
  'invoices.remind': define({
    payload: z.object({}).strict(),
    description: 'Relance les clients dont une facture d’atelier reste à payer (échéance atteinte, délai réglé dans Paramètres › Facturation).',
    retryLimit: 1,
    retryDelaySeconds: 300,
    retryBackoff: false,
    expireInSeconds: 600,
    cron: '0 9 * * *',
  }),
  'quotes.expire': define({
    payload: z.object({}).strict(),
    description: 'Passe « expiré » les devis envoyés dont la date de validité est dépassée.',
    retryLimit: 2,
    retryDelaySeconds: 300,
    retryBackoff: false,
    expireInSeconds: 300,
    cron: '5 0 * * *',
  }),
  'carts.remind': define({
    payload: z.object({}).strict(),
    description: 'Relance par e-mail les paniers abandonnés des clients ayant accepté les e-mails commerciaux.',
    retryLimit: 1,
    retryDelaySeconds: 300,
    retryBackoff: false,
    expireInSeconds: 600,
    cron: '20 * * * *',
  }),
  'maintenance.remind': define({
    payload: z.object({}).strict(),
    description: 'Envoie les rappels d’entretien des véhicules clients (délai réglé dans les paramètres).',
    retryLimit: 1,
    retryDelaySeconds: 600,
    retryBackoff: false,
    expireInSeconds: 900,
    cron: '0 9 * * *',
  }),
  'payments.check_pending': define({
    payload: z.object({}).strict(),
    description: 'Revérifie auprès de PawaPay les paiements et remboursements restés en attente (callback perdu).',
    retryLimit: 0,
    retryDelaySeconds: 0,
    retryBackoff: false,
    expireInSeconds: 50,
    cron: '* * * * *',
  }),
  'payments.reconcile': define({
    payload: z.object({}).strict(),
    description: 'Rapprochement quotidien des paiements Mobile Money des deux derniers jours.',
    retryLimit: 2,
    retryDelaySeconds: 600,
    retryBackoff: false,
    expireInSeconds: 1800,
    cron: '30 4 * * *',
  }),
  'newsletter.send': define({
    payload: z.object({ campaignId: z.uuid() }).strict(),
    description: 'Envoie une newsletter aux clients ayant accepté les e-mails commerciaux (reprise possible).',
    retryLimit: 3,
    retryDelaySeconds: 120,
    retryBackoff: true,
    expireInSeconds: 1800,
  }),
  'notifications.send': define({
    payload: z.object({ notificationId: z.uuid() }).strict(),
    description: 'Envoie un e-mail, un SMS ou un message WhatsApp.',
    retryLimit: 5,
    retryDelaySeconds: 30,
    retryBackoff: true,
    expireInSeconds: 120,
  }),
  'whatsapp.submit_templates': define({
    payload: z.object({}).strict(),
    description: 'Soumet à Meta, par NufiSend, les modèles WhatsApp en attente de soumission.',
    retryLimit: 5,
    retryDelaySeconds: 60,
    retryBackoff: true,
    expireInSeconds: 900,
  }),
  'whatsapp.refresh_templates': define({
    payload: z.object({ force: z.boolean().optional() }).strict(),
    description: 'Relit le statut des modèles WhatsApp en cours d’examen (annonce de NufiSend perdue).',
    retryLimit: 3,
    retryDelaySeconds: 60,
    retryBackoff: true,
    expireInSeconds: 120,
    cron: '*/15 * * * *',
  }),
} as const satisfies Record<string, JobDefinition>;

export type JobName = keyof typeof jobDefinitions;
export type JobPayload<N extends JobName> = z.infer<(typeof jobDefinitions)[N]['payload']>;

export const jobNames = Object.keys(jobDefinitions) as JobName[];
