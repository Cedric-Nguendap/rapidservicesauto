import { defineConfig } from 'tsup';

/**
 * Construit le worker et le script de migration en fichiers autonomes (dist/worker.js, dist/migrate.js)
 * pour l'image Docker : toutes les dépendances sont incluses, sauf les modules natifs optionnels.
 */
export default defineConfig({
  entry: {
    worker: 'src/worker/index.ts',
    migrate: 'src/platform/db/migrate-cli.ts',
  },
  format: ['cjs'],
  platform: 'node',
  target: 'node20',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  noExternal: [/.*/],
  external: ['pg-native'],
  esbuildOptions(options) {
    // `server-only` protège le code serveur dans Next.js ; hors de Next il doit être neutre.
    options.alias = { ...options.alias, 'server-only': './src/platform/server-only-noop.ts' };
  },
});
