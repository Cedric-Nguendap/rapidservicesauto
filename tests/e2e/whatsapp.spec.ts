import { expect, test } from '@playwright/test';
import { ADMIN_STATE, feedback, hydrated, trackPageErrors } from './helpers';

test.use({ storageState: ADMIN_STATE });

/** Sans clé NufiSend, hors production, le canal est simulé : aucun message ni modèle ne sort. */
test('WhatsApp : activer le canal et soumettre les modèles', async ({ page }) => {
  const errors = trackPageErrors(page);
  await page.goto('/admin/notifications/whatsapp');
  await hydrated(page);
  await page.getByRole('button', { name: 'Synchroniser les modèles' }).click();
  await expect(feedback(page).filter({ hasText: 'Synchronisation faite' })).toBeVisible();

  const quote = page.locator('details').filter({ hasText: 'Devis disponible' });
  await expect(quote.locator('summary')).toContainText('Avec document');
  await quote.locator('summary').click();
  await expect(quote.getByRole('heading', { name: 'Avec le document PDF joint' })).toBeVisible();
  await expect(quote.getByLabel('Texte du modèle').first()).toHaveValue(/Bonjour {{name}}, votre devis {{number}}/);

  const channel = page.getByRole('switch', { name: 'Envoyer les messages par WhatsApp' });
  if (!(await channel.isChecked())) await channel.locator('..').click();
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(feedback(page).filter({ hasText: 'WhatsApp est utilisé' })).toBeVisible();
  // Réglage rendu à son état de départ pour les autres scénarios.
  await channel.locator('..').click();
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(feedback(page).filter({ hasText: 'WhatsApp n’est plus utilisé' })).toBeVisible();
  errors.assertNone();
});
