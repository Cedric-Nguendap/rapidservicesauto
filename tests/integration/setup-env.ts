import { afterAll, inject } from 'vitest';
import { closeDb } from '@/platform/db/client';
import { stopProducer } from '@/platform/jobs';

// Environnement minimal de test : base éphémère du conteneur, adaptateurs fake.
process.env.APP_ENV = 'test';
process.env.APP_URL = 'http://localhost:3000';
process.env.DATABASE_URL = inject('databaseUrl');
process.env.LOG_LEVEL = 'error';

afterAll(async () => {
  await stopProducer();
  await closeDb();
});
