import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { ADMIN_STATE, feedback, hydrated, trackPageErrors } from './helpers';

/**
 * Paramètres › Sauvegardes : réglage depuis le back-office, sauvegarde à la demande exécutée par le worker,
 * historique. Avec l'image Docker (pg_dump et gpg installés, E2E_BACKUP_TOOLS=1) la sauvegarde doit réussir ;
 * sans ces outils (poste de développement), l'échec doit être enregistré et expliqué.
 */
test('sauvegardes : réglage, sauvegarde à la demande et historique', async ({ browser }) => {
  test.setTimeout(180_000);
  const admin = await (await browser.newContext({ storageState: ADMIN_STATE })).newPage();
  const errors = trackPageErrors(admin);
  const realTools = process.env.E2E_BACKUP_TOOLS === '1';

  await admin.goto('/admin/parametres/sauvegardes');
  await hydrated(admin);
  await expect(admin.getByRole('heading', { name: 'Réglages' })).toBeVisible();

  // Phrase trop courte : refusée avec un message sur le champ.
  await admin.getByRole('switch', { name: 'Sauvegarde automatique chaque jour' }).check({ force: true });
  await admin.fill('[name=time]', '03:15');
  await admin.fill('[name=keepDays]', '10');
  await admin.selectOption('[name=destination]', 'local');
  await admin.fill('[name=passphrase]', 'courte');
  await admin.evaluate(() => document.querySelector<HTMLInputElement>('[name=passphrase]')?.removeAttribute('minlength'));
  await admin.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(admin.getByText('16 caractères minimum')).toBeVisible();

  await admin.fill('[name=passphrase]', 'phrase de chiffrement e2e assez longue');
  await admin.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(feedback(admin).filter({ hasText: 'Réglages enregistrés' })).toBeVisible();

  await admin.reload();
  await hydrated(admin);
  await expect(admin.locator('[name=time]')).toHaveValue('03:15');
  await expect(admin.getByText(/Enregistrée\. Laisser vide pour la conserver/)).toBeVisible();
  await expect(admin.getByText('Serveur seulement').first()).toBeVisible();

  if (realTools) {
    await admin.getByRole('button', { name: 'Tester la configuration' }).click();
    await expect(feedback(admin).filter({ hasText: /Configuration prête : pg_dump \(PostgreSQL\) 16/ })).toBeVisible();
  }

  const history = admin.locator('section').filter({ has: admin.getByRole('heading', { name: 'Historique' }) });
  const rows = history.locator('tbody tr');
  const before = await rows.count();
  await admin.getByRole('button', { name: 'Sauvegarder maintenant' }).click();
  await expect(feedback(admin).filter({ hasText: 'Sauvegarde lancée' })).toBeVisible();

  // Le worker exécute la sauvegarde : une nouvelle ligne apparaît en tête de l'historique, puis se termine.
  const row = rows.first();
  await expect(async () => {
    await admin.reload();
    expect(await rows.count()).toBeGreaterThan(before);
    await expect(row).not.toContainText('En cours', { timeout: 1_000 });
  }).toPass({ timeout: 120_000, intervals: [2_000] });
  await expect(row).toContainText('Manuelle');
  if (realTools) {
    await expect(row).toContainText(/Base \d/);
    await expect(admin.getByText('À jour')).toBeVisible();
  } else {
    await expect(row).toContainText(/Réussie|pg_dump introuvable/);
  }

  if (await row.getByText('Réussie').count()) {
    // Téléchargement de la copie chiffrée de la base depuis l'historique.
    const [download] = await Promise.all([admin.waitForEvent('download'), row.getByRole('link', { name: /Télécharger base/ }).click()]);
    expect(download.suggestedFilename()).toMatch(/-base-\d{8}T\d{6}Z\.dump\.gpg$/);
    const content = await readFile(await download.path());
    // Message OpenPGP (premier octet : bit 7 levé), jamais le dump en clair (« PGDMP »).
    expect(content[0]! & 0x80).toBe(0x80);
    expect(content.subarray(0, 5).toString()).not.toBe('PGDMP');
  } else {
    await expect(row.getByRole('link', { name: /Télécharger/ })).toHaveCount(0);
  }
  await admin.screenshot({ path: 'test-results/sauvegardes.png', fullPage: true });
  errors.assertNone();
});
