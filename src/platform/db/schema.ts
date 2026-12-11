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
export * from '@/modules/identity/infra/schema';
export * from '@/modules/customers/infra/schema';
export * from '@/modules/notifications/infra/schema';
