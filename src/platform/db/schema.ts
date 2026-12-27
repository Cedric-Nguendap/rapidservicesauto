/**
 * Point d'agrégation des schémas Drizzle.
 * Chaque module déclare ses tables dans son propre fichier `schema.ts` et les ré-exporte ici.
 * drizzle-kit lit ce fichier pour générer les migrations SQL (dossier /drizzle).
 */
export * from '@/platform/audit/schema';
export * from '@/platform/settings/schema';
export * from '@/platform/health/schema';
export * from '@/platform/http/schema';
export * from '@/platform/sequences/schema';
export * from '@/platform/alerts/schema';
export * from '@/platform/integrations/schema';
export * from '@/modules/identity/infra/schema';
export * from '@/modules/customers/infra/schema';
export * from '@/modules/media/infra/schema';
export * from '@/modules/vehicles/infra/schema';
export * from '@/modules/catalog/infra/schema';
export * from '@/modules/inventory/infra/schema';
export * from '@/modules/pricing/infra/schema';
export * from '@/modules/fulfillment/infra/schema';
export * from '@/modules/payments/infra/schema';
export * from '@/modules/sales/infra/schema';
export * from '@/modules/billing/infra/schema';
export * from '@/modules/content/infra/schema';
export * from '@/modules/requests/infra/schema';
export * from '@/modules/engagement/infra/schema';
export * from '@/modules/notifications/infra/schema';
export * from '@/modules/garage/infra/schema';
export * from '@/modules/quotes/infra/schema';
export * from '@/modules/interventions/infra/schema';
export * from '@/modules/purchasing/infra/schema';
export * from '@/modules/offline/infra/schema';
export * from '@/modules/backups/infra/schema';
