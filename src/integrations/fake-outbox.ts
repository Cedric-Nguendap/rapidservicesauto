import 'server-only';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { getEnv } from '@/platform/config/env';
import { uuidv7 } from '@/platform/ids';

/** Écrit un message sortant sur disque (développement et tests uniquement). */
export async function writeToOutbox(channel: 'email' | 'sms', message: unknown): Promise<string> {
  const env = getEnv();
  if (env.APP_ENV === 'production') throw new Error('Adaptateur fake interdit en production');
  const id = uuidv7();
  const dir = path.resolve(env.FAKE_DATA_DIR, 'outbox');
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${id}-${channel}.json`), JSON.stringify(message, null, 2));
  return id;
}
