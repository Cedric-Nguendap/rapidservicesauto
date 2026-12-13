import { expect, type Page } from '@playwright/test';

/** Fichier de session de l'administrateur, écrit par auth.setup.ts. */
export const ADMIN_STATE = 'test-results/.auth/admin.json';

/** Attend la fin de l'hydratation (raccourcis clavier, formulaires clients). */
export async function hydrated(page: Page) {
  await page.waitForLoadState('networkidle');
  await page.waitForFunction(() => document.readyState === 'complete');
}

/** Message de retour d'une action serveur (succès ou erreur). */
export function feedback(page: Page) {
  return page.locator('[role=status], [role=alert]');
}

/** Collecte les erreurs JavaScript de la page : un scénario se termine sans erreur. */
export function trackPageErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return { assertNone: () => expect(errors, 'erreurs JavaScript dans la page').toEqual([]) };
}

/** Téléphone fictif unique par exécution (les commandes sont retrouvées par numéro + téléphone). */
export function fictivePhone() {
  return `077 ${String(Date.now() % 1_000_000).padStart(6, '0').replace(/(\d{2})(\d{2})(\d{2})/, '$1 $2 $3')}`;
}

/** Période « du 1er janvier à aujourd'hui » au format des exports. */
export function yearToDate() {
  const today = new Date().toISOString().slice(0, 10);
  return `du=${today.slice(0, 4)}-01-01&au=${today}`;
}

/** Valide la fenêtre de confirmation de l'application (« Oui, supprimer », « Oui, annuler »…). */
export async function confirmDialog(page: Page) {
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: /^Oui, / }).click();
  await expect(dialog).toBeHidden();
}
