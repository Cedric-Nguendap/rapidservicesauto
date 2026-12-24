import { expect, test } from '@playwright/test';
import { ADMIN_STATE, feedback, fictivePhone, hydrated, trackPageErrors } from './helpers';

/** Véhicule rendu avant le paiement complet : acompte, motif, échéance, puis suivi de la dette. */
test('impayé : acompte, restitution avec reste à payer, facture impayée et dette du client', async ({ browser }) => {
  test.setTimeout(360_000);
  const admin = await (await browser.newContext({ storageState: ADMIN_STATE })).newPage();
  const errors = trackPageErrors(admin);
  const name = `Client impayé E2E ${Date.now().toString(36)}`;
  await admin.goto('/admin/interventions/nouvelle');
  await hydrated(admin);
  await admin.fill('[name=contactName]', name);
  await admin.fill('[name=contactPhone]', fictivePhone());
  await admin.fill('[name=vehicleText]', 'Toyota Hilux 2018 (fictif)');
  await admin.fill('[name=reportedProblem]', 'Vidange et plaquettes (fictif)');
  await admin.getByRole('button', { name: 'Ouvrir l’intervention' }).click();
  await admin.waitForURL(/\/admin\/interventions\/[0-9a-f-]{36}$/);
  await hydrated(admin);

  const step = async (label: string) => {
    await admin.getByRole('button', { name: label }).click();
    await expect(feedback(admin).filter({ hasText: 'Étape enregistrée' }).first()).toBeVisible();
  };
  await step('Commencer le diagnostic');
  await step('Commencer la réparation');
  await step('Travaux terminés');
  await step('Véhicule prêt');

  // Facture de 30 000, acompte de 10 000.
  await admin.getByRole('button', { name: /Ajouter une ligne/ }).click();
  await admin.getByLabel('Désignation').fill('Vidange et plaquettes (fictif)');
  await admin.getByLabel('Prix', { exact: true }).fill('30000');
  await admin.getByRole('button', { name: 'Émettre la facture' }).click();
  await expect(feedback(admin).filter({ hasText: /Facture FAC-\d{4}-\d{6} émise/ })).toBeVisible();
  const invoice = (await admin.getByText(/FAC-\d{4}-\d{6}/).first().innerText()).match(/FAC-\d{4}-\d{6}/)![0];
  await admin.getByLabel('Montant (FCFA)').fill('10000');
  await admin.getByRole('button', { name: /^Encaisser/ }).click();
  await expect(feedback(admin).filter({ hasText: /Paiement partiel de 10\s000\sFCFA encaissé : reçu émis, reste 20\s000\sFCFA/ })).toBeVisible();

  // Restitution : sans motif, refusée ; avec un second acompte, un motif et une échéance, acceptée.
  const release = admin.getByRole('region', { name: 'Restitution du véhicule' });
  await expect(release.getByText(/Il reste 20\s000\sFCFA à payer/)).toBeVisible();
  await release.getByRole('button', { name: 'Restituer le véhicule' }).click();
  await expect(feedback(admin).filter({ hasText: /indiquez le motif/ }).first()).toBeVisible();
  await release.getByLabel('Montant encaissé maintenant (FCFA)').fill('5000');
  await release.getByLabel('Motif ou accord avec le client').fill('Client régulier : solde à la fin du mois (fictif)');
  const due = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
  await release.getByLabel('Échéance de paiement').fill(due);
  await release.getByRole('button', { name: 'Restituer le véhicule' }).click();
  await expect(feedback(admin).filter({ hasText: 'Véhicule restitué.' })).toBeVisible();
  await expect(admin.getByText('Restitué', { exact: true }).first()).toBeVisible();
  await expect(admin.getByText(/^Reste 15\s000\sFCFA$/).first()).toBeVisible();
  await expect(admin.getByText('Client régulier : solde à la fin du mois (fictif)').first()).toBeVisible();

  // Factures impayées : la facture apparaît avec son reste et son échéance.
  await admin.goto('/admin/factures?statut=unpaid');
  const row = admin.getByRole('row').filter({ hasText: invoice });
  await expect(row).toBeVisible();
  await expect(row.getByText(/15\s000\sFCFA/)).toBeVisible();
  await admin.goto('/admin/factures?statut=overdue');
  await expect(admin.getByRole('row').filter({ hasText: invoice })).toHaveCount(0);

  // Fiche client : la dette est visible.
  await admin.goto(`/admin/clients?dettes=1&q=${encodeURIComponent(name)}`);
  await admin.getByRole('link', { name }).first().click();
  await admin.waitForURL(/\/admin\/clients\/[0-9a-f-]{36}$/);
  await expect(admin.getByText(/^Doit 15\s000\sFCFA$/)).toBeVisible();
  await expect(admin.getByRole('heading', { name: 'Dettes' })).toBeVisible();
  errors.assertNone();
});
