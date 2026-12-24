import { expect, test } from '@playwright/test';
import { ADMIN_STATE, feedback, fictivePhone, hydrated, trackPageErrors } from './helpers';

/** Réception d'un véhicule, suivi de l'atelier jusqu'à la restitution, vu aussi par le client. */
test('intervention : réception, réparation, chronomètre, restitution, suivi client', async ({ browser }) => {
  test.setTimeout(360_000);
  const admin = await (await browser.newContext({ storageState: ADMIN_STATE })).newPage();
  const errors = trackPageErrors(admin);
  await admin.goto('/admin/interventions/nouvelle');
  await hydrated(admin);
  await admin.fill('[name=contactName]', 'Client atelier E2E');
  await admin.fill('[name=contactPhone]', fictivePhone());
  await admin.fill('[name=vehicleText]', 'Mitsubishi L200 2019 (fictif)');
  await admin.fill('[name=reportedProblem]', 'Bruit de roulement à l’arrière (fictif)');
  await admin.fill('[name=mileageIn]', '123456');
  await admin.getByRole('button', { name: 'Ouvrir l’intervention' }).click();
  await admin.waitForURL(/\/admin\/interventions\/[0-9a-f-]{36}$/);
  await hydrated(admin);
  await expect(admin.getByText('Réception', { exact: true }).first()).toBeVisible();
  const link = await admin.locator('[name=url]').inputValue();

  const step = async (label: string) => {
    await admin.getByRole('button', { name: label }).click();
    await expect(feedback(admin).filter({ hasText: 'Étape enregistrée' }).first()).toBeVisible();
  };
  await step('Commencer le diagnostic');
  await admin.fill('[name=diagnosis]', 'Roulement arrière gauche usé (fictif)');
  await admin.getByRole('button', { name: 'Enregistrer la fiche' }).click();
  await expect(feedback(admin).filter({ hasText: 'Fiche enregistrée' })).toBeVisible();
  await admin.getByLabel('Nouvelle tâche').fill('Remplacer le roulement arrière gauche');
  await admin.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(admin.getByText('Remplacer le roulement arrière gauche')).toBeVisible();
  await step('Commencer la réparation');

  await admin.getByRole('button', { name: 'Démarrer le chronomètre' }).click();
  await expect(feedback(admin).filter({ hasText: 'Chronomètre démarré' })).toBeVisible();
  await admin.getByRole('button', { name: /^Arrêter/ }).click();
  await expect(feedback(admin).filter({ hasText: 'Temps enregistré' })).toBeVisible();
  // Pièce du catalogue : réservée à l'ajout, sortie du stock une fois posée.
  await admin.getByPlaceholder('Ajouter une pièce : nom, SKU, référence OEM').fill('DEMO');
  await admin.getByRole('button', { name: /[1-9]\d* en stock/ }).first().click();
  await admin.getByRole('button', { name: 'Ajouter', exact: true }).last().click();
  await expect(feedback(admin).filter({ hasText: 'Pièce ajoutée et réservée' })).toBeVisible();
  await admin.getByRole('button', { name: 'Posée', exact: true }).click();
  await expect(feedback(admin).filter({ hasText: 'Pièce posée' })).toBeVisible();
  await admin.getByRole('button', { name: 'Fait', exact: true }).click();
  await expect(admin.getByRole('button', { name: 'Rouvrir' })).toBeVisible();
  await admin.fill('[name=body]', 'Roulement remplacé, essai routier concluant.');
  await admin.getByRole('button', { name: 'Message visible par le client' }).click();
  await expect(feedback(admin).filter({ hasText: 'Message visible par le client ajouté' })).toBeVisible();

  await step('Travaux terminés');
  await step('Véhicule prêt');
  await admin.getByRole('button', { name: 'Restituer le véhicule' }).click();
  await expect(feedback(admin).filter({ hasText: /Aucune facture/ }).first()).toBeVisible();
  // Facture : pièce posée reprise, main-d'œuvre ajoutée, puis encaissement au comptoir.
  await admin.getByRole('button', { name: /Ajouter une ligne/ }).click();
  await admin.getByLabel('Désignation').fill('Remplacement roulement (fictif)');
  await admin.getByLabel('Prix', { exact: true }).fill('15000');
  await admin.getByRole('button', { name: 'Émettre la facture' }).click();
  await expect(feedback(admin).filter({ hasText: /Facture FAC-\d{4}-\d{6} émise/ })).toBeVisible();
  await admin.getByRole('button', { name: /^Encaisser/ }).click();
  await expect(feedback(admin).filter({ hasText: /encaissé : reçu émis/ })).toBeVisible();
  await expect(admin.getByText('Réglée', { exact: true })).toBeVisible();
  await step('Restituer le véhicule');
  await expect(admin.getByText('Restitué', { exact: true }).first()).toBeVisible();
  errors.assertNone();

  const guest = await (await browser.newContext()).newPage();
  const guestErrors = trackPageErrors(guest);
  await guest.goto(link.replace(/^https?:\/\/[^/]+/, ''));
  await expect(guest.getByRole('heading', { name: /Mitsubishi L200/ })).toBeVisible();
  await expect(guest.getByText('Roulement remplacé, essai routier concluant.')).toBeVisible();
  await expect(guest.getByRole('heading', { name: 'Pièces posées' })).toBeVisible();
  await expect(guest.getByRole('link', { name: /^Facture FAC-.*\(PDF\)$/ })).toBeVisible();
  await expect(guest.getByText('Réglée', { exact: true })).toBeVisible();
  const pdf = await guest.request.get(await guest.getByRole('link', { name: /^Facture FAC-/ }).getAttribute('href') ?? '');
  expect(pdf.headers()['content-type']).toBe('application/pdf');
  await expect(guest.getByText('Prêt : vous pouvez venir le récupérer')).toBeVisible();
  // Les notes internes et le temps passé ne sont jamais montrés au client.
  await expect(guest.getByText('Temps passé')).toHaveCount(0);
  guestErrors.assertNone();
});
