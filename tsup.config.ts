import { defineConfig } from 'tsup';

/**
 * Construit le worker et le script de migration en fichiers autonomes (dist/worker.js, dist/migrate.js, dist/create-admin.js, dist/seed-demo.js, dist/restore-backup.js)
 * pour l'image Docker : toutes les dépendances sont incluses, sauf les modules natifs (voir `external`).
 */
const NATIVE = ['pg-native', 'sharp', '@react-pdf/renderer'];

export default defineConfig({
  entry: {
    worker: 'src/worker/index.ts',
    migrate: 'src/platform/db/migrate-cli.ts',
    // Création du premier administrateur en production : node dist/create-admin.js
    'create-admin': 'src/cli/create-admin.ts',
    // Données de démonstration : node dist/seed-demo.js [--referentiel] [--force]
    'seed-demo': 'src/cli/seed-demo.ts',
    // Restauration complète d'une sauvegarde : node dist/restore-backup.js <fichier> | --derniere
    'restore-backup': 'src/cli/restore-backup.ts',
  },
  format: ['cjs'],
  platform: 'node',
  target: 'node20',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  // Modules natifs ou chargeant des fichiers à l'exécution : fournis par node_modules
  // (dans l'image, celui du dossier autonome de Next.js, qui les embarque déjà).
  external: NATIVE,
  noExternal: [new RegExp(`^(?!(${NATIVE.join('|')})(/|$))`)],
  esbuildOptions(options) {
    // `server-only` protège le code serveur dans Next.js ; hors de Next il doit être neutre.
    options.alias = { ...options.alias, 'server-only': './src/platform/server-only-noop.ts' };
  },
});
