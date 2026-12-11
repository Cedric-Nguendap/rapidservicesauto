/**
 * Crée le premier super administrateur.
 * Variables : ADMIN_EMAIL, ADMIN_NAME, ADMIN_PASSWORD (jamais conservées ni journalisées).
 */
import { createFirstAdmin } from '@/modules/identity';
import { closeDb } from '@/platform/db/client';
import { createLogger } from '@/platform/logger';

const log = createLogger({ service: 'cli' });

async function main() {
  const { ADMIN_EMAIL: email, ADMIN_NAME: name = 'Administrateur', ADMIN_PASSWORD: password } = process.env;
  if (!email || !password) throw new Error('ADMIN_EMAIL et ADMIN_PASSWORD sont obligatoires');
  const result = await createFirstAdmin({ name, email, password });
  log.info(result === 'created' ? 'Super administrateur créé' : 'Un super administrateur existe déjà : rien n’a été modifié');
  await closeDb();
  process.exit(0);
}

main().catch((error: unknown) => {
  log.error('Création impossible', { error });
  process.exit(1);
});
