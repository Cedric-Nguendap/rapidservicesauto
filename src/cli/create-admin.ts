/**
 * Garantit que le compte ADMIN_EMAIL est super administrateur (créé s'il n'existe pas).
 * Sans effet sur le mot de passe d'un compte existant.
 * Variables : ADMIN_EMAIL, ADMIN_NAME, ADMIN_PASSWORD (jamais conservées ni journalisées).
 */
import { ensureSuperAdmin } from '@/modules/identity';
import { closeDb } from '@/platform/db/client';
import { createLogger } from '@/platform/logger';

const log = createLogger({ service: 'cli' });

async function main() {
  const { ADMIN_EMAIL: email, ADMIN_NAME: name = 'Administrateur', ADMIN_PASSWORD: password } = process.env;
  if (!email || !password) throw new Error('ADMIN_EMAIL et ADMIN_PASSWORD sont obligatoires');
  const result = await ensureSuperAdmin({ name, email, password });
  log.info({ created: 'Super administrateur créé', promoted: 'Compte existant promu super administrateur (mot de passe inchangé)', unchanged: 'Ce compte est déjà super administrateur : rien n’a été modifié' }[result]);
  await closeDb();
  process.exit(0);
}

main().catch((error: unknown) => {
  log.error('Création impossible', { error });
  process.exit(1);
});
