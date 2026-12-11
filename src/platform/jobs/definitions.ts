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
} as const satisfies Record<string, JobDefinition>;

export type JobName = keyof typeof jobDefinitions;
export type JobPayload<N extends JobName> = z.infer<(typeof jobDefinitions)[N]['payload']>;

export const jobNames = Object.keys(jobDefinitions) as JobName[];
