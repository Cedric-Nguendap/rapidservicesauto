import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, localDay } from '@/modules/garage';
import { ensureDefaultRoles, getUserPermissions, inviteStaff } from '@/modules/identity';
import { roles, users } from '@/modules/identity/infra/schema';
import { createQuote, getQuote, recordQuoteDecision, saveQuoteDraft, sendQuote } from '@/modules/quotes';
import { getDb } from '@/platform/db/client';
import { systemActor, type Actor } from '@/platform/rbac';
import {
  addInterventionNote, addTask, assignMechanic, changePhase, getIntervention, getInterventionForCustomer, linkQuote, listInterventions,
  openIntervention, startTimer, stopTimer, type OpenInterventionInput,
} from './index';

const root = systemActor('test');
let mechanic: Actor;
let other: Actor;

async function staff(name: string, email: string): Promise<Actor> {
  const [role] = await getDb().select().from(roles).where(eq(roles.code, 'mechanic'));
  const userId = await inviteStaff(root, { name, email, phone: null, jobTitle: null, roleIds: [role!.id] });
  await getDb().update(users).set({ status: 'active' }).where(eq(users.id, userId));
  return { type: 'user', userId, name, isStaff: true, permissions: (await getUserPermissions(userId)).permissions };
}

const walkIn = (over: Partial<OpenInterventionInput> = {}): OpenInterventionInput => ({
  customerId: null, contactName: 'Client atelier test', contactPhone: '+241 77 10 20 30', contactEmail: null, customerVehicleId: null,
  vehicleText: 'Nissan Navara 2016', appointmentId: null, quoteId: null, reportedProblem: 'Claquement train avant', mileageIn: 154_000, estimatedCompletionAt: null, ...over,
});

async function acceptedQuote() {
  const { id } = await createQuote(root, {
    customerId: null, contactName: 'Client devis atelier', contactPhone: '+241 77 40 50 60', contactEmail: null, customerVehicleId: null,
    vehicleText: 'Toyota Prado', kind: 'workshop', requestId: null, appointmentId: null, validUntil: addDays(localDay(new Date()), 10),
  });
  await saveQuoteDraft(root, id, {
    validUntil: addDays(localDay(new Date()), 10), notesToCustomer: null, lines: [
      { lineType: 'labor', description: 'Remplacement rotules', quantity: '2', unitPrice: 8_000n, serviceId: null, variantId: null },
      { lineType: 'part', description: 'Rotule (fictive)', quantity: '2', unitPrice: 15_000n, serviceId: null, variantId: null },
      { lineType: 'labor', description: 'Parallélisme', quantity: '1', unitPrice: 12_000n, serviceId: null, variantId: null },
    ],
  });
  await sendQuote(root, id);
  return id;
}

beforeAll(async () => {
  await ensureDefaultRoles();
  mechanic = await staff('Mécanicien atelier test', 'meca-atelier@exemple.test');
  other = await staff('Autre mécanicien test', 'meca-autre@exemple.test');
});

