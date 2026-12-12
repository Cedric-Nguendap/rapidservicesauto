import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { getCategoryTree, getProductForEdit, saveCategory, saveProduct } from '@/modules/catalog';
import { addDays, localDay } from '@/modules/garage';
import { adjustStock } from '@/modules/inventory';
import { inventoryItems, stockMovements } from '@/modules/inventory/infra/schema';
import { createQuote, recordQuoteDecision, saveQuoteDraft, sendQuote } from '@/modules/quotes';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { systemActor } from '@/platform/rbac';
import { addPart, cancelPart, changePhase, consumePart, getIntervention, openIntervention, reservePart, returnPart, type OpenInterventionInput } from './index';

const root = systemActor('test');
let pads: string;
let disc: string;

const walkIn = (over: Partial<OpenInterventionInput> = {}): OpenInterventionInput => ({
  customerId: null, contactName: 'Client pièces test', contactPhone: '+241 77 60 70 80', contactEmail: null, customerVehicleId: null,
  vehicleText: 'Hyundai Tucson', appointmentId: null, quoteId: null, reportedProblem: 'Freinage', mileageIn: null, estimatedCompletionAt: null, ...over,
});

async function variant(sku: string, stock: number, categoryId: string) {
  const id = await saveProduct(root, {
    id: null, name: `Atelier ${sku}`, shortDescription: null, description: null, categoryId, brandId: null, condition: 'new', axle: null, isUniversal: true, warranty: null, specs: [],
    status: 'published', isFeatured: false, newUntil: null, oemNumbers: [], compatibilities: [], relations: [],
    variants: [{ id: null, sku, barcode: null, label: null, price: 18_000n, salePrice: null, saleStartsAt: null, saleEndsAt: null, availability: 'stock', leadTimeDays: null, lowStockThreshold: null, weightG: null }],
  });
  const variantId = (await getProductForEdit(root, id))!.variants[0]!.id;
  if (stock) await adjustStock(root, { variantId, quantity: stock, type: 'initial', reason: 'test', unitCost: null, requestId: uuidv7() });
  return variantId;
}

const stock = async (variantId: string) => {
  const [row] = await getDb().select().from(inventoryItems).where(eq(inventoryItems.variantId, variantId));
  return { onHand: row?.onHand ?? 0, reserved: row?.reserved ?? 0 };
};
const parts = async (id: string) => (await getIntervention(root, id))!.parts;

beforeAll(async () => {
  await saveCategory(root, { id: null, parentId: null, name: 'Atelier pièces', icon: null, description: null, position: 0, isActive: true });
  const categoryId = (await getCategoryTree()).find((c) => c.name === 'Atelier pièces')!.id;
  pads = await variant('ATL-PLAQ', 4, categoryId);
  disc = await variant('ATL-DISQ', 0, categoryId);
});

describe('pièces consommées', () => {
  it('réserve, sort du stock une seule fois, rend au stock', async () => {
    const { id } = await openIntervention(root, walkIn());
    expect(await addPart(root, id, { variantId: pads, quantity: 2 })).toBe('reserved');
    expect(await stock(pads)).toEqual({ onHand: 4, reserved: 2 });

    const [part] = await parts(id);
    await consumePart(root, part!.id);
    await consumePart(root, part!.id); // second clic : aucun effet
    expect(await stock(pads)).toEqual({ onHand: 2, reserved: 0 });
    const out = await getDb().select().from(stockMovements).where(eq(stockMovements.idempotencyKey, `intervention_part:${part!.id}:out`));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ type: 'intervention', quantity: -2 });

    await returnPart(root, part!.id, 'Une seule paire utilisée');
    await expect(returnPart(root, part!.id, null)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    expect(await stock(pads)).toEqual({ onHand: 4, reserved: 0 });
    expect((await parts(id))[0]?.status).toBe('returned');
  });

  it('sans stock, la pièce attend ; elle bloque la fin des travaux jusqu’à réception ou retrait', async () => {
    const { id } = await openIntervention(root, walkIn());
    expect(await addPart(root, id, { variantId: disc, quantity: 2 })).toBe('planned');
    const [part] = await parts(id);
    await expect(consumePart(root, part!.id)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(reservePart(root, part!.id)).rejects.toMatchObject({ code: 'CONFLICT' });
    await changePhase(root, id, 'in_progress', null);
    await expect(changePhase(root, id, 'done', null)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });

    await adjustStock(root, { variantId: disc, quantity: 2, type: 'adjustment', reason: 'Réception', unitCost: null, requestId: uuidv7() });
    await reservePart(root, part!.id);
    expect(await stock(disc)).toEqual({ onHand: 2, reserved: 2 });
    await consumePart(root, part!.id);
    await changePhase(root, id, 'done', null);
    expect(await stock(disc)).toEqual({ onHand: 0, reserved: 0 });
  });

  it('retirer une pièce ou annuler l’intervention libère les réservations', async () => {
    const { id } = await openIntervention(root, walkIn());
    await addPart(root, id, { variantId: pads, quantity: 1 });
    await addPart(root, id, { variantId: pads, quantity: 1 });
    expect((await stock(pads)).reserved).toBe(2);
    await cancelPart(root, (await parts(id))[0]!.id);
    expect((await stock(pads)).reserved).toBe(1);
    await changePhase(root, id, 'cancelled', 'Client reparti');
    expect(await stock(pads)).toEqual({ onHand: 4, reserved: 0 });
    expect((await parts(id)).map((p) => p.status)).toEqual(['cancelled', 'cancelled']);
  });

  it('pièce hors catalogue : au prix saisi, sans effet sur le stock', async () => {
    const { id } = await openIntervention(root, walkIn());
    await expect(addPart(root, id, { variantId: null, quantity: 1, description: '', unitPrice: 5_000n })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await addPart(root, id, { variantId: null, quantity: 1, description: 'Durite sur mesure (fictive)', unitPrice: 7_500n })).toBe('planned');
    const [part] = await parts(id);
    await consumePart(root, part!.id);
    expect((await parts(id))[0]).toMatchObject({ status: 'consumed', unitPrice: 7_500n, variantId: null });
  });

  it('les pièces d’un devis accepté sont reprises au prix convenu et réservées', async () => {
    const validUntil = addDays(localDay(new Date()), 10);
    const { id: quoteId } = await createQuote(root, {
      customerId: null, contactName: 'Client devis pièces', contactPhone: '+241 77 11 22 99', contactEmail: null, customerVehicleId: null,
      vehicleText: 'Kia Sportage', kind: 'workshop', requestId: null, appointmentId: null, validUntil,
    });
    await saveQuoteDraft(root, quoteId, {
      validUntil, notesToCustomer: null, lines: [
        { lineType: 'labor', description: 'Pose plaquettes', quantity: '1', unitPrice: 10_000n, serviceId: null, variantId: null },
        { lineType: 'part', description: 'Plaquettes (devis)', quantity: '1', unitPrice: 16_000n, serviceId: null, variantId: pads },
      ],
    });
    await sendQuote(root, quoteId);
    await recordQuoteDecision(root, quoteId, 'accepted', 'counter', null);
    const { id } = await openIntervention(root, walkIn({ quoteId, contactName: null, contactPhone: null }));
    expect(await parts(id)).toEqual([expect.objectContaining({ variantId: pads, quantity: 1, unitPrice: 16_000n, status: 'reserved' })]);
  });
});
