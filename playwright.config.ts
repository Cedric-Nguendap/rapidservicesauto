import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

/**
 * Tests de bout en bout (navigateur réel) : `pnpm test:e2e`.
 *
 * Prérequis : base migrée avec les données de démonstration (`pnpm db:migrate`,
 * `pnpm seed:demo`) et compte administrateur (`pnpm admin:create`).
 * Les identifiants sont lus dans ADMIN_EMAIL / ADMIN_PASSWORD (fichier .env).
 * Le serveur de développement est réutilisé s'il tourne déjà, sinon il est démarré.
 */
if (existsSync('.env')) process.loadEnvFile('.env');

const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:3000';

export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results/e2e',
  // Les scénarios partagent la même base : exécution en série, ordre déterministe.
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  // La première compilation d'une page en développement peut être lente.
  timeout: 180_000,
  expect: { timeout: 20_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    locale: 'fr-FR',
    timezoneId: 'Africa/Libreville',
    navigationTimeout: 120_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
      dependencies: ['setup'],
    },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : { command: 'pnpm dev', url: baseURL, reuseExistingServer: true, timeout: 240_000 },
});
