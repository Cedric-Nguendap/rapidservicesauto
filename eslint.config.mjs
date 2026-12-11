import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';

/**
 * Règles de frontières (architecture §1.4) :
 * - l'interface (app/, ui/, features/) n'accède jamais directement à la base de données
 *   ni aux adaptateurs externes : elle passe par l'API publique des modules ;
 * - les adaptateurs externes ne sont utilisés que par les modules.
 */
const forbiddenFromUi = {
  patterns: [
    {
      group: ['@/platform/db', '@/platform/db/*', '**/infra/*', '@/integrations/*'],
      message:
        "L'interface ne doit pas accéder à la base ni aux adaptateurs : passer par l'API publique d'un module (modules/<module>/index.ts).",
    },
  ],
};

const config = [
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    ignores: ['.next/**', 'dist/**', 'drizzle/**', 'node_modules/**', 'coverage/**', 'next-env.d.ts'],
  },
  {
    files: ['src/app/**/*.{ts,tsx}', 'src/ui/**/*.{ts,tsx}', 'src/features/**/*.{ts,tsx}'],
    ignores: ['src/app/api/**'],
    rules: {
      'no-restricted-imports': ['error', forbiddenFromUi],
    },
  },
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-console': 'error',
    },
  },
];

export default config;
