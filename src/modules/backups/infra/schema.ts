import { sql } from 'drizzle-orm';
import { bigint, boolean, date, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { at, id } from '@/platform/db/columns';

/**
 * Historique des sauvegardes (planifiées ou demandées depuis Paramètres › Sauvegardes).
 * Une seule sauvegarde « en cours » à la fois (index unique partiel) : deux déclenchements simultanés
 * n'en lancent qu'une.
 */
export const backupRuns = pgTable(
  'backup_runs',
  {
    id: id(),
    /** scheduled : heure réglée ; manual : bouton « Sauvegarder maintenant ». */
    trigger: text().notNull(),
    /** running | succeeded | failed */
    status: text().notNull(),
    /** Jour (heure de Libreville) couvert par une sauvegarde planifiée. */
    scheduledFor: date({ mode: 'string' }),
    requestedBy: uuid(),
    startedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    finishedAt: at(),
    /** Destination au moment de la sauvegarde : « Serveur » ou « gs://compartiment ». */
    destination: text().notNull(),
    databaseFile: text(),
    databaseBytes: bigint({ mode: 'number' }),
    filesFile: text(),
    filesBytes: bigint({ mode: 'number' }),
    /** Fichiers Google Cloud nouvellement copiés dans le compartiment des sauvegardes. */
    mirroredCount: integer().notNull().default(0),
    mirroredBytes: bigint({ mode: 'number' }).notNull().default(0),
    offsite: boolean().notNull().default(false),
    /** Remarques (ex. fichiers Google Cloud non copiés faute de destination Google Cloud). */
    notes: text(),
    error: text(),
  },
  (t) => [
    uniqueIndex('backup_runs_one_running_idx').on(t.status).where(sql`status = 'running'`),
    index('backup_runs_started_idx').on(t.startedAt),
  ],
);

/** Fichiers des compartiments de stockage déjà copiés dans le compartiment des sauvegardes (copie incrémentale). */
export const backupMirroredObjects = pgTable(
  'backup_mirrored_objects',
  {
    visibility: text().notNull(),
    name: text().notNull(),
    generation: text().notNull(),
    /** Nom de la copie dans le compartiment des sauvegardes. */
    copyName: text().notNull(),
    size: bigint({ mode: 'number' }).notNull(),
    copiedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.visibility, t.name] })],
);