describe('cycle d’une intervention', () => {
  let id: string;

  it('ouvre une intervention et limite le mécanicien à ses véhicules', async () => {
    ({ id } = await openIntervention(root, walkIn()));
    await assignMechanic(root, id, mechanic.userId!, 'lead');
    const i = (await getIntervention(root, id))!;
    expect(i).toMatchObject({ phase: 'intake', mileageIn: 154_000 });
    expect(i.number).toMatch(/^INT-\d{4}-\d{6}$/);
    expect(i.team).toEqual([expect.objectContaining({ name: 'Mécanicien atelier test', role: 'lead' })]);

    expect(await getIntervention(other, id)).toBeNull();
    expect((await listInterventions(other, {})).rows.some((r) => r.id === id)).toBe(false);
    expect((await listInterventions(mechanic, {})).rows.some((r) => r.id === id)).toBe(true);
    await expect(changePhase(other, id, 'diagnosis', null)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(openIntervention(mechanic, walkIn())).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('le mécanicien avance son travail, chronomètre son temps, mais ne déclare pas le véhicule prêt', async () => {
    await changePhase(mechanic, id, 'diagnosis', null);
    await changePhase(mechanic, id, 'in_progress', null);
    await addTask(mechanic, id, 'Contrôler les rotules');
    await startTimer(mechanic, id, new Date(Date.now() - 30 * 60_000));
    await expect(startTimer(mechanic, id)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await stopTimer(mechanic, id)).toBeGreaterThanOrEqual(30);
    await startTimer(mechanic, id);
    await changePhase(mechanic, id, 'done', null); // arrête le chronomètre en cours
    const i = (await getIntervention(mechanic, id))!;
    expect(i.runningTimer).toBeNull();
    expect(i.time).toHaveLength(2);
    expect(i.completedAt).toBeInstanceOf(Date);
    await expect(changePhase(mechanic, id, 'ready', null)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('restitution : facture ou dérogation motivée, puis plus de modification', async () => {
    await changePhase(root, id, 'ready', null);
    await expect(changePhase(root, id, 'released', null)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    await changePhase(root, id, 'released', 'Garantie : travaux non facturés');
    const i = (await getIntervention(root, id))!;
    expect(i).toMatchObject({ phase: 'released', releaseOverride: 'Garantie : travaux non facturés' });
    expect(i.history.map((h) => h.h.toPhase)).toEqual(['intake', 'diagnosis', 'in_progress', 'done', 'ready', 'released']);
    await expect(addTask(root, id, 'Trop tard')).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
  });

  it('le client suit l’avancement sans voir les notes internes', async () => {
    const { id: other2, number } = await openIntervention(root, walkIn());
    await addInterventionNote(root, other2, 'Client pressé, ne pas rappeler avant 17 h', 'internal');
    await addInterventionNote(root, other2, 'Pièces commandées, arrivée prévue demain.', 'customer');
    const token = new URL((await getIntervention(root, other2))!.url).searchParams.get('t');
    expect(await getInterventionForCustomer(number, { customerId: null, token: 'faux' })).toBeNull();
    const seen = (await getInterventionForCustomer(number, { customerId: null, token }))!;
    expect(seen.status).toBe('Véhicule réceptionné');
    expect(seen.notes.map((n) => n.body)).toEqual(['Pièces commandées, arrivée prévue demain.']);
    await expect(changePhase(root, other2, 'cancelled', null)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await changePhase(root, other2, 'cancelled', 'Client reparti sans travaux');
  });
});

describe('devis et intervention', () => {
  it('un devis accepté devient une intervention avec ses tâches de main-d’œuvre', async () => {
    const quoteId = await acceptedQuote();
    await recordQuoteDecision(root, quoteId, 'accepted', 'counter', null);
    const { id } = await openIntervention(root, walkIn({ contactName: null, contactPhone: null, vehicleText: null, reportedProblem: null, quoteId }));
    const i = (await getIntervention(root, id))!;
    expect(i).toMatchObject({ contactName: 'Client devis atelier', vehicleText: 'Toyota Prado', quote: expect.objectContaining({ status: 'converted' }) });
    expect(i.reportedProblem).toMatch(/^Travaux du devis DEV-/);
    expect(i.tasks.map((t) => t.description)).toEqual(['Remplacement rotules', 'Parallélisme']);
    await expect(openIntervention(root, walkIn({ quoteId }))).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
  });

  it('en attente d’accord : il faut l’accord du client, ou une dérogation motivée du responsable', async () => {
    const { id } = await openIntervention(root, walkIn());
    await assignMechanic(root, id, mechanic.userId!, 'lead');
    const quoteId = await acceptedQuote();
    await linkQuote(root, id, quoteId);
    expect((await getIntervention(root, id))?.phase).toBe('awaiting_approval');
    await expect(changePhase(mechanic, id, 'in_progress', 'Le client a dit oui')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(changePhase(root, id, 'in_progress', null)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });

    await recordQuoteDecision(root, quoteId, 'accepted', 'phone', 'Accord par téléphone');
    await changePhase(root, id, 'in_progress', null);
    const i = (await getIntervention(root, id))!;
    expect(i.acceptedRevisionId).toBe((await getQuote(root, quoteId))!.current.id);
    expect(i.tasks).toHaveLength(2);
    expect((await getQuote(root, quoteId))?.status).toBe('converted');
  });
});
