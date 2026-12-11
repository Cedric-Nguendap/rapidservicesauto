/**
 * Point d'agrégation des schémas Drizzle.
 * Chaque module déclare ses tables dans son propre fichier `schema.ts` et les ré-exporte ici.
 * drizzle-kit lit ce fichier pour générer les migrations SQL (dossier /drizzle).
 */
export * from '@/platform/audit/schema';
export * from '@/platform/settings/schema';
export * from '@/platform/health/schema';
