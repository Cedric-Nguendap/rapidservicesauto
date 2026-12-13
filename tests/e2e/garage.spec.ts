import { expect, test } from '@playwright/test';
import { ADMIN_STATE, feedback, hydrated, trackPageErrors, confirmDialog } from './helpers';

test('le site présente les prestations de l’atelier', async ({ page }) => {
  const errors = trackPageErrors(page);
  await page.goto('/garage');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/Entretien/i);
  const first = page.locator('main h3 a').first();
  await expect(first).toBeVisible();
  await first.click();
  await page.waitForURL(/\/garage\/prestations\//);
  await expect(page.locator('main').getByRole('link', { name: /Demander un devis/i })).toBeVisible();
  errors.assertNone();
});

test.describe('planning de l’atelier', () => {
  test.use({ storageState: ADMIN_STATE });

  test('horaires et fermetures', async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.goto('/admin/planning');
    await hydrated(page);
    await page.getByRole('button', { name: 'Enregistrer les horaires' }).click();
    await expect(feedback(page).filter({ hasText: 'Horaires enregistrés' })).toBeVisible();

    const reason = `Fermeture E2E ${Date.now()}`;
    await page.fill('[name=startsAt]', '2030-01-01T08:00');
    await page.fill('[name=endsAt]', '2030-01-01T18:00');
    await page.fill('[name=reason]', reason);
    await page.getByRole('button', { name: 'Ajouter la fermeture' }).click();
    const row = page.locator('li').filter({ hasText: reason });
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Supprimer' }).click();
    await confirmDialog(page);
    await expect(row).toHaveCount(0);
    errors.assertNone();
  });
});
